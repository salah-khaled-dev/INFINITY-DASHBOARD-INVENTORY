-- INFINITY BRIGHT — inventory movement ledger.
-- Stock is never stored as an editable number: it is the sum of POSTED movements.
--   opening / incoming : +quantity
--   outgoing / waste   : -quantity
--   adjustment         : signed quantity (documented correction)
-- Movements are inserted only by post_inventory_movement() / save_product(), which lock the
-- product row, verify the whole timeline never goes negative, and compute balance_before/after.
-- Posted movements are immutable (no update/delete).

create table public.inventory_movements (
  -- Client-generated per form submission: doubles as the idempotency key (a retry never posts twice).
  id uuid primary key,
  product_id uuid not null references public.products (id) on delete restrict,
  movement_type text not null check (movement_type in ('opening', 'incoming', 'outgoing', 'waste', 'adjustment')),
  quantity numeric(14, 3) not null,
  -- Unit snapshot: must equal the product unit at posting (units are never mixed).
  unit_id uuid not null references public.units (id) on delete restrict,
  -- How the quantity was entered (rolls, flexible rolls with their real length, …).
  entry jsonb not null default '{"method":"base"}'::jsonb check (jsonb_typeof(entry) = 'object' and entry ? 'method'),
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default date_trunc('milliseconds', now()),
  posted_at timestamptz,
  status text not null default 'posted' check (status in ('draft', 'posted', 'rejected')),
  waste_reason text check (waste_reason in ('wrong_cut', 'material_damage', 'material_defect', 'other')),
  reason_text text not null default '' check (char_length(reason_text) <= 500),
  notes text not null default '' check (char_length(notes) <= 1000),
  reference text check (char_length(reference) <= 120),
  corrects_movement_id uuid references public.inventory_movements (id) on delete restrict,
  balance_before numeric(14, 3),
  balance_after numeric(14, 3),
  created_by uuid default auth.uid(),
  constraint movements_quantity_rule check (
    quantity = round(quantity, 3)
    and ((movement_type = 'adjustment' and quantity <> 0) or (movement_type <> 'adjustment' and quantity > 0))
  ),
  constraint movements_waste_reason_rule check (
    (movement_type = 'waste' and waste_reason is not null)
    or (movement_type <> 'waste' and waste_reason is null)
  ),
  constraint movements_waste_other_needs_text check (
    waste_reason is distinct from 'other' or char_length(btrim(reason_text)) >= 3
  ),
  constraint movements_adjustment_needs_reason check (
    movement_type <> 'adjustment' or char_length(btrim(reason_text)) >= 3
  ),
  constraint movements_posted_has_balances check (
    status <> 'posted' or (posted_at is not null and balance_before is not null and balance_after is not null)
  ),
  constraint movements_no_negative_after check (status <> 'posted' or balance_after >= 0)
);

create index movements_product_timeline_idx on public.inventory_movements (product_id, occurred_at, recorded_at, id);
create index movements_occurred_idx on public.inventory_movements (occurred_at desc);
create index movements_corrects_idx on public.inventory_movements (corrects_movement_id) where corrects_movement_id is not null;
create unique index movements_one_opening_per_product on public.inventory_movements (product_id)
  where movement_type = 'opening' and status = 'posted';

