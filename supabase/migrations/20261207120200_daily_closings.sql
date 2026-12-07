-- INFINITY BRIGHT — daily sales closing (manual, independent of inventory).
-- One editable DRAFT (raw form rows, autosaved with optimistic revision) → finalized server-side into
-- a CLOSED day (one per business date) with normalized invoices and recomputed totals.
-- Closed days are locked; the only change path is the existing audited correction (amend), which
-- keeps the replaced version with a mandatory reason.

create table public.daily_closings (
  id uuid primary key default gen_random_uuid(),
  business_date date not null,
  status text not null check (status in ('DRAFT', 'CLOSED')),
  manager_name text not null default '' check (char_length(manager_name) <= 120),
  blank_rows integer not null default 0 check (blank_rows between 0 and 40),
  layout_version integer not null default 2,
  -- Optimistic concurrency for the draft: every save must start from the stored revision.
  revision integer not null default 1 check (revision >= 0),
  -- Draft only: the form rows exactly as typed (amounts may still be invalid text).
  draft_rows jsonb check (draft_rows is null or jsonb_typeof(draft_rows) = 'array'),
  invoice_count integer check (invoice_count >= 0),
  total_sales numeric(14, 2) check (total_sales >= 0),
  total_collected numeric(14, 2) check (total_collected >= 0),
  total_outstanding numeric(14, 2) check (total_outstanding >= 0),
  payment_breakdown jsonb,
  record_version integer not null default 1,
  created_at timestamptz not null default date_trunc('milliseconds', now()),
  updated_at timestamptz not null default date_trunc('milliseconds', now()),
  finalized_at timestamptz,
  finalized_by uuid,
  last_modified_at timestamptz,
  last_modification_reason text,
  constraint closings_state_rule check (
    (status = 'DRAFT' and finalized_at is null and draft_rows is not null)
    or (
      status = 'CLOSED' and finalized_at is not null and draft_rows is null
      and invoice_count is not null and total_sales is not null and total_collected is not null
      and total_outstanding is not null and payment_breakdown is not null
      and total_outstanding = total_sales - total_collected
    )
  )
);

-- Single-branch workflow: one working draft, one finalized closing per business date.
create unique index closings_one_draft on public.daily_closings ((true)) where status = 'DRAFT';
create unique index closings_one_closed_per_date on public.daily_closings (business_date) where status = 'CLOSED';
create index closings_date_idx on public.daily_closings (business_date desc);

create table public.closing_invoices (
  id uuid primary key default gen_random_uuid(),
  closing_id uuid not null references public.daily_closings (id) on delete restrict,
  position integer not null check (position >= 1),
  -- Id of the row in the form (kept so the closed day shows the same rows).
  row_key text not null check (char_length(row_key) between 1 and 80),
  invoice_no text not null check (char_length(btrim(invoice_no)) between 1 and 60),
  customer_name text not null default '' check (char_length(customer_name) <= 120),
  customer_mobile text not null default '' check (char_length(customer_mobile) <= 30),
  description text not null default '' check (char_length(description) <= 300),
  -- Invoice total including VAT, as entered (SAR).
  amount numeric(12, 2) not null check (amount > 0),
  amount_paid numeric(12, 2) not null check (amount_paid >= 0),
  outstanding numeric(12, 2) generated always as (amount - amount_paid) stored,
  payment_method text not null references public.payment_methods (code) on delete restrict,
  amount_input text not null default '',
  paid_input text not null default '',
  created_at timestamptz not null default date_trunc('milliseconds', now()),
  constraint invoices_paid_not_above_total check (amount_paid <= amount),
  constraint invoices_unique_number unique (closing_id, invoice_no),
  constraint invoices_unique_position unique (closing_id, position)
);
create index invoices_closing_idx on public.closing_invoices (closing_id);
create index invoices_method_idx on public.closing_invoices (payment_method);

create table public.closing_amendments (
  id uuid primary key default gen_random_uuid(),
  closing_id uuid not null references public.daily_closings (id) on delete restrict,
  amended_at timestamptz not null default date_trunc('milliseconds', now()),
  reason text not null check (char_length(btrim(reason)) >= 5),
  -- The version that was replaced: { managerName, invoices, totals } in the app's snapshot format.
  previous_snapshot jsonb not null,
  amended_by uuid default auth.uid()
);
create index amendments_closing_idx on public.closing_amendments (closing_id, amended_at);

