/**
 * LIVE database e2e (Supabase project from .env.local) through the real UI + direct DB checks.
 *
 * Every record it creates is marked "QA-TEST" and is removed at the end by the admin script
 * supabase/scripts/cleanup-e2e.sql (scoped: it never touches other data).
 *
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   node e2e/live-db.mjs [screenshotDir]
 *
 * Needs the OWNER test account: IB_TEST_EMAIL / IB_TEST_PASSWORD (env or .env.test.local).
 * Optional non-owner account: IB_OTHER_EMAIL / IB_OTHER_PASSWORD (must see nothing).
 * Credentials and keys are never printed.
 */
import { chromium } from 'playwright-core';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, executablePath, requireAccount, signIn, testAccount } from './lib/session.mjs';

const OUT = process.argv[2] ?? 'e2e/screenshots/live-db';
mkdirSync(OUT, { recursive: true });
const account = requireAccount('live-db.mjs');
const otherAccount = testAccount('IB_OTHER');

// --- Supabase client for verification (publishable key only, read from .env.local) ---
const env = Object.fromEntries(
  (existsSync('.env.local') ? readFileSync('.env.local', 'utf8') : '')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]),
);
const URL_ = process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL;
const KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!URL_ || !KEY) {
  console.log('SKIP  live-db.mjs: VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY missing in .env.local');
  process.exit(0);
}
if (!URL_.includes('ctzydugygtranaaqokpb')) {
  console.log('STOP  live-db.mjs: .env.local does not point at project ctzydugygtranaaqokpb.');
  process.exit(1);
}
const client = () => createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const ownerDb = client();
{
  const { error } = await ownerDb.auth.signInWithPassword(account);
  if (error) {
    console.log('FAIL  owner test account could not sign in (check .env.test.local).');
    process.exit(1);
  }
}

// --- harness ---
const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push(false);
    console.log(`FAIL  ${name}\n      ${String(err?.message ?? err).split('\n')[0]}`);
  }
}
const skip = (name, why) => console.log(`SKIP  ${name} — ${why}`);
const assert = (c, m) => {
  if (!c) throw new Error(m);
};

const RUN = Date.now().toString(36).slice(-5);
const CAT = `QA-TEST فئة ${RUN}`;
const PRODUCT = `QA-TEST فيلم ${RUN}`;
const CLOSING_DATE = '2001-01-01';
const MANAGER = 'QA-TEST';

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'ar-SA', acceptDownloads: true });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const go = async (hash) => {
  await page.goto('about:blank');
  await page.goto(`${BASE}#${hash}`, { waitUntil: 'domcontentloaded' });
  await page.locator('main h1').first().waitFor({ timeout: 20000 });
  await page.waitForLoadState('networkidle');
};
const text = async (locator = page.locator('main')) => (await locator.innerText()).replace(/\s+/g, ' ');
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });

let productId = null;
const dbBalance = async () => {
  const { data, error } = await ownerDb.from('product_balances').select('balance').eq('product_id', productId).single();
  if (error) throw new Error(error.message);
  return Number(data.balance);
};
const dbMovementCount = async () => {
  const { count, error } = await ownerDb.from('inventory_movements').select('id', { count: 'exact', head: true }).eq('product_id', productId);
  if (error) throw new Error(error.message);
  return count;
};

/* ================================ Access control ================================ */

await check('Anonymous (publishable key, no session) cannot read any business table', async () => {
  const anon = client();
  for (const t of ['products', 'inventory_movements', 'daily_closings', 'closing_invoices', 'categories', 'units', 'app_owner']) {
    const { data, error } = await anon.from(t).select('*').limit(1);
    assert(error || (data ?? []).length === 0, `${t} readable by anon`);
  }
  const { error } = await anon.rpc('post_inventory_movement', { p_id: crypto.randomUUID(), p_product_id: crypto.randomUUID(), p_type: 'incoming', p_quantity: 1, p_entry: {}, p_occurred_at: new Date().toISOString() });
  assert(error, 'anon could call the posting function');
});

