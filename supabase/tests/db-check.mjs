/**
 * Runs every migration on a real Postgres engine (PGlite) inside a Supabase-like environment,
 * then verifies constraints, RLS/owner authorization, atomic posting and daily-closing rules.
 *   npm run test:db
 * Nothing here touches the remote project.
 */
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = 'supabase/migrations';
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const uuid = () => crypto.randomUUID();

const db = new PGlite();

// --- Supabase-like environment -------------------------------------------------
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated, service_role;
  -- Supabase grants everything on new public objects to the API roles by default:
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  insert into auth.users values ('${OWNER}', 'owner@example.test'), ('${OTHER}', 'other@example.test');
`);

for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
  try {
    await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
    console.log(`migrated ${file}`);
  } catch (e) {
    console.log(`MIGRATION FAILED ${file}: ${e.message}`);
    process.exit(1);
  }
}

// --- helpers -------------------------------------------------------------------
const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push(true);
    console.log(`PASS  ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${name}\n      ${String(e?.message ?? e).split('\n')[0]}`);
  }
};
const assert = (c, m) => {
  if (!c) throw new Error(m);
};

/** Runs SQL as a client role (anon / authenticated with a user id), like PostgREST does. */
async function as(role, userId, sql, params = []) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
  await db.exec(`set role ${role}`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role');
  }
}
const owner = (sql, params) => as('authenticated', OWNER, sql, params);
const other = (sql, params) => as('authenticated', OTHER, sql, params);
const anon = (sql, params) => as('anon', null, sql, params);
async function rejects(promise, pattern) {
  try {
    await promise;
  } catch (e) {
    const text = `${e.message} ${e.hint ?? ''}`;
    if (pattern && !pattern.test(text)) throw new Error(`rejected with unexpected error: ${text}`);
    return text;
  }
  throw new Error('expected a rejection, but it succeeded');
}

// --- owner setup ---------------------------------------------------------------
await check('Before an owner is registered, nobody can read business data', async () => {
  const r = await owner('select count(*)::int as n from public.units');
  assert(r.rows[0].n === 0, `owner-to-be saw ${r.rows[0].n} units before registration`);
});
await db.query(`select private.set_owner_by_email('owner@example.test')`);

const meter = (await owner(`select id from public.units where code = 'meter'`)).rows[0].id;
const bottle = (await owner(`select id from public.units where code = 'bottle'`)).rows[0].id;

// --- security ------------------------------------------------------------------
await check('RLS is enabled on every table in public', async () => {
  const r = await db.query(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                            where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
  assert(r.rows.length === 0, `RLS off: ${r.rows.map((x) => x.relname).join(', ')}`);
});
await check('anon: no table privilege at all', async () => {
  for (const t of ['units', 'categories', 'products', 'inventory_movements', 'daily_closings', 'closing_invoices', 'app_owner', 'payment_methods']) {
    await rejects(anon(`select * from public.${t}`), /permission denied/);
  }
});
await check('anon: cannot call any RPC', async () => {
  await rejects(anon(`select public.is_owner()`), /permission denied/);
  await rejects(anon(`select public.save_closing_draft(0, current_date, '', 0, 2, '[]')`), /permission denied/);
});
await check('Non-owner authenticated user: sees nothing, every RPC refused', async () => {
  const r = await other('select count(*)::int as n from public.units');
  assert(r.rows[0].n === 0, 'non-owner can read units');
  await rejects(other(`select public.save_closing_draft(0, current_date, '', 0, 2, '[]')`), /NOT_AUTHORIZED/);
  await rejects(other(`select public.post_inventory_movement($1, $2, 'incoming', 1, '{"method":"base"}', now())`, [uuid(), uuid()]), /NOT_AUTHORIZED/);
  await rejects(other(`insert into public.categories (name) values ('hack')`), /row-level security/);
});
await check('Nobody can read or change app_owner through the API', async () => {
  await rejects(owner(`select * from public.app_owner`), /permission denied/);
  await rejects(other(`insert into public.app_owner (user_id) values ('${OTHER}')`), /permission denied/);
  await rejects(owner(`select private.set_owner_by_email('other@example.test')`), /permission denied/);
});
await check('Owner cannot write movements/closings/products directly (RPC only)', async () => {
  await rejects(owner(`insert into public.inventory_movements (id, product_id, movement_type, quantity, unit_id, occurred_at) values ($1, $2, 'incoming', 1, $3, now())`, [uuid(), uuid(), meter]), /permission denied/);
  await rejects(owner(`insert into public.daily_closings (business_date, status, draft_rows) values (current_date, 'DRAFT', '[]')`), /permission denied/);
  await rejects(owner(`insert into public.products (name, category_id, unit_id) values ('x', $1, $2)`, [uuid(), meter]), /permission denied/);
});
await check('No SECURITY DEFINER function lacks a fixed search_path', async () => {
  const r = await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname in ('public','private') and p.prosecdef
                              and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
  assert(r.rows.length === 0, r.rows.map((x) => x.proname).join(', '));
});

// --- catalog -------------------------------------------------------------------
let cat;
let ppf;
let colored;
let alcohol;
await check('Owner creates a category; duplicate names refused', async () => {
  cat = (await owner(`insert into public.categories (name, sort_order) values ('أفلام الحماية PPF', 1) returning id`)).rows[0].id;
  await rejects(owner(`insert into public.categories (name) values (' أفلام الحماية ppf ')`), /duplicate key|unique/);
});
await check('Products: fixed 15 m roll, flexible colored PPF, bottle unit', async () => {
  ppf = uuid();
  colored = uuid();
  alcohol = uuid();
  await owner(`select public.save_product($1, 'PPF لامع', $2, $3, 'fixed', 15, 5, true, '')`, [ppf, cat, meter]);
  await owner(`select public.save_product($1, 'PPF ألوان', $2, $3, 'flexible', null, 0, true, '')`, [colored, cat, meter]);
  await owner(`select public.save_product($1, 'كحول', $2, $3, 'none', null, 0, true, '')`, [alcohol, cat, bottle]);
  const r = await owner(`select name, roll_mode, roll_length::text from public.products order by name`);
  assert(r.rows.length === 3, 'products not stored');
  assert(r.rows.find((x) => x.name === 'PPF لامع').roll_length === '15.000', 'roll length lost');
  assert(r.rows.find((x) => x.name === 'PPF ألوان').roll_length === null, 'flexible must not have a universal length');
});
await check('Rules: rolls only for meter, fixed needs a length, duplicate product name refused', async () => {
  await rejects(owner(`select public.save_product($1, 'x1', $2, $3, 'fixed', 15, 0, true, '')`, [uuid(), cat, bottle]), /ROLLS_NEED_METER/);
  await rejects(owner(`select public.save_product($1, 'x2', $2, $3, 'fixed', null, 0, true, '')`, [uuid(), cat, meter]), /roll_length_rule/);
  await rejects(owner(`select public.save_product($1, 'ppf لامع', $2, $3, 'none', null, 0, true, '')`, [uuid(), cat, meter]), /DUPLICATE_NAME/);
});

// --- inventory -----------------------------------------------------------------
const post = (id, product, type, qty, extra = {}) =>
  owner(
    `select public.post_inventory_movement($1, $2, $3, $4, $5, $6, $7, $8, '', null, $9, $10) as r`,
    [id, product, type, qty, JSON.stringify(extra.entry ?? { method: 'base' }), extra.at ?? new Date().toISOString(), extra.reason ?? null, extra.text ?? '', extra.before ?? null, extra.after ?? null],
  ).then((x) => x.rows[0].r);
const balance = async (product) => Number((await owner(`select balance from public.product_balances where product_id = $1`, [product])).rows[0].balance);

const t0 = Date.now() - 3600_000;
const iso = (offsetMin) => new Date(t0 + offsetMin * 60_000).toISOString();
const inbound = uuid();
await check('Inbound 1.5 rolls (22.5 m) posts and increases stock', async () => {
  const r = await post(inbound, ppf, 'incoming', 22.5, { entry: { method: 'rolls', rolls: 1500, rollLength: 15000 }, at: iso(0) });
  assert(r.status === 'posted' && Number(r.movement.balance_after) === 22.5, JSON.stringify(r));
  assert((await balance(ppf)) === 22.5, 'balance');
});
await check('Retrying the same submission does not post twice', async () => {
  const r = await post(inbound, ppf, 'incoming', 22.5, { at: iso(0) });
  assert(r.status === 'duplicate', r.status);
  assert((await balance(ppf)) === 22.5, `balance ${await balance(ppf)}`);
});
await check('Outbound 7.5 m decreases stock; before/after computed by the database', async () => {
  const r = await post(uuid(), ppf, 'outgoing', 7.5, { at: iso(10) });
  assert(Number(r.movement.balance_before) === 22.5 && Number(r.movement.balance_after) === 15, JSON.stringify(r.movement));
  assert((await balance(ppf)) === 15, 'balance');
});
await check('Outbound above available stock is rejected (no negative stock)', async () => {
  const msg = await rejects(post(uuid(), ppf, 'outgoing', 15.001, { at: iso(20) }), /INSUFFICIENT_STOCK/);
  assert(/أقصى كمية مسموحة: 15/.test(msg), msg);
  assert((await balance(ppf)) === 15, 'balance changed');
});
await check('Back-dated outbound that would break a later movement is rejected', async () => {
  await rejects(post(uuid(), ppf, 'outgoing', 20, { at: iso(5) }), /BREAKS_LATER|INSUFFICIENT_STOCK/);
});
await check('Waste reduces stock; "أخرى" without text rejected, with text accepted', async () => {
  await rejects(post(uuid(), ppf, 'waste', 1, { at: iso(30), reason: 'other', text: '' }), /WASTE_REASON/);
  await rejects(post(uuid(), ppf, 'waste', 1, { at: iso(30) }), /WASTE_REASON/);
  await post(uuid(), ppf, 'waste', 1, { at: iso(30), reason: 'wrong_cut' });
  await post(uuid(), ppf, 'waste', 0.5, { at: iso(31), reason: 'other', text: 'خدش أثناء النقل' });
  assert((await balance(ppf)) === 13.5, `balance ${await balance(ppf)}`);
});
await check('Flexible PPF keeps each roll length in the entry', async () => {
  const r = await post(uuid(), colored, 'incoming', 17.5, { entry: { method: 'flexRolls', count: 1, lengthEach: 17500 }, at: iso(0) });
  assert(r.movement.entry.lengthEach === 17500, JSON.stringify(r.movement.entry));
});
await check('Units: bottle refuses fractions; unit of a product with movements cannot change', async () => {
  await rejects(post(uuid(), alcohol, 'incoming', 1.5, { at: iso(0) }), /FRACTION_NOT_ALLOWED/);
  await post(uuid(), alcohol, 'incoming', 3, { at: iso(0) });
  await rejects(owner(`select public.save_product($1, 'كحول', $2, $3, 'none', null, 0, true, '')`, [alcohol, cat, meter]), /UNIT_LOCKED/);
});
await check('Stale review (expected balance) is rejected', async () => {
  await rejects(post(uuid(), ppf, 'outgoing', 1, { at: iso(40), before: 99, after: 98 }), /BALANCE_CHANGED/);
});
await check('Posted movements are immutable (even for the owner)', async () => {
  await rejects(owner(`update public.inventory_movements set quantity = 1 where id = $1`, [inbound]), /permission denied/);
  await rejects(db.query(`update public.inventory_movements set quantity = 1 where id = $1`, [inbound]), /MOVEMENT_IMMUTABLE/);
  await rejects(db.query(`delete from public.inventory_movements where id = $1`, [inbound]), /MOVEMENT_IMMUTABLE/);
});
await check('Product with movements cannot be deleted; reconciliation finds no negative balance', async () => {
  await rejects(owner(`delete from public.products where id = $1`, [ppf]), /foreign key/);
  const r = await owner(`select * from public.inventory_reconciliation()`);
  assert(r.rows.length === 0, `${r.rows.length} problems`);
});
await check('Concurrent postings: two outbound 10 m against 13.5 m → only one succeeds', async () => {
  // Same product lock: run sequentially through the function like two racing requests would serialize.
  const a = post(uuid(), ppf, 'outgoing', 10, { at: iso(50) });
  const b = post(uuid(), ppf, 'outgoing', 10, { at: iso(51) });
  const settled = await Promise.allSettled([a, b]);
  assert(settled.filter((s) => s.status === 'fulfilled').length === 1, settled.map((s) => s.status).join(','));
  assert((await balance(ppf)) === 3.5, `balance ${await balance(ppf)}`);
});

// --- daily closing -------------------------------------------------------------
const today = (await db.query(`select private.riyadh_today()::text as d`)).rows[0].d;
const rows = [
  { id: 'r1', invoiceNo: '1001', customer: 'عميل أ', mobile: '0500000000', description: 'PPF كامل', amount: '1500', method: 'cash', paid: '1500' },
  { id: 'r2', invoiceNo: '1002', customer: 'عميل ب', mobile: '', description: 'تظليل', amount: '٨٠٠٫٥٠', method: 'card', paid: '800.50' },
  { id: 'r3', invoiceNo: '1003', customer: 'عميل ج', mobile: '', description: 'تلميع', amount: '600', method: 'credit', paid: '200' },
  { id: 'r4', invoiceNo: '', customer: '', mobile: '', description: '', amount: '', method: '', paid: '' },
];
let rev;
await check('Draft: save, reload, optimistic revision conflict', async () => {
  rev = (await owner(`select public.save_closing_draft(0, $1, 'المدير', 0, 2, $2) as r`, [today, JSON.stringify(rows.slice(0, 1))])).rows[0].r;
  assert(rev === 1, `rev ${rev}`);
  rev = (await owner(`select public.save_closing_draft(1, $1, 'المدير', 0, 2, $2) as r`, [today, JSON.stringify(rows)])).rows[0].r;
  assert(rev === 2, `rev ${rev}`);
  await rejects(owner(`select public.save_closing_draft(1, $1, 'x', 0, 2, '[]')`, [today]), /DRAFT_CONFLICT/);
  const d = (await owner(`select draft_rows from public.daily_closings where status = 'DRAFT'`)).rows[0].draft_rows;
  assert(d.length === 4 && d[1].amount === '٨٠٠٫٥٠', 'draft rows not preserved as typed');
});
await check('Finalize refuses invalid rows (paid > amount) and changes nothing', async () => {
  const bad = rows.map((r) => (r.id === 'r3' ? { ...r, paid: '700' } : r));
  await rejects(owner(`select public.finalize_daily_closing(2, $1, 'المدير', 0, $2)`, [today, JSON.stringify(bad)]), /المدفوع أكبر/);
  const s = (await owner(`select status from public.daily_closings`)).rows;
  assert(s.length === 1 && s[0].status === 'DRAFT', JSON.stringify(s));
});
await check('Finalize: totals and payment breakdown recomputed by the database', async () => {
  await owner(`select public.finalize_daily_closing(2, $1, 'المدير', 0, $2)`, [today, JSON.stringify(rows)]);
  const c = (await owner(`select status, invoice_count, total_sales::text, total_collected::text, total_outstanding::text, payment_breakdown from public.daily_closings`)).rows[0];
  assert(c.status === 'CLOSED' && c.invoice_count === 3, JSON.stringify(c));
  assert(c.total_sales === '2900.50' && c.total_collected === '2500.50' && c.total_outstanding === '400.00', JSON.stringify(c));
  const credit = c.payment_breakdown.find((b) => b.method === 'credit');
  assert(credit.count === 1 && Number(credit.paid) === 200 && Number(credit.invoiced) === 600, JSON.stringify(credit));
  assert(c.payment_breakdown.length === 6, 'breakdown must list all methods');
});
await check('Totals mismatch with what was reviewed rolls back the whole finalization', async () => {
  const yesterday = (await db.query(`select (private.riyadh_today() - 1)::text as d`)).rows[0].d;
  await rejects(owner(`select public.finalize_daily_closing(0, $1, 'x', 0, $2, 9999, null, null)`, [yesterday, JSON.stringify(rows)]), /TOTALS_MISMATCH/);
  const n = (await owner(`select count(*)::int as n from public.daily_closings where business_date = $1`, [yesterday])).rows[0].n;
  const inv = (await db.query(`select count(*)::int as n from public.closing_invoices i join public.daily_closings c on c.id = i.closing_id where c.business_date = $1`, [yesterday])).rows[0].n;
  assert(n === 0 && inv === 0, `partial write left behind: closings ${n}, invoices ${inv}`);
});
await check('Duplicate finalization of the same date is rejected', async () => {
  await rejects(owner(`select public.finalize_daily_closing(0, $1, 'x', 0, $2)`, [today, JSON.stringify(rows)]), /ALREADY_CLOSED/);
});
await check('Closed day is locked (no direct edits, even as admin without the function)', async () => {
  await rejects(owner(`update public.closing_invoices set amount = 1`), /permission denied/);
  await rejects(db.query(`update public.closing_invoices set amount_paid = 0`), /CLOSING_LOCKED/);
  await rejects(db.query(`update public.daily_closings set manager_name = 'x'`), /CLOSING_LOCKED/);
  await rejects(db.query(`delete from public.daily_closings`), /CLOSING_LOCKED/);
});
await check('Future date cannot be finalized', async () => {
  await rejects(owner(`select public.finalize_daily_closing(0, ($1::date + 1), 'x', 0, $2)`, [today, JSON.stringify(rows)]), /FUTURE_DATE/);
});
await check('Audited correction keeps the previous version; stale stamp refused', async () => {
  const c = (await owner(`select (extract(epoch from finalized_at) * 1000)::bigint as stamp from public.daily_closings`)).rows[0];
  await rejects(owner(`select public.amend_daily_closing($1, $2, 'قصير', 'x', $3)`, [today, c.stamp, JSON.stringify(rows)]), /REASON_REQUIRED/);
  await rejects(owner(`select public.amend_daily_closing($1, 1, 'تصحيح مبلغ الفاتورة', 'x', $2)`, [today, JSON.stringify(rows)]), /RECORD_CONFLICT/);
  const fixed = rows.map((r) => (r.id === 'r3' ? { ...r, paid: '600' } : r));
  await owner(`select public.amend_daily_closing($1, $2, 'تحصيل باقي الفاتورة 1003', 'المدير', $3)`, [today, c.stamp, JSON.stringify(fixed)]);
  const after = (await owner(`select total_collected::text, total_outstanding::text, last_modification_reason from public.daily_closings`)).rows[0];
  assert(after.total_collected === '2900.50' && after.total_outstanding === '0.00', JSON.stringify(after));
  const prev = (await owner(`select previous_snapshot from public.closing_amendments`)).rows[0].previous_snapshot;
  assert(prev.totals.totalCollected === 250050 && prev.invoices.length === 3, JSON.stringify(prev.totals));
});

// --- import (restore) ----------------------------------------------------------
await check('Restore is refused when the database is not empty', async () => {
  await rejects(owner(`select public.import_backup('{}'::jsonb)`), /NOT_EMPTY/);
});

// --- maintenance cleanup (what the e2e cleanup script does) --------------------
await check('Admin maintenance cleanup removes all business rows; config and owner stay', async () => {
  await db.exec(`
    begin;
    set local ib.maintenance = 'on';
    delete from public.closing_amendments;
    delete from public.closing_invoices;
    delete from public.daily_closings;
    delete from public.inventory_movements;
    delete from public.products;
    delete from public.categories;
    delete from public.units where not built_in;
    commit;
  `);
  const r = await db.query(`select (select count(*) from public.products)::int p, (select count(*) from public.inventory_movements)::int m,
                                   (select count(*) from public.daily_closings)::int c, (select count(*) from public.units)::int u,
                                   (select count(*) from public.app_owner)::int o`);
  const x = r.rows[0];
  assert(x.p === 0 && x.m === 0 && x.c === 0 && x.u === 6 && x.o === 1, JSON.stringify(x));
});
await check('Restore into the empty database re-validates and imports everything', async () => {
  const c2 = uuid();
  const p2 = uuid();
  const payload = {
    units: [],
    categories: [{ id: c2, name: 'تظليل', order: 1 }],
    products: [{ id: p2, name: 'تظليل 01', categoryId: c2, unitId: meter, rollMode: 'fixed', rollLength: 30, minStock: 0, active: false, notes: '' }],
    movements: [
      { id: uuid(), productId: p2, type: 'opening', quantity: 30, entry: { method: 'base' }, occurredAt: iso(0), recordedAt: iso(0), wasteReason: null, reasonText: '', notes: '' },
      { id: uuid(), productId: p2, type: 'outgoing', quantity: 12.5, entry: { method: 'base' }, occurredAt: iso(5), recordedAt: iso(5), wasteReason: null, reasonText: '', notes: '' },
    ],
    closings: [{ date: '2026-01-15', managerName: 'م', blankRows: 0, finalizedAt: '2026-01-15T20:00:00Z', rows: rows.slice(0, 2), amendments: [] }],
    draft: null,
  };
  const r = (await owner(`select public.import_backup($1::jsonb) as r`, [JSON.stringify(payload)])).rows[0].r;
  assert(r.products === 1 && r.movements === 2 && r.closings === 1, JSON.stringify(r));
  assert((await balance(p2)) === 17.5, 'balance after restore');
  const act = (await owner(`select active from public.products where id = $1`, [p2])).rows[0].active;
  assert(act === false, 'inactive flag not restored');
  // leave the database empty again
  await db.exec(`begin; set local ib.maintenance = 'on'; delete from public.closing_invoices; delete from public.daily_closings;
                 delete from public.inventory_movements; delete from public.products; delete from public.categories; commit;`);
});

// --- scoped e2e cleanup script (supabase/scripts/cleanup-e2e.sql) ---------------
await check('e2e cleanup script removes only QA-TEST records; real data stays', async () => {
  const qaCat = (await owner(`insert into public.categories (name) values ('QA-TEST فئة') returning id`)).rows[0].id;
  const realCat = (await owner(`insert into public.categories (name) values ('فئة حقيقية') returning id`)).rows[0].id;
  const qaProd = uuid();
  const realProd = uuid();
  const opening = `select public.save_product($1, $2, $3, $4, 'none', null, 0, true, '', $5, 10, '{"method":"base"}'::jsonb, now() - interval '1 hour')`;
  await owner(opening, [qaProd, 'QA-TEST منتج', qaCat, meter, uuid()]);
  await owner(opening, [realProd, 'منتج حقيقي', realCat, meter, uuid()]);
  await owner(`select public.finalize_daily_closing(0, '2001-01-01', 'QA-TEST', 0, $1)`, [JSON.stringify(rows.slice(0, 1))]);
  await owner(`select public.finalize_daily_closing(0, '2001-01-02', 'المدير', 0, $1)`, [JSON.stringify(rows.slice(0, 1))]);

  await db.exec(readFileSync('supabase/scripts/cleanup-e2e.sql', 'utf8'));

  const r = (await db.query(`select
      (select count(*) from public.products where name like 'QA-TEST%')::int qa_p,
      (select count(*) from public.categories where name like 'QA-TEST%')::int qa_c,
      (select count(*) from public.daily_closings where manager_name like 'QA-TEST%')::int qa_d,
      (select count(*) from public.products)::int p,
      (select count(*) from public.inventory_movements)::int m,
      (select count(*) from public.daily_closings)::int d,
      (select count(*) from public.closing_invoices)::int i`)).rows[0];
  assert(r.qa_p === 0 && r.qa_c === 0 && r.qa_d === 0, `QA rows left: ${JSON.stringify(r)}`);
  assert(r.p === 1 && r.m === 1 && r.d === 1 && r.i === 1, `real rows touched: ${JSON.stringify(r)}`);
  // Outside a maintenance session the closed day still cannot be deleted.
  await rejects(db.query(`delete from public.daily_closings`), /CLOSING_LOCKED/);
  await db.exec(`begin; set local ib.maintenance = 'on'; delete from public.closing_invoices; delete from public.daily_closings;
                 delete from public.inventory_movements; delete from public.products; delete from public.categories; commit;`);
});

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