create trigger closings_touch before update on public.daily_closings
  for each row execute function private.touch_updated_at();

------------------------------------------------------------------------------
-- Locks: closed days and their invoices change only inside finalize/amend (flag set locally there).
------------------------------------------------------------------------------

create or replace function private.closing_write_allowed()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('ib.closing_write', true), '') = 'on'
      or coalesce(current_setting('ib.maintenance', true), '') = 'on';
$$;

create or replace function private.guard_closing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'CLOSED' and coalesce(current_setting('ib.maintenance', true), '') <> 'on' then
      raise exception 'IB:CLOSING_LOCKED' using hint = 'هذا اليوم مغلق ومعتمد ولا يمكن حذفه.';
    end if;
    return old;
  end if;
  if old.status = 'CLOSED' and not private.closing_write_allowed() then
    raise exception 'IB:CLOSING_LOCKED' using hint = 'هذا اليوم مغلق ومعتمد ولا يمكن تعديله.';
  end if;
  if old.status = 'CLOSED' and new.status <> 'CLOSED' then
    raise exception 'IB:CLOSING_LOCKED' using hint = 'لا يمكن إعادة فتح يوم مغلق.';
  end if;
  return new;
end;
$$;

create trigger closings_guard before update or delete on public.daily_closings
  for each row execute function private.guard_closing();

create or replace function private.guard_invoice()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.closing_write_allowed() then
    raise exception 'IB:CLOSING_LOCKED' using hint = 'فواتير الإغلاق تُحفظ فقط عند اعتماد اليوم.';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger invoices_guard before insert or update or delete on public.closing_invoices
  for each row execute function private.guard_invoice();

