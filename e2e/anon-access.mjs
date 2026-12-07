/**
 * Live check: with only the PUBLIC (publishable) key and no session, the database exposes nothing.
 * Reads URL + publishable key from .env.local. Nothing is printed except PASS/FAIL lines.
 *   node e2e/anon-access.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]),
);
const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!url?.includes('ctzydugygtranaaqokpb')) {
  console.log('STOP  .env.local does not point at project ctzydugygtranaaqokpb');
  process.exit(1);
}
if (!key?.startsWith('sb_publishable_') && !key?.startsWith('eyJ')) {
  console.log('STOP  .env.local key is not a publishable/anon key');
  process.exit(1);
}
const anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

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

for (const t of ['units', 'categories', 'products', 'payment_methods', 'inventory_movements', 'product_balances', 'daily_closings', 'closing_invoices', 'closing_amendments', 'app_owner']) {
  await check(`anon cannot read ${t}`, async () => {
    const { data, error } = await anon.from(t).select('*').limit(1);
    assert(error || (data ?? []).length === 0, `${(data ?? []).length} row(s) visible`);
  });
}
await check('anon cannot insert a category', async () => {
  const { error } = await anon.from('categories').insert({ name: 'QA-TEST anon' });
  assert(error, 'insert succeeded');
});
for (const [fn, args] of [
  ['is_owner', {}],
  ['post_inventory_movement', { p_id: crypto.randomUUID(), p_product_id: crypto.randomUUID(), p_type: 'incoming', p_quantity: 1, p_entry: {}, p_occurred_at: new Date().toISOString() }],
  ['save_closing_draft', { p_expected_revision: 0, p_business_date: '2001-01-01', p_manager_name: '', p_blank_rows: 0, p_layout_version: 2, p_rows: [] }],
  ['import_backup', { p: {} }],
]) {
  await check(`anon cannot call ${fn}()`, async () => {
    const { error } = await anon.rpc(fn, args);
    assert(error, 'call succeeded');
  });
}
await check('Private admin function is not reachable through the API', async () => {
  const { error } = await anon.schema('private').rpc('set_owner_by_email', { p_email: 'x@example.com' });
  assert(error, 'private function callable');
});

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
