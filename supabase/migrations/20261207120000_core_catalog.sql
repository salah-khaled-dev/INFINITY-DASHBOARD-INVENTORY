-- INFINITY BRIGHT — core: owner authorization, measurement units, categories, products, payment methods.
-- Single-owner system: business data is readable/writable only by the one Auth user listed in app_owner.

create schema if not exists private;
revoke all on schema private from public;

------------------------------------------------------------------------------
-- Owner authorization
------------------------------------------------------------------------------

-- Singleton: at most one row. No client role has any privilege on it (see security migration);
-- it is set only by a database administrator through private.set_owner_by_email().
create table public.app_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users (id) on delete restrict,
  assigned_at timestamptz not null default now()
);
comment on table public.app_owner is 'The single Auth user allowed to access business data. Admin-managed only.';

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_owner o where o.user_id = (select auth.uid())
  );
$$;
comment on function public.is_owner() is 'True when the caller (auth.uid()) is the registered owner.';

create or replace function private.assert_owner()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'IB:NOT_AUTHORIZED' using hint = 'هذا الحساب غير مصرح له بالوصول إلى بيانات المؤسسة.', errcode = '42501';
  end if;
end;
$$;

-- Admin only (not callable through the API): registers the owner by looking the email up in auth.users.
create or replace function private.set_owner_by_email(p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select u.id into v_id from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_id is null then
    raise exception 'No auth user with email %', p_email;
  end if;
  insert into public.app_owner (singleton, user_id) values (true, v_id)
  on conflict (singleton) do update set user_id = excluded.user_id, assigned_at = now();
  return v_id;
end;
$$;

-- Millisecond timestamps: the app compares stamps in ms, so stored times are truncated to ms.
create or replace function private.now_ms()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select date_trunc('milliseconds', now()); $$;

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := private.now_ms();
  return new;
end;
$$;

------------------------------------------------------------------------------
-- Measurement units (configuration)
------------------------------------------------------------------------------

create table public.units (
  id uuid primary key default gen_random_uuid(),
  -- Stable code for built-in units; the app identifies "meter" (roll products) by it.
  code text unique check (code ~ '^[a-z_]{2,20}$'),
  name text not null check (char_length(btrim(name)) between 2 and 40),
  symbol text not null check (char_length(btrim(symbol)) between 1 and 8),
  allows_fraction boolean not null default true,
  built_in boolean not null default false,
  created_at timestamptz not null default date_trunc('milliseconds', now()),
  constraint units_builtin_has_code check (not built_in or code is not null)
);
create unique index units_name_key on public.units (lower(btrim(name)));

-- Built-in units are configuration required by the app (not business records).
insert into public.units (code, name, symbol, allows_fraction, built_in) values
  ('meter', 'متر', 'م', true, true),
  ('liter', 'لتر', 'لتر', true, true),
  ('bottle', 'عبوة', 'عبوة', false, true),
  ('piece', 'قطعة', 'قطعة', false, true),
  ('kilogram', 'كيلوجرام', 'كجم', true, true),
  ('box', 'كرتون', 'كرتون', false, true);

------------------------------------------------------------------------------
-- Categories
------------------------------------------------------------------------------

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default date_trunc('milliseconds', now())
);
create unique index categories_name_key on public.categories (lower(btrim(name)));

------------------------------------------------------------------------------
-- Products
--   roll_mode none     -> counted only in its unit
--   roll_mode fixed    -> meters, standard roll length (roll_length)
--   roll_mode flexible -> meters, every roll has its own length (recorded per movement in entry)
------------------------------------------------------------------------------

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  category_id uuid not null references public.categories (id) on delete restrict,
  unit_id uuid not null references public.units (id) on delete restrict,
  roll_mode text not null default 'none' check (roll_mode in ('none', 'fixed', 'flexible')),
  roll_length numeric(12, 3),
  min_stock numeric(14, 3) not null default 0 check (min_stock >= 0),
  active boolean not null default true,
  notes text not null default '' check (char_length(notes) <= 1000),
  created_at timestamptz not null default date_trunc('milliseconds', now()),
  updated_at timestamptz not null default date_trunc('milliseconds', now()),
  constraint products_roll_length_rule check (
    (roll_mode = 'fixed' and roll_length is not null and roll_length > 0)
    or (roll_mode <> 'fixed' and roll_length is null)
  )
);
create unique index products_name_key on public.products (lower(btrim(name)));
create index products_category_idx on public.products (category_id);
create index products_unit_idx on public.products (unit_id);

create trigger products_touch before update on public.products
  for each row execute function private.touch_updated_at();

------------------------------------------------------------------------------
-- Payment methods (configuration, exactly the methods the app already uses)
------------------------------------------------------------------------------

create table public.payment_methods (
  code text primary key check (code ~ '^[a-z]{2,20}$'),
  label_ar text not null,
  sort_order integer not null unique
);

insert into public.payment_methods (code, label_ar, sort_order) values
  ('cash', 'نقدي', 1),
  ('card', 'شبكة', 2),
  ('transfer', 'تحويل بنكي', 3),
  ('tabby', 'تابي', 4),
  ('tamara', 'تمارا', 5),
  ('credit', 'ذمم', 6);
