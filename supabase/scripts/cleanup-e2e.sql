-- Admin-only cleanup of e2e TEST records (project ctzydugygtranaaqokpb).
-- Removes ONLY rows marked by the e2e tests:
--   categories / products whose name starts with 'QA-TEST', their movements,
--   and daily closings whose manager_name starts with 'QA-TEST' (with their invoices and amendments).
-- Never touches tables, policies, functions, units, payment methods, the owner or Auth.
-- One statement = one transaction: either everything below is removed or nothing is.
--   npx supabase db query --remote --yes --file supabase/scripts/cleanup-e2e.sql
do $$
declare
  v_closings uuid[];
  v_products uuid[];
begin
  -- Immutability triggers allow deletes only in an explicit admin maintenance session.
  perform set_config('ib.maintenance', 'on', true);

  select coalesce(array_agg(id), '{}') into v_closings from public.daily_closings where manager_name like 'QA-TEST%';
  select coalesce(array_agg(id), '{}') into v_products from public.products where name like 'QA-TEST%';

  delete from public.closing_amendments where closing_id = any (v_closings);
  delete from public.closing_invoices where closing_id = any (v_closings);
  delete from public.daily_closings where id = any (v_closings);

  delete from public.inventory_movements where product_id = any (v_products);
  delete from public.products where id = any (v_products);
  delete from public.categories where name like 'QA-TEST%';

  raise notice 'e2e cleanup: % closings, % products removed', cardinality(v_closings), cardinality(v_products);
end
$$;
