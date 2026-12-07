-- INFINITY BRIGHT — Row Level Security and privileges.
-- Model: single owner. Every business row is visible/writable only when public.is_owner().
-- anon has no access to anything. Writes that must stay consistent (movements, products,
-- closings, invoices) go only through SECURITY DEFINER functions that call private.assert_owner().

------------------------------------------------------------------------------
-- RLS on every table in public
------------------------------------------------------------------------------
alter table public.app_owner enable row level security;
alter table public.units enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.payment_methods enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.daily_closings enable row level security;
alter table public.closing_invoices enable row level security;
alter table public.closing_amendments enable row level security;

------------------------------------------------------------------------------
-- Table privileges: start from nothing, grant only what is needed
------------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- app_owner: no client privilege at all (cannot be read or changed through the API).

grant select, insert, update, delete on public.units to authenticated;
grant select, insert, update, delete on public.categories to authenticated;
grant select, delete on public.products to authenticated;          -- insert/update via save_product()
grant select on public.payment_methods to authenticated;
grant select on public.inventory_movements to authenticated;        -- insert via post_inventory_movement()
grant select on public.daily_closings to authenticated;             -- writes via closing RPCs
grant select on public.closing_invoices to authenticated;
grant select on public.closing_amendments to authenticated;
grant select on public.product_balances to authenticated;

------------------------------------------------------------------------------
-- Policies (owner only; no policy ever targets anon)
------------------------------------------------------------------------------
create policy units_owner_select on public.units for select to authenticated using ((select public.is_owner()));
create policy units_owner_insert on public.units for insert to authenticated with check ((select public.is_owner()));
create policy units_owner_update on public.units for update to authenticated using ((select public.is_owner())) with check ((select public.is_owner()));
create policy units_owner_delete on public.units for delete to authenticated using ((select public.is_owner()));

create policy categories_owner_select on public.categories for select to authenticated using ((select public.is_owner()));
create policy categories_owner_insert on public.categories for insert to authenticated with check ((select public.is_owner()));
create policy categories_owner_update on public.categories for update to authenticated using ((select public.is_owner())) with check ((select public.is_owner()));
create policy categories_owner_delete on public.categories for delete to authenticated using ((select public.is_owner()));

create policy products_owner_select on public.products for select to authenticated using ((select public.is_owner()));
create policy products_owner_delete on public.products for delete to authenticated using ((select public.is_owner()));

create policy payment_methods_owner_select on public.payment_methods for select to authenticated using ((select public.is_owner()));
create policy movements_owner_select on public.inventory_movements for select to authenticated using ((select public.is_owner()));
create policy closings_owner_select on public.daily_closings for select to authenticated using ((select public.is_owner()));
create policy invoices_owner_select on public.closing_invoices for select to authenticated using ((select public.is_owner()));
create policy amendments_owner_select on public.closing_amendments for select to authenticated using ((select public.is_owner()));

------------------------------------------------------------------------------
-- Function privileges: nothing is executable by PUBLIC/anon; only the RPCs by authenticated.
------------------------------------------------------------------------------
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke usage on schema private from anon, authenticated;

grant execute on function public.is_owner() to authenticated;
grant execute on function public.post_inventory_movement(uuid, uuid, text, numeric, jsonb, timestamptz, text, text, text, uuid, numeric, numeric) to authenticated;
grant execute on function public.save_product(uuid, text, uuid, uuid, text, numeric, numeric, boolean, text, uuid, numeric, jsonb, timestamptz) to authenticated;
grant execute on function public.inventory_reconciliation() to authenticated;
grant execute on function public.save_closing_draft(integer, date, text, integer, integer, jsonb) to authenticated;
grant execute on function public.finalize_daily_closing(integer, date, text, integer, jsonb, numeric, numeric, integer) to authenticated;
grant execute on function public.amend_daily_closing(date, bigint, text, text, jsonb) to authenticated;

-- Functions created later in this schema must not become executable by PUBLIC by default.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;