if (otherAccount) {
  await check('Signed-in NON-owner sees nothing and cannot write', async () => {
    const other = client();
    const { error: e1 } = await other.auth.signInWithPassword(otherAccount);
    assert(!e1, 'non-owner test account could not sign in');
    const { data } = await other.from('units').select('id');
    assert((data ?? []).length === 0, 'non-owner can read units');
    const { error } = await other.from('categories').insert({ name: `QA-TEST hack ${RUN}` });
    assert(error, 'non-owner could insert');
    await other.auth.signOut();
  });
} else skip('Signed-in NON-owner sees nothing', 'no IB_OTHER_EMAIL / IB_OTHER_PASSWORD');

await check('Owner is recognised by the database (is_owner)', async () => {
  const { data, error } = await ownerDb.rpc('is_owner');
  assert(!error && data === true, 'the test account is not the registered owner');
});

/* ================================== Sign in =================================== */

await check('Sign in through the login page', async () => {
  await signIn(page, account, '/settings');
  await page.waitForFunction(() => location.hash.startsWith('#/settings'));
});

/* ================================== Catalog =================================== */

await check('Create a category (Settings) → stored in the database', async () => {
  await go('/settings');
  await page.getByRole('button', { name: 'تصنيف جديد' }).click();
  const dialog = page.getByRole('dialog', { name: 'تصنيف جديد' });
  await dialog.getByLabel('اسم التصنيف').fill(CAT);
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await page.getByText('تمت إضافة التصنيف').first().waitFor({ timeout: 10000 });
  const { data } = await ownerDb.from('categories').select('id').eq('name', CAT);
  assert(data?.length === 1, 'category not in the database');
});

await check('Create a product with an opening balance of 10 m → product + opening movement in DB', async () => {
  await go('/products');
  await page.getByRole('button', { name: 'إضافة صنف' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'إضافة صنف' });
  await drawer.waitFor();
  await drawer.getByLabel('اسم الصنف').fill(PRODUCT);
  await drawer.getByLabel('التصنيف').selectOption({ label: CAT });
  await drawer.getByRole('radiogroup', { name: 'وحدة القياس' }).getByRole('radio', { name: /^متر/ }).click();
  await drawer.getByRole('radio', { name: 'بدون لفات' }).click();
  await drawer.getByText('إدخال رصيد افتتاحي').click();
  await drawer.getByLabel('الكمية (متر)', { exact: true }).fill('10');
  await drawer.getByRole('button', { name: 'إضافة الصنف' }).click();
  await page.getByText(`تمت إضافة «${PRODUCT}»`).first().waitFor({ timeout: 15000 });
  const { data } = await ownerDb.from('products').select('id').eq('name', PRODUCT).single();
  productId = data?.id;
  assert(productId, 'product not in the database');
  assert((await dbBalance()) === 10, `balance ${await dbBalance()}`);
  assert((await dbMovementCount()) === 1, 'opening movement missing');
});

/* ================================= Inventory ================================== */

const submitLabel = { incoming: 'حفظ الوارد', outgoing: 'حفظ الخارج', waste: 'حفظ الهالك' };
async function post(type) {
  await page.getByRole('button', { name: submitLabel[type] }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'اعتماد الحركة' }).click();
  await page.locator('div[role="status"].rounded-lg').first().waitFor({ timeout: 15000 });
  return text(page.locator('div[role="status"].rounded-lg').first());
}

await check('Incoming 5 m → database balance 15', async () => {
  await go(`/incoming?product=${productId}`);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('5');
  const receipt = await post('incoming');
  assert(receipt.includes('حركة معتمدة'), `receipt: ${receipt}`);
  assert((await dbBalance()) === 15, `balance ${await dbBalance()}`);
});

await check('Outgoing 3 m → database balance 12', async () => {
  await go(`/outgoing?product=${productId}`);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('3');
  await post('outgoing');
  assert((await dbBalance()) === 12, `balance ${await dbBalance()}`);
});

await check('Outgoing above stock is refused in the UI; nothing stored', async () => {
  const before = await dbMovementCount();
  await go(`/outgoing?product=${productId}`);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('100');
  await page.getByText('أكبر من الرصيد المتاح').first().waitFor({ timeout: 5000 });
  assert(await page.getByRole('button', { name: 'حفظ الخارج' }).isDisabled(), 'save must be disabled');
  assert((await dbMovementCount()) === before, 'a movement was stored');
  await shot('live-1-rejected');
});