create or replace function private.guard_amendment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and private.closing_write_allowed() then
    return new;
  end if;
  if coalesce(current_setting('ib.maintenance', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'IB:CLOSING_LOCKED' using hint = 'سجل تعديلات الإغلاق لا يُعدّل ولا يُحذف.';
end;
$$;

create trigger amendments_guard before insert or update or delete on public.closing_amendments
  for each row execute function private.guard_amendment();

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------

-- Same rules as the app's parseMoney: Arabic digits accepted, max 2 decimals, empty = 0.
create or replace function private.parse_money(p_input text, p_label text, p_row integer)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  s text;
  frac text;
  int_part text;
begin
  s := translate(coalesce(p_input, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫،,', '01234567890123456789...');
  s := regexp_replace(s, '\s+', '', 'g');
  if s = '' then
    return 0;
  end if;
  if s !~ '^\d+(\.\d*)?$' and s !~ '^\.\d+$' then
    raise exception 'IB:INVALID_AMOUNT' using hint = format('الصف %s: %s يجب أن يكون رقمًا موجبًا.', p_row, p_label);
  end if;
  int_part := split_part(s, '.', 1);
  frac := split_part(s, '.', 2);
  if char_length(frac) > 2 then
    raise exception 'IB:INVALID_AMOUNT' using hint = format('الصف %s: %s: خانتان بعد الفاصلة كحد أقصى.', p_row, p_label);
  end if;
  if char_length(ltrim(int_part, '0')) > 10 then
    raise exception 'IB:INVALID_AMOUNT' using hint = format('الصف %s: %s أكبر من المسموح.', p_row, p_label);
  end if;
  return (coalesce(nullif(int_part, ''), '0') || '.' || rpad(frac, 2, '0'))::numeric(12, 2);
end;
$$;

-- Validates form rows (same rules as the app's finalizationIssues) and inserts them as invoices.
create or replace function private.insert_invoices(p_closing_id uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  i integer := 0;
  n integer := 0;
  v_no text;
  v_amount numeric;
  v_paid numeric;
  v_method text;
  v_seen jsonb := '{}'::jsonb;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'IB:INVALID' using hint = 'بيانات الفواتير غير صالحة.';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception 'IB:INVALID' using hint = 'عدد الصفوف أكبر من المسموح.';
  end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    i := i + 1;
    if jsonb_typeof(r) <> 'object' then
      raise exception 'IB:INVALID' using hint = format('الصف %s غير صالح.', i);
    end if;
    -- Empty rows are ignored (same as the app).
    if btrim(coalesce(r->>'invoiceNo', '')) = '' and btrim(coalesce(r->>'customer', '')) = '' and btrim(coalesce(r->>'mobile', '')) = ''
       and btrim(coalesce(r->>'description', '')) = '' and btrim(coalesce(r->>'amount', '')) = '' and btrim(coalesce(r->>'paid', '')) = ''
       and coalesce(r->>'method', '') = '' then
      continue;
    end if;
    v_no := btrim(coalesce(r->>'invoiceNo', ''));
    if v_no = '' then
      raise exception 'IB:INVOICE_INVALID' using hint = format('الصف %s: رقم الفاتورة مطلوب.', i);
    end if;
    if v_seen ? v_no then
      raise exception 'IB:INVOICE_INVALID' using hint = format('الصف %s: رقم الفاتورة %s مكرر (مسجل في الصف %s).', i, v_no, v_seen->>v_no);
    end if;
    v_seen := v_seen || jsonb_build_object(v_no, i);
    v_amount := private.parse_money(r->>'amount', 'مبلغ الفاتورة', i);
    v_paid := private.parse_money(r->>'paid', 'المبلغ المدفوع', i);
    if v_amount <= 0 then
      raise exception 'IB:INVOICE_INVALID' using hint = format('الصف %s: أدخل مبلغ الفاتورة.', i);
    end if;
    if v_paid > v_amount then
      raise exception 'IB:INVOICE_INVALID' using hint = format('الصف %s: المدفوع أكبر من مبلغ الفاتورة.', i);
    end if;
    v_method := coalesce(r->>'method', '');
    if not exists (select 1 from public.payment_methods pm where pm.code = v_method) then
      raise exception 'IB:INVOICE_INVALID' using hint = format('الصف %s: اختر طريقة الدفع.', i);
    end if;
    n := n + 1;
    insert into public.closing_invoices (
      closing_id, position, row_key, invoice_no, customer_name, customer_mobile, description,
      amount, amount_paid, payment_method, amount_input, paid_input
    ) values (
      p_closing_id, n, coalesce(nullif(r->>'id', ''), gen_random_uuid()::text), v_no,
      btrim(coalesce(r->>'customer', '')), btrim(coalesce(r->>'mobile', '')), btrim(coalesce(r->>'description', '')),
      v_amount, v_paid, v_method, btrim(coalesce(r->>'amount', '')), btrim(coalesce(r->>'paid', ''))
    );
  end loop;
  if n = 0 then
    raise exception 'IB:NO_INVOICES' using hint = 'لا توجد فواتير مسجلة. أضف فاتورة واحدة على الأقل قبل الاعتماد.';
  end if;
  return n;
end;
$$;

-- Recomputes a closing's totals and payment breakdown from its invoices (never from the client).
create or replace function private.refresh_closing_totals(p_closing_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.daily_closings c set
    invoice_count = t.cnt,
    total_sales = t.sales,
    total_collected = t.collected,
    total_outstanding = t.sales - t.collected,
    payment_breakdown = t.breakdown
  from (
    select
      (select count(*) from public.closing_invoices i where i.closing_id = p_closing_id)::integer as cnt,
      (select coalesce(sum(i.amount), 0) from public.closing_invoices i where i.closing_id = p_closing_id) as sales,
      (select coalesce(sum(i.amount_paid), 0) from public.closing_invoices i where i.closing_id = p_closing_id) as collected,
      (
        select jsonb_agg(jsonb_build_object(
                 'method', pm.code,
                 'count', coalesce(x.cnt, 0),
                 'invoiced', coalesce(x.invoiced, 0),
                 'paid', coalesce(x.paid, 0)
               ) order by pm.sort_order)
        from public.payment_methods pm
        left join (
          select i.payment_method, count(*) as cnt, sum(i.amount) as invoiced, sum(i.amount_paid) as paid
          from public.closing_invoices i
          where i.closing_id = p_closing_id
          group by i.payment_method
        ) x on x.payment_method = pm.code
      ) as breakdown
  ) t
  where c.id = p_closing_id;
end;
$$;

-- Snapshot of a closed day in the app's format (used for amendment history).
create or replace function private.closing_snapshot(p_closing_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'managerName', c.manager_name,
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
               'row', jsonb_build_object(
                 'id', i.row_key, 'invoiceNo', i.invoice_no, 'customer', i.customer_name, 'mobile', i.customer_mobile,
                 'description', i.description, 'amount', i.amount_input, 'method', i.payment_method, 'paid', i.paid_input),
               'amount', (i.amount * 100)::bigint,
               'paid', (i.amount_paid * 100)::bigint,
               'outstanding', (i.outstanding * 100)::bigint
             ) order by i.position)
      from public.closing_invoices i where i.closing_id = c.id
    ), '[]'::jsonb),
    'totals', jsonb_build_object(
      'invoiceCount', c.invoice_count,
      'totalSales', (c.total_sales * 100)::bigint,
      'totalCollected', (c.total_collected * 100)::bigint,
      'outstanding', (c.total_outstanding * 100)::bigint,
      'breakdown', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'method', b->>'method',
                 'count', (b->>'count')::integer,
                 'invoiced', ((b->>'invoiced')::numeric * 100)::bigint,
                 'paid', ((b->>'paid')::numeric * 100)::bigint)), '[]'::jsonb)
        from jsonb_array_elements(c.payment_breakdown) b
      )
    )
  )
  from public.daily_closings c where c.id = p_closing_id;
