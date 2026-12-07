-- INFINITY BRIGHT — restore from an app backup file into an EMPTY business database.
-- One transaction: either everything is imported or nothing. Movements are re-posted in chronological
-- order through the same validation as normal postings (no negative stock, units, reasons…).
-- Closed days are re-validated and their totals recomputed server-side.
-- The client normalizes ids to UUIDs and maps built-in units to the database unit ids beforehand.

create or replace function public.import_backup(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  a jsonb;
  v_closing_id uuid;
  v_counts jsonb;
begin
  perform private.assert_owner();
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'IB:INVALID' using hint = 'ملف النسخة غير صالح.';
  end if;
  if exists (select 1 from public.products) or exists (select 1 from public.inventory_movements)
     or exists (select 1 from public.daily_closings) or exists (select 1 from public.categories) then
    raise exception 'IB:NOT_EMPTY' using hint = 'الاستعادة متاحة فقط عندما تكون قاعدة البيانات فارغة، حتى لا تُستبدل بيانات معتمدة.';
  end if;

  for r in select value from jsonb_array_elements(coalesce(p->'units', '[]'::jsonb)) loop
    if not exists (select 1 from public.units u where u.id = (r->>'id')::uuid) then
      insert into public.units (id, name, symbol, allows_fraction)
      values ((r->>'id')::uuid, btrim(r->>'name'), btrim(r->>'symbol'), coalesce((r->>'allowsFraction')::boolean, true));
    end if;
  end loop;

  for r in select value from jsonb_array_elements(coalesce(p->'categories', '[]'::jsonb)) loop
    insert into public.categories (id, name, sort_order)
    values ((r->>'id')::uuid, btrim(r->>'name'), greatest(coalesce((r->>'order')::integer, 0), 0));
  end loop;

  -- Products start active so their full history can be re-posted; the stored flag is applied after.
  for r in select value from jsonb_array_elements(coalesce(p->'products', '[]'::jsonb)) loop
    insert into public.products (id, name, category_id, unit_id, roll_mode, roll_length, min_stock, active, notes, created_at)
    values ((r->>'id')::uuid, btrim(r->>'name'), (r->>'categoryId')::uuid, (r->>'unitId')::uuid, r->>'rollMode',
            case when r->>'rollMode' = 'fixed' then (r->>'rollLength')::numeric else null end,
            coalesce((r->>'minStock')::numeric, 0), true, coalesce(r->>'notes', ''),
            coalesce((r->>'createdAt')::timestamptz, date_trunc('milliseconds', now())));
  end loop;

  for r in
    select value from jsonb_array_elements(coalesce(p->'movements', '[]'::jsonb))
    order by (value->>'occurredAt')::timestamptz, (value->>'recordedAt')::timestamptz, value->>'id'
  loop
    perform private.post_movement(
      (r->>'id')::uuid, (r->>'productId')::uuid, r->>'type', (r->>'quantity')::numeric, r->'entry',
      (r->>'occurredAt')::timestamptz, nullif(r->>'wasteReason', ''), coalesce(r->>'reasonText', ''),
      coalesce(r->>'notes', ''), nullif(r->>'correctsMovementId', '')::uuid, null, null,
      (r->>'recordedAt')::timestamptz
    );
  end loop;

  update public.products pr set active = coalesce((x.value->>'active')::boolean, true)
  from jsonb_array_elements(coalesce(p->'products', '[]'::jsonb)) x
  where pr.id = (x.value->>'id')::uuid;

  perform set_config('ib.closing_write', 'on', true);
  for r in select value from jsonb_array_elements(coalesce(p->'closings', '[]'::jsonb)) loop
    insert into public.daily_closings (business_date, status, manager_name, blank_rows, revision, draft_rows)
    values ((r->>'date')::date, 'DRAFT', '', 0, 0, '[]'::jsonb)
    returning id into v_closing_id;
    perform private.insert_invoices(v_closing_id, r->'rows');
    update public.daily_closings set
      manager_name = btrim(coalesce(r->>'managerName', '')),
      blank_rows = coalesce((r->>'blankRows')::integer, 0),
      invoice_count = 0, total_sales = 0, total_collected = 0, total_outstanding = 0, payment_breakdown = '[]'::jsonb,
      status = 'CLOSED', draft_rows = null,
      created_at = coalesce((r->>'draftCreatedAt')::timestamptz, (r->>'finalizedAt')::timestamptz),
      finalized_at = (r->>'finalizedAt')::timestamptz,
      finalized_by = auth.uid(),
      last_modified_at = (r->>'lastModifiedAt')::timestamptz,
      last_modification_reason = r->>'lastModificationReason'
    where id = v_closing_id;
    perform private.refresh_closing_totals(v_closing_id);
    for a in select value from jsonb_array_elements(coalesce(r->'amendments', '[]'::jsonb)) loop
      insert into public.closing_amendments (closing_id, amended_at, reason, previous_snapshot)
      values (v_closing_id, (a->>'at')::timestamptz, btrim(a->>'reason'), a->'previous');
    end loop;
  end loop;

  if jsonb_typeof(p->'draft') = 'object' and not exists (
    select 1 from public.daily_closings c where c.business_date = (p->'draft'->>'date')::date and c.status = 'CLOSED'
  ) then
    insert into public.daily_closings (business_date, status, manager_name, blank_rows, layout_version, revision, draft_rows)
    values ((p->'draft'->>'date')::date, 'DRAFT', coalesce(p->'draft'->>'managerName', ''),
            coalesce((p->'draft'->>'blankRows')::integer, 0), 2, 1, coalesce(p->'draft'->'rows', '[]'::jsonb));
  end if;
  perform set_config('ib.closing_write', 'off', true);

  select jsonb_build_object(
    'products', (select count(*) from public.products),
    'movements', (select count(*) from public.inventory_movements),
    'closings', (select count(*) from public.daily_closings where status = 'CLOSED')
  ) into v_counts;
  return v_counts;
end;
$$;

revoke all on function public.import_backup(jsonb) from public, anon, authenticated;
grant execute on function public.import_backup(jsonb) to authenticated;