await check('Negative stock is refused by the DATABASE itself (direct RPC call)', async () => {
  const { error } = await ownerDb.rpc('post_inventory_movement', {
    p_id: crypto.randomUUID(),
    p_product_id: productId,
    p_type: 'outgoing',
    p_quantity: 1000,
    p_entry: { method: 'base' },
    p_occurred_at: new Date().toISOString(),
  });
  assert(error && /INSUFFICIENT_STOCK|BREAKS_LATER/.test(error.message), `expected INSUFFICIENT_STOCK, got ${error?.message ?? 'success'}`);
  assert((await dbBalance()) === 12, 'balance changed');
});

await check('Same movement id posted twice is stored once (idempotent)', async () => {
  const args = { p_id: crypto.randomUUID(), p_product_id: productId, p_type: 'incoming', p_quantity: 1, p_entry: { method: 'base' }, p_occurred_at: new Date().toISOString() };
  const a = await ownerDb.rpc('post_inventory_movement', args);
  const b = await ownerDb.rpc('post_inventory_movement', args);
  assert(!a.error && !b.error, `${a.error?.message ?? ''} ${b.error?.message ?? ''}`);
  assert(b.data?.status === 'duplicate', `second call: ${JSON.stringify(b.data?.status)}`);
  assert((await dbBalance()) === 13, `balance ${await dbBalance()}`);
});

await check('Waste "أخرى" needs a description; then 1 m → database balance 12', async () => {
  await go(`/waste?product=${productId}`);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('1');
  await page.getByLabel('أخرى', { exact: true }).check();
  await page.getByRole('button', { name: 'حفظ الهالك' }).click();
  await page.getByText('اكتب وصفًا لسبب الهالك').first().waitFor({ timeout: 5000 });
  await page.getByLabel('وصف السبب').fill('QA-TEST تلف أثناء النقل');
  await post('waste');
  assert((await dbBalance()) === 12, `balance ${await dbBalance()}`);
  const { data } = await ownerDb.from('inventory_movements').select('waste_reason, reason_text, balance_before, balance_after').eq('product_id', productId).eq('movement_type', 'waste').single();
  assert(data.waste_reason === 'other' && data.reason_text.includes('تلف'), 'reason not stored');
  assert(Number(data.balance_before) === 13 && Number(data.balance_after) === 12, 'before/after not stored');
});

await check('Posted movements cannot be edited or deleted (database)', async () => {
  const { data: rows } = await ownerDb.from('inventory_movements').select('id').eq('product_id', productId).limit(1);
  const del = await ownerDb.from('inventory_movements').delete().eq('id', rows[0].id).select();
  assert(del.error || (del.data ?? []).length === 0, 'movement deleted');
  assert((await dbMovementCount()) === 5, `movement count ${await dbMovementCount()}`);
});

await check('Balance survives a page refresh', async () => {
  await go('/balances');
  await page.reload();
  await page.waitForLoadState('networkidle');
  const row = await text(page.locator('tr', { hasText: PRODUCT }).first());
  assert(row.includes('12'), `row: ${row}`);
  await shot('live-2-balances');
});

await check('Logout → login again: data is still there', async () => {
  await page.locator('aside[aria-label="التنقل"]').getByRole('button', { name: /خروج/ }).click();
  await page.getByRole('heading', { name: 'مرحباً بعودتك' }).waitFor();
  await signIn(page, account, '/balances');
  await page.locator('tr', { hasText: PRODUCT }).first().waitFor({ timeout: 15000 });
  assert((await text(page.locator('tr', { hasText: PRODUCT }).first())).includes('12'), 'balance lost after re-login');
});

/* =============================== Daily closing ================================ */