$$;

create or replace function private.riyadh_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Asia/Riyadh')::date; $$;

------------------------------------------------------------------------------
-- Public RPCs (owner only)
------------------------------------------------------------------------------

-- Saves the working draft if the stored one is still at p_expected_revision (0 = none stored).
create or replace function public.save_closing_draft(
  p_expected_revision integer,
  p_business_date date,
  p_manager_name text,
  p_blank_rows integer,
  p_layout_version integer,
  p_rows jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft public.daily_closings%rowtype;
begin
  perform private.assert_owner();
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'IB:INVALID' using hint = 'بيانات المسودة غير صالحة.';
  end if;
  select * into v_draft from public.daily_closings where status = 'DRAFT' for update;
  if not found then
    if p_expected_revision <> 0 then
      raise exception 'IB:DRAFT_CONFLICT' using hint = 'تم تعديل مسودة الإغلاق من جهاز أو نافذة أخرى. أعد تحميل الصفحة قبل المتابعة.';
    end if;
    insert into public.daily_closings (business_date, status, manager_name, blank_rows, layout_version, revision, draft_rows)
    values (p_business_date, 'DRAFT', coalesce(p_manager_name, ''), coalesce(p_blank_rows, 0), coalesce(p_layout_version, 2), 1, p_rows);
    return 1;
  end if;
  if v_draft.revision <> p_expected_revision then
    raise exception 'IB:DRAFT_CONFLICT' using hint = 'تم تعديل مسودة الإغلاق من جهاز أو نافذة أخرى. أعد تحميل الصفحة قبل المتابعة.';
  end if;
  update public.daily_closings set
    business_date = p_business_date,
    manager_name = coalesce(p_manager_name, ''),
    blank_rows = coalesce(p_blank_rows, 0),
    layout_version = coalesce(p_layout_version, layout_version),
    draft_rows = p_rows,
    revision = v_draft.revision + 1
  where id = v_draft.id;
  return v_draft.revision + 1;
exception
  when unique_violation then
    raise exception 'IB:DRAFT_CONFLICT' using hint = 'تم إنشاء مسودة من جهاز أو نافذة أخرى. أعد تحميل الصفحة قبل المتابعة.';
end;
$$;

-- Finalizes the day atomically: validates the rows, stores invoices, recomputes totals, locks the day.
create or replace function public.finalize_daily_closing(
  p_expected_revision integer,
  p_business_date date,
  p_manager_name text,
  p_blank_rows integer,
  p_rows jsonb,
  -- What the user reviewed. Never stored: only compared with the server calculation.
  p_reviewed_total_sales numeric default null,
  p_reviewed_total_collected numeric default null,
  p_reviewed_invoice_count integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft public.daily_closings%rowtype;
  v_id uuid;
  v_check public.daily_closings%rowtype;
begin
  perform private.assert_owner();
  if p_business_date is null then
    raise exception 'IB:INVALID' using hint = 'حدد تاريخ الإغلاق.';
  end if;
  if p_business_date > private.riyadh_today() then
    raise exception 'IB:FUTURE_DATE' using hint = 'لا يمكن اعتماد إغلاق بتاريخ في المستقبل.';
  end if;
  select * into v_draft from public.daily_closings where status = 'DRAFT' for update;
  if coalesce(v_draft.revision, 0) <> p_expected_revision then
    raise exception 'IB:DRAFT_CONFLICT' using hint = 'تم تعديل مسودة الإغلاق من جهاز أو نافذة أخرى. أعد تحميل الصفحة قبل المتابعة.';
  end if;
  if exists (select 1 from public.daily_closings c where c.business_date = p_business_date and c.status = 'CLOSED') then
    raise exception 'IB:ALREADY_CLOSED' using hint = 'هذا اليوم مغلق ومعتمد بالفعل. لم يتم إنشاء إغلاق مكرر.';
  end if;

  perform set_config('ib.closing_write', 'on', true);
  if v_draft.id is null then
    insert into public.daily_closings (business_date, status, manager_name, blank_rows, revision, draft_rows)
    values (p_business_date, 'DRAFT', '', 0, 0, '[]'::jsonb)
    returning id into v_id;
  else
    v_id := v_draft.id;
  end if;

  perform private.insert_invoices(v_id, p_rows);
  update public.daily_closings set
    business_date = p_business_date,
    manager_name = btrim(coalesce(p_manager_name, '')),
    blank_rows = coalesce(p_blank_rows, 0),
    invoice_count = 0, total_sales = 0, total_collected = 0, total_outstanding = 0, payment_breakdown = '[]'::jsonb,
    status = 'CLOSED',
    draft_rows = null,
    finalized_at = private.now_ms(),
    finalized_by = auth.uid()
  where id = v_id;
  perform private.refresh_closing_totals(v_id);
  select * into v_check from public.daily_closings where id = v_id;
  if (p_reviewed_total_sales is not null and v_check.total_sales <> p_reviewed_total_sales)
     or (p_reviewed_total_collected is not null and v_check.total_collected <> p_reviewed_total_collected)
     or (p_reviewed_invoice_count is not null and v_check.invoice_count <> p_reviewed_invoice_count) then
    raise exception 'IB:TOTALS_MISMATCH' using hint = 'الإجماليات المحسوبة في قاعدة البيانات لا تطابق ما تمت مراجعته. لم يتم الاعتماد؛ أعد تحميل الصفحة وراجع الفواتير.';
  end if;
  perform set_config('ib.closing_write', 'off', true);
  return v_id;
exception
  when unique_violation then
    raise exception 'IB:ALREADY_CLOSED' using hint = 'هذا اليوم مغلق ومعتمد بالفعل. لم يتم إنشاء إغلاق مكرر.';
end;
$$;

-- Existing audited correction of a closed day: the day stays CLOSED, the replaced version is kept.
create or replace function public.amend_daily_closing(
  p_business_date date,
  p_expected_stamp bigint,
  p_reason text,
  p_manager_name text,
  p_rows jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_closing public.daily_closings%rowtype;
  v_stamp bigint;
  v_now timestamptz := private.now_ms();
begin
  perform private.assert_owner();
  select * into v_closing from public.daily_closings
  where business_date = p_business_date and status = 'CLOSED' for update;
  if not found then
    raise exception 'IB:NOT_FOUND' using hint = 'هذا الإغلاق غير موجود.';
  end if;
  v_stamp := (extract(epoch from coalesce(v_closing.last_modified_at, v_closing.finalized_at)) * 1000)::bigint;
  if v_stamp <> p_expected_stamp then
    raise exception 'IB:RECORD_CONFLICT' using hint = 'تم تعديل هذا الإغلاق من جهاز أو نافذة أخرى بعد فتحه. أعد تحميل الصفحة وراجع آخر نسخة.';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'IB:REASON_REQUIRED' using hint = 'اكتب سبب التعديل (5 أحرف على الأقل).';
  end if;

  perform set_config('ib.closing_write', 'on', true);
  insert into public.closing_amendments (closing_id, amended_at, reason, previous_snapshot)
  values (v_closing.id, v_now, btrim(p_reason), private.closing_snapshot(v_closing.id));
  delete from public.closing_invoices where closing_id = v_closing.id;
  perform private.insert_invoices(v_closing.id, p_rows);
  update public.daily_closings set
    manager_name = btrim(coalesce(p_manager_name, '')),
    last_modified_at = v_now,
    last_modification_reason = btrim(p_reason)
  where id = v_closing.id;
  perform private.refresh_closing_totals(v_closing.id);
  perform set_config('ib.closing_write', 'off', true);
end;
$$;