-- Posted movements are immutable. Admin maintenance (removing e2e test data) must set ib.maintenance.
create or replace function private.forbid_movement_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('ib.maintenance', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'IB:MOVEMENT_IMMUTABLE' using hint = 'الحركات المعتمدة لا تُعدّل ولا تُحذف. استخدم حركة تسوية موثقة للتصحيح.';
end;
$$;

create trigger movements_immutable before update or delete on public.inventory_movements
  for each row execute function private.forbid_movement_change();

create or replace function private.movement_delta(p_type text, p_quantity numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_type in ('outgoing', 'waste') then -p_quantity else p_quantity end;
$$;

-- Current balance of every product (posted movements only). security_invoker: RLS of the caller applies.
create view public.product_balances
with (security_invoker = true)
as
select p.id as product_id,
       coalesce(sum(case when m.movement_type in ('outgoing', 'waste') then -m.quantity else m.quantity end)
                filter (where m.status = 'posted'), 0)::numeric(14, 3) as balance
from public.products p
left join public.inventory_movements m on m.product_id = p.id
group by p.id;

------------------------------------------------------------------------------
-- Product rules that depend on the ledger
------------------------------------------------------------------------------

create or replace function private.check_product_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_unit_code text;
  v_has_movements boolean;
begin
  select u.code into v_unit_code from public.units u where u.id = new.unit_id;
  if new.roll_mode <> 'none' and v_unit_code is distinct from 'meter' then
    raise exception 'IB:ROLLS_NEED_METER' using hint = 'اللفات متاحة فقط للأصناف المقاسة بالمتر.';
  end if;
  if tg_op = 'UPDATE' then
    select exists (select 1 from public.inventory_movements m where m.product_id = new.id) into v_has_movements;
    if v_has_movements and new.unit_id <> old.unit_id then
      raise exception 'IB:UNIT_LOCKED' using hint = 'لا يمكن تغيير وحدة صنف له حركات مسجلة؛ أنشئ صنفًا جديدًا بدلًا من ذلك.';
    end if;
    if v_has_movements and ((old.roll_mode = 'none') <> (new.roll_mode = 'none')) then
      raise exception 'IB:ROLL_MODE_LOCKED' using hint = 'لا يمكن تحويل صنف له حركات بين القياس باللفات وغيره.';
    end if;
  end if;
  return new;
end;
$$;

create trigger products_rules before insert or update on public.products
  for each row execute function private.check_product_rules();

-- Units: built-ins cannot be deleted or re-coded; fractions cannot be forbidden once used.
create or replace function private.check_unit_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.built_in then
      raise exception 'IB:UNIT_BUILTIN' using hint = 'هذه وحدة أساسية ولا يمكن حذفها.';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.built_in or new.code is not null then
      raise exception 'IB:UNIT_BUILTIN' using hint = 'لا يمكن إنشاء وحدة أساسية من التطبيق.';
    end if;
    return new;
  end if;
  if new.built_in <> old.built_in or new.code is distinct from old.code then
    raise exception 'IB:UNIT_BUILTIN' using hint = 'لا يمكن تغيير رمز الوحدة الأساسية.';
  end if;
  if old.allows_fraction and not new.allows_fraction and exists (
    select 1 from public.inventory_movements m
    where m.unit_id = new.id and m.quantity <> trunc(m.quantity)
  ) then
    raise exception 'IB:UNIT_FRACTION_USED' using hint = 'توجد حركات مسجلة بكسور لهذه الوحدة، فلا يمكن منع الكسور.';
  end if;
  return new;
end;
$$;

create trigger units_rules before insert or update or delete on public.units
  for each row execute function private.check_unit_rules();

------------------------------------------------------------------------------
-- Atomic posting (internal; callers check ownership)
------------------------------------------------------------------------------

create or replace function private.post_movement(
  p_id uuid,
  p_product_id uuid,
  p_type text,
  p_quantity numeric,
  p_entry jsonb,
  p_occurred_at timestamptz,
  p_waste_reason text,
  p_reason_text text,
  p_notes text,
  p_corrects_movement_id uuid,
  p_expected_before numeric,
  p_expected_after numeric,
  p_recorded_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_unit public.units%rowtype;
  v_existing public.inventory_movements%rowtype;
  v_recorded timestamptz := coalesce(p_recorded_at, private.now_ms());
  v_delta numeric;
  v_before numeric;
  v_after numeric;
  v_min numeric;
  v_max_allowed numeric;
  v_reason text := btrim(coalesce(p_reason_text, ''));
  v_row public.inventory_movements%rowtype;
begin
  if p_id is null or p_product_id is null then
    raise exception 'IB:INVALID' using hint = 'بيانات الحركة ناقصة.';
  end if;

  -- 1. Lock the product: every posting for this product is serialized from here on.
  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'IB:PRODUCT_NOT_FOUND' using hint = 'الصنف غير موجود.';
  end if;

  -- 2. Idempotency: the same submission id is posted once; a retry returns the stored movement.
  select * into v_existing from public.inventory_movements where id = p_id;
  if found then
    if v_existing.product_id <> p_product_id or v_existing.movement_type <> p_type or v_existing.quantity <> p_quantity then
      raise exception 'IB:ID_REUSED' using hint = 'معرّف الحركة مستخدم لحركة مختلفة.';
    end if;
    return jsonb_build_object('status', 'duplicate', 'movement', to_jsonb(v_existing));
  end if;

  -- 3. Validate.
  if p_type not in ('opening', 'incoming', 'outgoing', 'waste', 'adjustment') then
    raise exception 'IB:INVALID' using hint = 'نوع الحركة غير صالح.';
  end if;
  if not v_product.active and p_type <> 'adjustment' then
    raise exception 'IB:PRODUCT_INACTIVE' using hint = format('الصنف «%s» موقوف. فعّله من شاشة الأصناف أولًا.', v_product.name);
  end if;
  if p_quantity is null or p_quantity <> round(p_quantity, 3) then
    raise exception 'IB:INVALID_QUANTITY' using hint = 'الكمية غير صالحة (ثلاث خانات عشرية كحد أقصى).';
  end if;
  if p_type = 'adjustment' then
    if p_quantity = 0 then
      raise exception 'IB:INVALID_QUANTITY' using hint = 'لا يوجد فرق لتسويته.';
    end if;
  elsif p_quantity <= 0 then
    raise exception 'IB:INVALID_QUANTITY' using hint = 'الكمية يجب أن تكون أكبر من صفر.';
  end if;
  select * into v_unit from public.units where id = v_product.unit_id;
  if not v_unit.allows_fraction and p_quantity <> trunc(p_quantity) then
    raise exception 'IB:FRACTION_NOT_ALLOWED' using hint = format('وحدة «%s» لا تقبل الكسور.', v_unit.name);
  end if;
  if p_occurred_at is null or p_occurred_at > now() + interval '2 minutes' then
    raise exception 'IB:FUTURE_DATE' using hint = 'لا يمكن تسجيل حركة بتاريخ أو وقت في المستقبل.';
  end if;
  if p_type = 'waste' then
    if p_waste_reason is null then
      raise exception 'IB:WASTE_REASON' using hint = 'اختر سبب الهالك.';
    end if;
    if p_waste_reason = 'other' and char_length(v_reason) < 3 then
      raise exception 'IB:WASTE_REASON' using hint = 'اكتب وصفًا لسبب الهالك عند اختيار «أخرى».';
    end if;
  elsif p_waste_reason is not null then
    raise exception 'IB:INVALID' using hint = 'سبب الهالك يخص حركات الهالك فقط.';
  end if;
  if p_type = 'adjustment' and char_length(v_reason) < 3 then
    raise exception 'IB:ADJUSTMENT_REASON' using hint = 'اكتب سبب التسوية. كل تعديل على الرصيد يجب أن يكون موثقًا.';
  end if;
  if p_type = 'opening' and exists (select 1 from public.inventory_movements m where m.product_id = p_product_id) then
    raise exception 'IB:OPENING_EXISTS' using hint = 'لهذا الصنف حركات مسجلة، ولا يمكن إضافة رصيد افتتاحي له. استخدم التسوية.';
  end if;
  if p_corrects_movement_id is not null and not exists (
    select 1 from public.inventory_movements m where m.id = p_corrects_movement_id and m.product_id = p_product_id
  ) then
    raise exception 'IB:INVALID' using hint = 'الحركة المصححة غير موجودة لهذا الصنف.';
  end if;

  -- 4. Authoritative balances: the candidate is placed in the timeline (occurred_at, recorded_at, id);
  --    the balance after it and after every later movement must stay >= 0 (protects back-dated entries).
  v_delta := private.movement_delta(p_type, p_quantity);
  with ledger as (
    select m.id, m.occurred_at, m.recorded_at, private.movement_delta(m.movement_type, m.quantity) as delta, false as candidate
    from public.inventory_movements m
    where m.product_id = p_product_id and m.status = 'posted'
    union all
    select p_id, p_occurred_at, v_recorded, v_delta, true
  ),
  ordered as (
    select l.*,
           sum(l.delta) over (order by l.occurred_at, l.recorded_at, l.id rows between unbounded preceding and current row) as after_balance,
           row_number() over (order by l.occurred_at, l.recorded_at, l.id) as rn
    from ledger l
  )
  select c.after_balance - c.delta, c.after_balance, (select min(o.after_balance) from ordered o where o.rn >= c.rn)
    into v_before, v_after, v_min
  from ordered c
  where c.candidate;

  if v_min < 0 then
    v_max_allowed := greatest(0, -v_delta + v_min);
    if v_after >= 0 then
      raise exception 'IB:BREAKS_LATER' using hint = format(
        'لا يمكن تسجيل هذه الكمية بهذا التاريخ لأن حركات لاحقة ستصبح برصيد سالب. أقصى كمية مسموحة في هذا التاريخ: %s %s.',
        trim_scale(v_max_allowed), v_unit.symbol);
    end if;
    raise exception 'IB:INSUFFICIENT_STOCK' using hint = format(
      'الكمية أكبر من الرصيد المتاح (%s %s). أقصى كمية مسموحة: %s %s.',
      trim_scale(v_before), v_unit.symbol, trim_scale(v_max_allowed), v_unit.symbol);
  end if;

  -- The balance the user reviewed must still be the real one.
  if p_expected_before is not null and (p_expected_before <> v_before or p_expected_after is distinct from v_after) then
    raise exception 'IB:BALANCE_CHANGED' using hint = 'تغيّر رصيد هذا الصنف منذ المراجعة. تم تحديث البيانات؛ راجع الرصيد الجديد ثم أعد الاعتماد.';
  end if;

  -- 5. Record and post in the same transaction.
  insert into public.inventory_movements (
    id, product_id, movement_type, quantity, unit_id, entry, occurred_at, recorded_at, posted_at, status,
    waste_reason, reason_text, notes, corrects_movement_id, balance_before, balance_after, created_by
  ) values (
    p_id, p_product_id, p_type, p_quantity, v_product.unit_id, coalesce(p_entry, '{"method":"base"}'::jsonb),
    date_trunc('milliseconds', p_occurred_at), v_recorded, private.now_ms(), 'posted',
    p_waste_reason, v_reason, btrim(coalesce(p_notes, '')), p_corrects_movement_id, v_before, v_after, auth.uid()
  )
  returning * into v_row;

  return jsonb_build_object('status', 'posted', 'movement', to_jsonb(v_row));
end;
$$;

------------------------------------------------------------------------------
-- Public RPCs (owner only)
------------------------------------------------------------------------------

create or replace function public.post_inventory_movement(
  p_id uuid,
  p_product_id uuid,
  p_type text,
  p_quantity numeric,
  p_entry jsonb,
  p_occurred_at timestamptz,
  p_waste_reason text default null,
  p_reason_text text default '',
  p_notes text default '',
  p_corrects_movement_id uuid default null,
  p_expected_before numeric default null,
  p_expected_after numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_owner();
  return private.post_movement(
    p_id, p_product_id, p_type, p_quantity, p_entry, p_occurred_at, p_waste_reason,
    p_reason_text, p_notes, p_corrects_movement_id, p_expected_before, p_expected_after
  );
end;
$$;

-- Creates or updates a product; a new product's opening balance is posted in the same transaction.
create or replace function public.save_product(
  p_id uuid,
  p_name text,
  p_category_id uuid,
  p_unit_id uuid,
  p_roll_mode text,
  p_roll_length numeric,
  p_min_stock numeric,
  p_active boolean,
  p_notes text,
  p_opening_id uuid default null,
  p_opening_quantity numeric default null,
  p_opening_entry jsonb default null,
  p_opening_occurred_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.products%rowtype;
  v_opening jsonb;
begin
  perform private.assert_owner();
  insert into public.products (id, name, category_id, unit_id, roll_mode, roll_length, min_stock, active, notes)
  values (p_id, btrim(p_name), p_category_id, p_unit_id, p_roll_mode,
          case when p_roll_mode = 'fixed' then p_roll_length else null end,
          coalesce(p_min_stock, 0), coalesce(p_active, true), btrim(coalesce(p_notes, '')))
  on conflict (id) do update set
    name = excluded.name,
    category_id = excluded.category_id,
    unit_id = excluded.unit_id,
    roll_mode = excluded.roll_mode,
    roll_length = excluded.roll_length,
    min_stock = excluded.min_stock,
    active = excluded.active,
    notes = excluded.notes
  returning * into v_row;

  if p_opening_id is not null and coalesce(p_opening_quantity, 0) > 0 then
    v_opening := private.post_movement(
      p_opening_id, v_row.id, 'opening', p_opening_quantity, p_opening_entry, p_opening_occurred_at,
      null, '', '', null, null, null
    );
  end if;

  return jsonb_build_object('product', to_jsonb(v_row), 'opening', v_opening);
exception
  when unique_violation then
    raise exception 'IB:DUPLICATE_NAME' using hint = 'يوجد صنف آخر بنفس الاسم.';
end;
$$;

-- Reconciliation: every posted movement's stored balances must match a full recomputation of the ledger.
create or replace function public.inventory_reconciliation()
returns table (product_id uuid, movement_id uuid, stored_after numeric, recomputed_after numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with ordered as (
    select m.product_id, m.id, m.balance_after,
           sum(private.movement_delta(m.movement_type, m.quantity))
             over (partition by m.product_id order by m.occurred_at, m.recorded_at, m.id rows between unbounded preceding and current row) as recomputed
    from public.inventory_movements m
    where m.status = 'posted' and public.is_owner()
  )
  select o.product_id, o.id, o.balance_after, o.recomputed
  from ordered o
  where o.recomputed < 0;
$$;
comment on function public.inventory_reconciliation() is
  'Returns posted movements whose recomputed running balance is negative (must be empty). balance_before/after are audit snapshots at posting time; back-dated entries can legitimately change later running balances.';