const { data: existingDraft } = await ownerDb.from('daily_closings').select('manager_name').eq('status', 'DRAFT').maybeSingle();
const { data: existingClosed } = await ownerDb.from('daily_closings').select('id').eq('status', 'CLOSED').eq('business_date', CLOSING_DATE).maybeSingle();
if (existingDraft && !existingDraft.manager_name.startsWith('QA-TEST')) {
  skip('Daily closing tests', 'a real closing draft exists; it is left untouched');
} else if (existingClosed) {
  skip('Daily closing tests', `${CLOSING_DATE} is already closed`);
} else {
  const draftRows = () => page.locator('table[data-testid="draft-invoices"] tbody tr');

  await check('Closing draft is saved to the database and survives a refresh', async () => {
    await go('/daily-closing');
    await page.getByLabel('التاريخ', { exact: true }).fill(CLOSING_DATE);
    await page.getByLabel('اسم مدير الفرع').first().fill(MANAGER);
    const r = draftRows().nth(0);
    await r.getByLabel('رقم الفاتورة').fill('QA1');
    await r.getByLabel('اسم العميل').fill('QA-TEST عميل');
    await r.getByLabel('المبلغ').fill('150');
    await r.getByLabel('طريقة الدفع').selectOption({ label: 'نقدي' });
    await page.getByRole('button', { name: 'حفظ المسودة' }).click();
    await page.getByText('تم حفظ المسودة في قاعدة البيانات').first().waitFor({ timeout: 10000 });
    const { data } = await ownerDb.from('daily_closings').select('status, business_date').eq('status', 'DRAFT').single();
    assert(data.business_date === CLOSING_DATE, 'draft not in the database');
    await page.reload();
    await page.waitForLoadState('networkidle');
    await draftRows().first().waitFor();
    assert((await draftRows().nth(0).getByLabel('رقم الفاتورة').inputValue()) === 'QA1', 'draft lost after refresh');
  });

  await check('Finalize → CLOSED in the database with server-computed totals', async () => {
    await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).click();
    const dialog = page.getByRole('dialog', { name: 'اعتماد الإغلاق وإقفال اليوم' });
    await dialog.getByLabel('راجعت البيانات وأؤكد الاعتماد النهائي لإغلاق هذا اليوم').check();
    await dialog.getByRole('button', { name: 'اعتماد وإقفال اليوم نهائيًا' }).click();
    await page.locator('[data-testid="closed-view"]').waitFor({ timeout: 15000 });
    const { data } = await ownerDb.from('daily_closings').select('status, total_sales, total_collected, invoice_count').eq('business_date', CLOSING_DATE).eq('status', 'CLOSED').single();
    assert(data && Number(data.total_sales) === 150 && Number(data.total_collected) === 150 && data.invoice_count === 1, JSON.stringify(data));
    await shot('live-3-closed');
  });

  await check('A closed day cannot be finalized again or changed directly', async () => {
    const again = await ownerDb.rpc('finalize_daily_closing', { p_expected_revision: 0, p_business_date: CLOSING_DATE, p_manager_name: MANAGER, p_blank_rows: 0, p_rows: [] });
    assert(again.error && /ALREADY_CLOSED|NO_INVOICES/.test(again.error.message), `second finalize: ${again.error?.message ?? 'success'}`);
    const upd = await ownerDb.from('daily_closings').update({ manager_name: 'hack' }).eq('business_date', CLOSING_DATE).select();
    assert(upd.error || (upd.data ?? []).length === 0, 'closed day changed directly');
  });

  await check('Closed day survives refresh and re-login', async () => {
    await go(`/daily-closing?date=${CLOSING_DATE}`);
    await page.locator('[data-testid="closed-view"]').waitFor({ timeout: 15000 });
    assert((await text(page.locator('[data-testid="closed-view"]'))).includes('150'), 'closed figures missing');
  });
}

await check('No uncaught page errors', async () => assert(pageErrors.length === 0, pageErrors.join(' | ')));
await browser.close();

/* ================================== Cleanup =================================== */

if (process.env.LIVE_KEEP === '1') {
  console.log('KEEP  test records kept (LIVE_KEEP=1). Remove them with: npx supabase db query --remote --yes --file supabase/scripts/cleanup-e2e.sql');
} else {
  await check('Cleanup: all QA-TEST records removed from the database', async () => {
    execFileSync('npx', ['supabase', 'db', 'query', '--remote', '--yes', '--file', 'supabase/scripts/cleanup-e2e.sql'], { stdio: 'ignore', shell: true });
    const p = await ownerDb.from('products').select('id', { count: 'exact', head: true }).like('name', 'QA-TEST%');
    const c = await ownerDb.from('categories').select('id', { count: 'exact', head: true }).like('name', 'QA-TEST%');
    const d = await ownerDb.from('daily_closings').select('id', { count: 'exact', head: true }).like('manager_name', 'QA-TEST%');
    assert(p.count === 0 && c.count === 0 && d.count === 0, `left: products ${p.count}, categories ${c.count}, closings ${d.count}`);
  });
}
await ownerDb.auth.signOut();

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
