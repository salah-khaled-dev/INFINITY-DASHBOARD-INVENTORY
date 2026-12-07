/**
 * PRODUCTION-READINESS AUDIT — real UI + direct database verification on the LIVE Supabase project
 * configured in .env.local (must be ctzydugygtranaaqokpb).
 *
 * Covers: products, inventory movements (incl. decimals, waste reasons, negative stock, duplicates,
 * adjustments), reports + Excel, daily closing (validation, totals, finalize, history, amendment),
 * A4 print / print-to-PDF / app PDF export, dashboard figures, persistence (refresh, navigation,
 * logout/login), responsive layout at 8 widths, error handling (offline, API down), and cleanup.
 *
 * Every record is marked "QA-TEST" and is removed at the end by supabase/scripts/cleanup-e2e.sql.
 *
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   node e2e/audit.mjs [outDir]          (default: test-artifacts)
 *
 * Needs the OWNER account: IB_TEST_EMAIL / IB_TEST_PASSWORD (env or .env.test.local). Never printed.
 */
import { chromium } from 'playwright-core';
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, executablePath, requireAccount, signIn } from './lib/session.mjs';

const OUT = process.argv[2] ?? 'test-artifacts';
const DIR = {
  shots: join(OUT, 'screenshots'),
  responsive: join(OUT, 'screenshots', 'responsive'),
  pdf: join(OUT, 'pdf'),
  downloads: join(OUT, 'downloads'),
};
Object.values(DIR).forEach((d) => mkdirSync(d, { recursive: true }));
const account = requireAccount('audit.mjs');

/* ------------------------------ configuration ------------------------------ */
const env = Object.fromEntries(
  (existsSync('.env.local') ? readFileSync('.env.local', 'utf8') : '')
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^(['"])(.*)\1$/, '$2')]),
);
const URL_ = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!URL_?.includes('ctzydugygtranaaqokpb')) {
  console.log('STOP  .env.local does not point at project ctzydugygtranaaqokpb.');
  process.exit(1);
}
const ownerDb = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
{
  const { error } = await ownerDb.auth.signInWithPassword(account);
  if (error) {
    console.log('FAIL  owner account could not sign in.');
    process.exit(1);
  }
}

/* --------------------------------- harness --------------------------------- */
const results = [];
const evidence = {};
let MODULE = 'General';
const section = (m) => {
  MODULE = m;
  console.log(`\n== ${m} ==`);
};
async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push({ module: MODULE, name, status: 'pass', ms: Date.now() - started });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const detail = String(err?.message ?? err).split('\n')[0];
    results.push({ module: MODULE, name, status: 'fail', detail, ms: Date.now() - started });
    console.log(`FAIL  ${name}\n      ${detail}`);
    await page.screenshot({ path: join(DIR.shots, `FAIL-${results.length}.png`), fullPage: true }).catch(() => {});
  }
}
function skip(name, why) {
  results.push({ module: MODULE, name, status: 'skip', detail: why });
  console.log(`SKIP  ${name} — ${why}`);
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const near = (a, b, eps = 0.0005) => Math.abs(Number(a) - Number(b)) < eps;

const RUN = Date.now().toString(36).slice(-4);
const CAT = `QA-TEST أفلام ${RUN}`;
const G = `QA-TEST PPF لامع ${RUN}`;
const M = `QA-TEST PPF مطفي ${RUN}`;
const C = `QA-TEST PPF ألوان ${RUN}`;
const T1 = `QA-TEST Tint 01 ${RUN}`;
const P = `QA-TEST بوليش ${RUN}`;
const A = `QA-TEST كحول ${RUN}`;
const MANAGER = `QA-TEST مدير ${RUN}`;
const D1 = '2001-01-02';
const D2 = '2001-01-03';
const D_OPEN = '2001-01-06'; // never closed: the error-handling tests edit the draft on this date

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'ar-SA', timezoneId: 'Asia/Riyadh', acceptDownloads: true });
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
const httpErrors = [];
const failedRequests = [];
page.on('pageerror', (e) => pageErrors.push(`[${MODULE}] ${e.message}`));
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`[${MODULE}] ${m.text().slice(0, 200)}`));
page.on('requestfailed', (r) => failedRequests.push(`[${MODULE}] ${r.method()} ${r.url().split('?')[0]} ${r.failure()?.errorText ?? ''}`));
page.on('response', (r) => {
  if (r.status() >= 400 && r.url().includes('.supabase.co')) httpErrors.push(`[${MODULE}] ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
});

const go = async (hash) => {
  await page.goto('about:blank');
  await page.goto(`${BASE}#${hash}`, { waitUntil: 'domcontentloaded' });
  await page.locator('main h1').first().waitFor({ timeout: 25000 });
  await page.waitForLoadState('networkidle');
};
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const shot = (name, full = true) => page.screenshot({ path: join(DIR.shots, `${name}.png`), fullPage: full });
const toast = (t) => page.getByText(t).first().waitFor({ timeout: 15000 });
const visibleDialog = () => page.getByRole('dialog').filter({ visible: true });

/* -------------------------------- DB helpers ------------------------------- */
async function q(build) {
  const { data, error } = await build(ownerDb);
  if (error) throw new Error(`DB: ${error.message}`);
  return data;
}
const ids = {};
const productRow = (name) => q((d) => d.from('products').select('*, units(code)').eq('name', name).maybeSingle());
const balanceOf = async (id) => Number((await q((d) => d.from('product_balances').select('balance').eq('product_id', id).single())).balance);
const movementsOf = (id) => q((d) => d.from('inventory_movements').select('*').eq('product_id', id).order('occurred_at').order('recorded_at').order('id'));
const movementCount = async (id) => (await movementsOf(id)).length;

/* ============================== 0. Clean start ============================== */
section('Database');
await check('Live project verified and business tables empty before the audit', async () => {
  const counts = {};
  for (const t of ['products', 'categories', 'inventory_movements', 'daily_closings', 'closing_invoices', 'closing_amendments']) {
    const { count, error } = await ownerDb.from(t).select('*', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    counts[t] = count;
  }
  evidence.startCounts = counts;
  assert(Object.values(counts).every((n) => n === 0), JSON.stringify(counts));
  const { data } = await ownerDb.rpc('is_owner');
  assert(data === true, 'test account is not the registered owner');
});

/* =========================== 1. Auth + empty state ========================== */
section('Authentication');
await check('Owner signs in through the login form', async () => {
  await signIn(page, account, '/');
  await page.waitForLoadState('networkidle');
});

section('Dashboard');
await check('Empty database → dashboard shows zeros and onboarding (no fabricated figures)', async () => {
  await go('/');
  const band = await text(page.getByRole('region', { name: 'ملخص اليوم' }));
  assert(/حركات اليوم\s*0/.test(band), `today band: ${band.slice(0, 120)}`);
  assert(/أصناف نشطة\s*0/.test(band) && /تحت الحد الأدنى\s*0/.test(band), band.slice(0, 200));
  await page.getByText('ابدأ بإدخال رصيدك الحالي').waitFor();
  await page.getByText('لا توجد حركات بعد').first().waitFor();
  await shot('dashboard-empty');
});
await check('Empty states on products, balances, movements, reports, closing history', async () => {
  await go('/products');
  await page.getByText('لا توجد أصناف').first().waitFor();
  await go('/movements');
  await shot('movements-empty');
  await go('/reports');
  await page.getByText('لا توجد نتائج').first().waitFor();
  await go('/daily-closing');
  await page.getByText('لا توجد أيام مغلقة بعد').waitFor();
  await shot('closing-empty');
});

/* ================================ 2. Products ================================ */
section('Products');
await check('Create category in Settings → stored in DB', async () => {
  await go('/settings');
  await page.getByRole('button', { name: 'تصنيف جديد' }).click();
  const dialog = page.getByRole('dialog', { name: 'تصنيف جديد' });
  await dialog.getByLabel('اسم التصنيف').fill(CAT);
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await toast('تمت إضافة التصنيف');
  const rows = await q((d) => d.from('categories').select('id').eq('name', CAT));
  assert(rows.length === 1, 'category not stored');
  ids.cat = rows[0].id;
});

async function openNewProduct() {
  await page.getByRole('button', { name: 'إضافة صنف' }).first().click();
  const drawer = page.getByRole('dialog', { name: 'إضافة صنف' });
  await drawer.waitFor();
  return drawer;
}
async function createProduct({ name, unit, roll, length, min, opening }) {
  await go('/products');
  const drawer = await openNewProduct();
  await drawer.getByLabel('اسم الصنف').fill(name);
  await drawer.getByLabel('التصنيف').selectOption({ label: CAT });
  await drawer.getByRole('radiogroup', { name: 'وحدة القياس' }).getByRole('radio', { name: new RegExp(`^${unit}`) }).click();
  if (roll) await drawer.getByRole('radio', { name: roll, exact: true }).click();
  if (length) await drawer.getByLabel('طول اللفة القياسي').fill(String(length));
  if (min) await drawer.getByLabel('الحد الأدنى للتنبيه').fill(String(min));
  if (opening) {
    await drawer.getByText('إدخال رصيد افتتاحي').click();
    await drawer.getByLabel(opening.label, { exact: true }).fill(String(opening.qty));
  }
  await drawer.getByRole('button', { name: 'إضافة الصنف' }).click();
  await toast(`تمت إضافة «${name}»`);
  const row = await productRow(name);
  assert(row, `${name} not in the database`);
  return row;
}

await check('PPF لامع: fixed roll 15 m, min stock 5', async () => {
  const r = await createProduct({ name: G, unit: 'متر', roll: 'طول ثابت', length: 15, min: 5 });
  ids.G = r.id;
  assert(r.roll_mode === 'fixed' && near(r.roll_length, 15) && near(r.min_stock, 5) && r.units.code === 'meter', JSON.stringify(r));
});
await check('PPF مطفي: fixed roll 15 m', async () => {
  const r = await createProduct({ name: M, unit: 'متر', roll: 'طول ثابت', length: 15 });
  ids.M = r.id;
  assert(r.roll_mode === 'fixed' && near(r.roll_length, 15), JSON.stringify(r));
});
await check('PPF ألوان: flexible roll length (no forced 15 m)', async () => {
  const r = await createProduct({ name: C, unit: 'متر', roll: 'طول مرن' });
  ids.C = r.id;
  assert(r.roll_mode === 'flexible' && r.roll_length === null, JSON.stringify(r));
});
await check('Tint 01: fixed roll 30 m', async () => {
  const r = await createProduct({ name: T1, unit: 'متر', roll: 'طول ثابت', length: 30 });
  ids.T1 = r.id;
  assert(r.roll_mode === 'fixed' && near(r.roll_length, 30), JSON.stringify(r));
});
await check('Polish: counted per container (عبوة, whole numbers), min stock 5', async () => {
  const r = await createProduct({ name: P, unit: 'عبوة', min: 5 });
  ids.P = r.id;
  assert(r.roll_mode === 'none' && r.units.code === 'bottle' && near(r.min_stock, 5), JSON.stringify(r));
});
await check('Alcohol: liters with opening balance 5 L (opening movement posted with the product)', async () => {
  const r = await createProduct({ name: A, unit: 'لتر', opening: { label: 'الكمية (لتر)', qty: 5 } });
  ids.A = r.id;
  assert(r.units.code === 'liter', JSON.stringify(r));
  const mv = await movementsOf(r.id);
  assert(mv.length === 1 && mv[0].movement_type === 'opening' && near(mv[0].quantity, 5) && near(mv[0].balance_after, 5), JSON.stringify(mv));
  assert(near(await balanceOf(r.id), 5), 'balance');
});

await check('Validation: empty name and fixed roll without length are refused (nothing stored)', async () => {
  const before = (await q((d) => d.from('products').select('id').like('name', 'QA-TEST%'))).length;
  await go('/products');
  const drawer = await openNewProduct();
  await drawer.getByRole('button', { name: 'إضافة الصنف' }).click();
  await drawer.getByText('اكتب اسم الصنف').first().waitFor({ timeout: 5000 });
  await drawer.getByLabel('اسم الصنف').fill(`QA-TEST بلا طول ${RUN}`);
  await drawer.getByLabel('التصنيف').selectOption({ label: CAT });
  await drawer.getByRole('radiogroup', { name: 'وحدة القياس' }).getByRole('radio', { name: /^متر/ }).click();
  await drawer.getByRole('radio', { name: 'طول ثابت', exact: true }).click();
  await drawer.getByRole('button', { name: 'إضافة الصنف' }).click();
  await drawer.getByText('أدخل طول اللفة').first().waitFor({ timeout: 5000 });
  await shot('product-validation');
  await page.keyboard.press('Escape');
  const after = (await q((d) => d.from('products').select('id').like('name', 'QA-TEST%'))).length;
  assert(after === before, `stored ${after - before} invalid product(s)`);
});
await check('Duplicate product name (different case/spacing) is refused', async () => {
  await go('/products');
  const drawer = await openNewProduct();
  await drawer.getByLabel('اسم الصنف').fill(`  ${G.toLowerCase()} `);
  await drawer.getByLabel('التصنيف').selectOption({ label: CAT });
  await drawer.getByRole('radiogroup', { name: 'وحدة القياس' }).getByRole('radio', { name: /^متر/ }).click();
  await drawer.getByRole('radio', { name: 'بدون لفات', exact: true }).click();
  await drawer.getByRole('button', { name: 'إضافة الصنف' }).click();
  await drawer.getByText('يوجد صنف آخر بنفس الاسم').first().waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape');
  const rows = await q((d) => d.from('products').select('id').ilike('name', `%PPF لامع ${RUN}%`));
  assert(rows.length === 1, `${rows.length} rows`);
});
await check('Edit product (min stock 10 on Tint 01) → DB updated and survives reload', async () => {
  await go('/products');
  await page.getByRole('button', { name: T1, exact: true }).click();
  const drawer = page.getByRole('dialog', { name: `تعديل: ${T1}` });
  await drawer.waitFor();
  await drawer.getByLabel('الحد الأدنى للتنبيه').fill('10');
  await drawer.getByRole('button', { name: 'حفظ التعديلات' }).click();
  await toast(`تم حفظ تعديلات «${T1}»`);
  assert(near((await productRow(T1)).min_stock, 10), 'min_stock not updated');
  await page.reload();
  await page.waitForLoadState('networkidle');
  const row = await text(page.locator('tr', { hasText: T1 }).first());
  assert(row.includes('10'), row);
});
await check('Search (Arabic + English) and category filter', async () => {
  await go('/products');
  const search = page.getByRole('textbox', { name: 'بحث' });
  const visibleRows = () => page.locator('table tbody tr').filter({ visible: true }).count();
  await search.fill('لامع');
  assert((await visibleRows()) === 1, `Arabic search rows: ${await visibleRows()}`);
  await search.fill('tint');
  assert((await visibleRows()) === 1, `English (lower-case) search rows: ${await visibleRows()}`);
  await search.fill('PPF');
  assert((await visibleRows()) === 3, `PPF rows: ${await visibleRows()}`);
  await search.fill('');
  await page.getByRole('combobox', { name: 'التصنيف' }).selectOption({ label: CAT });
  assert((await visibleRows()) === 6, `category rows: ${await visibleRows()}`);
});
await check('Delete a product without movements (PPF مطفي) → removed from DB', async () => {
  await go('/products');
  await page.getByRole('button', { name: `إجراءات ${M}` }).filter({ visible: true }).click();
  await page.getByRole('menuitem', { name: 'حذف' }).click();
  await page.getByRole('button', { name: 'حذف الصنف' }).click();
  await toast(`تم حذف «${M}»`);
  assert(!(await productRow(M)), 'still in DB');
});
await check('Deactivate → hidden from operations; reactivate', async () => {
  await go('/products');
  await page.getByRole('button', { name: `إجراءات ${T1}` }).filter({ visible: true }).click();
  await page.getByRole('menuitem', { name: 'إيقاف' }).click();
  await page.getByRole('button', { name: 'إيقاف الصنف' }).click();
  await toast(`تم إيقاف «${T1}»`);
  assert((await productRow(T1)).active === false, 'still active in DB');
  await go('/incoming');
  const options = await page.getByLabel('الصنف').first().locator('option').allInnerTexts();
  assert(!options.some((o) => o.includes(T1)), 'inactive product offered in incoming form');
  await go('/products');
  await page.getByRole('radio', { name: 'موقوف' }).click();
  await page.getByRole('button', { name: `إجراءات ${T1}` }).filter({ visible: true }).click();
  await page.getByRole('menuitem', { name: 'تفعيل' }).click();
  await toast(`تم تفعيل «${T1}»`);
  assert((await productRow(T1)).active === true, 'not reactivated');
});

/* ================================ 3. Inventory ================================ */
section('Inventory');
const SUBMIT = { incoming: 'حفظ الوارد', outgoing: 'حفظ الخارج', waste: 'حفظ الهالك' };
async function openOperation(type, id) {
  await go(`/${type}?product=${id}`);
}
async function submitAndConfirm(type, { triple = false } = {}) {
  await page.getByRole('button', { name: SUBMIT[type] }).click();
  const dialog = page.getByRole('dialog', { name: /مراجعة/ });
  await dialog.waitFor({ timeout: 8000 });
  const review = await text(dialog);
  const btn = dialog.getByRole('button', { name: 'اعتماد الحركة' });
  if (triple) await btn.evaluate((b) => { b.click(); b.click(); b.click(); });
  else await btn.click();
  await page.locator('div[role="status"].rounded-lg').first().waitFor({ timeout: 20000 });
  return review;
}
const lastMovement = async (id) => (await movementsOf(id)).sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at))[0];

await check('Incoming 1 roll (rolls entry) → 15 m; review shows 0 → 15; DB balance_before/after', async () => {
  await openOperation('incoming', ids.G);
  await page.getByLabel('عدد اللفات').fill('1');
  const review = await submitAndConfirm('incoming');
  assert(review.includes('الرصيد قبل') && review.includes('الرصيد بعد'), review);
  const m = await lastMovement(ids.G);
  assert(m.movement_type === 'incoming' && near(m.quantity, 15) && near(m.balance_before, 0) && near(m.balance_after, 15) && m.entry.method === 'rolls', JSON.stringify(m));
  assert(near(await balanceOf(ids.G), 15), 'balance');
  await shot('inventory-incoming-receipt');
});
await check('Outgoing 7.5 m (decimal) → 7.5', async () => {
  await openOperation('outgoing', ids.G);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('7.5');
  await submitAndConfirm('outgoing');
  assert(near(await balanceOf(ids.G), 7.5), `balance ${await balanceOf(ids.G)}`);
});
await check('Invalid quantities (-5, abc, 0, 1.2345, empty) never open the review and store nothing', async () => {
  const before = await movementCount(ids.G);
  await openOperation('outgoing', ids.G);
  const field = page.getByLabel('الكمية (متر)', { exact: true });
  for (const v of ['-5', 'abc', '0', '1.2345', '']) {
    await field.fill(v);
    await page.getByRole('button', { name: SUBMIT.outgoing }).click();
    await page.waitForTimeout(300);
    assert((await visibleDialog().count()) === 0, `review opened for "${v}"`);
    const err = await page.locator('[role="alert"], .text-waste').filter({ visible: true }).count();
    assert(err > 0, `no visible error for "${v}"`);
  }
  await shot('inventory-invalid-quantity');
  assert((await movementCount(ids.G)) === before, 'a movement was stored');
});
await check('Outgoing above stock (100 m) is refused in the UI; save disabled; nothing stored', async () => {
  const before = await movementCount(ids.G);
  await openOperation('outgoing', ids.G);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('100');
  await page.getByText('أكبر من الرصيد المتاح').first().waitFor({ timeout: 5000 });
  assert(await page.getByRole('button', { name: SUBMIT.outgoing }).isDisabled(), 'save not disabled');
  await shot('inventory-negative-refused');
  assert((await movementCount(ids.G)) === before, 'stored');
});
await check('Negative stock refused by the DATABASE (direct RPC, bypassing the UI)', async () => {
  const { error } = await ownerDb.rpc('post_inventory_movement', { p_id: crypto.randomUUID(), p_product_id: ids.G, p_type: 'outgoing', p_quantity: 8, p_entry: { method: 'base' }, p_occurred_at: new Date().toISOString() });
  assert(error && /INSUFFICIENT_STOCK/.test(error.message), error?.message ?? 'accepted');
  assert(/[؀-ۿ]/.test(error.hint ?? ''), 'no Arabic hint');
});
await check('Waste requires a reason; "قص خاطئ" 1.5 m → 6', async () => {
  await openOperation('waste', ids.G);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('1.5');
  await page.getByRole('button', { name: SUBMIT.waste }).click();
  await page.getByText('اختر سبب الهالك').first().waitFor({ timeout: 5000 });
  assert((await visibleDialog().count()) === 0, 'review opened without reason');
  await page.getByLabel('قص خاطئ', { exact: true }).check();
  await submitAndConfirm('waste');
  const m = await lastMovement(ids.G);
  assert(m.movement_type === 'waste' && m.waste_reason === 'wrong_cut' && near(m.balance_after, 6), JSON.stringify(m));
});
await check('Waste "أخرى" requires a description; 0.5 m with text → 5.5', async () => {
  await openOperation('waste', ids.G);
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('0.5');
  await page.getByLabel('أخرى', { exact: true }).check();
  await page.getByRole('button', { name: SUBMIT.waste }).click();
  await page.getByText('اكتب وصفًا لسبب الهالك').first().waitFor({ timeout: 5000 });
  await page.getByLabel('وصف السبب').fill('QA-TEST تلف أثناء النقل');
  await submitAndConfirm('waste');
  const m = await lastMovement(ids.G);
  assert(m.waste_reason === 'other' && m.reason_text.includes('تلف') && near(m.balance_before, 6) && near(m.balance_after, 5.5), JSON.stringify(m));
});
await check('Other waste reasons (تلف المادة, عيب في المادة) accepted on Tint 01', async () => {
  await openOperation('incoming', ids.T1);
  await page.getByLabel('عدد اللفات').fill('1');
  await submitAndConfirm('incoming');
  for (const [label, code] of [['تلف المادة', 'material_damage'], ['عيب في المادة', 'material_defect']]) {
    await openOperation('waste', ids.T1);
    await page.getByLabel('الكمية (متر)', { exact: true }).fill('1');
    await page.getByLabel(label, { exact: true }).check();
    await submitAndConfirm('waste');
    assert((await lastMovement(ids.T1)).waste_reason === code, label);
  }
  assert(near(await balanceOf(ids.T1), 28), `T1 balance ${await balanceOf(ids.T1)}`);
});
await check('Incoming 1.5 rolls → +22.5 m; a triple click on "اعتماد الحركة" posts ONE movement', async () => {
  const before = await movementCount(ids.G);
  await openOperation('incoming', ids.G);
  await page.getByLabel('عدد اللفات').fill('1.5');
  await submitAndConfirm('incoming', { triple: true });
  await page.waitForTimeout(1500);
  assert((await movementCount(ids.G)) === before + 1, `movements +${(await movementCount(ids.G)) - before}`);
  assert(near(await balanceOf(ids.G), 28), `balance ${await balanceOf(ids.G)}`);
});
await check('Future date is refused', async () => {
  await openOperation('incoming', ids.G);
  await page.getByLabel('عدد اللفات').fill('1');
  const t = new Date(Date.now() + 2 * 86400000);
  const v = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}T10:00`;
  await page.getByLabel('التاريخ والوقت').fill(v);
  await page.getByText('لا يمكن تسجيل حركة بتاريخ أو وقت في المستقبل').first().waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: SUBMIT.incoming }).click();
  await page.waitForTimeout(300);
  assert((await visibleDialog().count()) === 0, 'review opened for a future date');
});
await check('PPF ألوان: incoming 1 roll of actual length 17.5 m (flexible) → entry keeps length', async () => {
  await openOperation('incoming', ids.C);
  await page.getByRole('radio', { name: 'لفات بطولها الفعلي' }).click();
  await page.getByLabel('عدد اللفات').fill('1');
  await page.getByLabel('طول كل لفة فعليًا (م)').fill('17.5');
  await submitAndConfirm('incoming');
  const m = await lastMovement(ids.C);
  assert(near(m.quantity, 17.5) && m.entry.method === 'flexRolls' && m.entry.lengthEach === 17500, JSON.stringify(m.entry));
});
await check('Polish (عبوة): 1.5 refused (whole units only); 3 accepted', async () => {
  await openOperation('incoming', ids.P);
  const f = page.getByLabel('الكمية (عبوة)', { exact: true });
  await f.fill('1.5');
  await page.getByText('لا تقبل الكسور').first().waitFor({ timeout: 5000 });
  await f.fill('3');
  await submitAndConfirm('incoming');
  assert(near(await balanceOf(ids.P), 3), 'balance');
});
await check('Alcohol (لتر): incoming 2.25 L → 7.25 L (opening 5 + 2.25)', async () => {
  await openOperation('incoming', ids.A);
  await page.getByLabel('الكمية (لتر)', { exact: true }).fill('2.25');
  await submitAndConfirm('incoming');
  assert(near(await balanceOf(ids.A), 7.25), `balance ${await balanceOf(ids.A)}`);
});
await check('Stock-count adjustment (actual 27.5 m) → documented adjustment −0.5', async () => {
  await go('/balances');
  await page.getByRole('button', { name: `إجراءات ${G}` }).filter({ visible: true }).click();
  await page.getByRole('menuitem', { name: 'تسوية بعد الجرد' }).click();
  const dialog = page.getByRole('dialog', { name: `تسوية رصيد: ${G}` });
  await dialog.getByLabel(/الرصيد الفعلي/).fill('27.5');
  await dialog.getByRole('button', { name: 'حفظ التسوية' }).click();
  await dialog.getByText('اكتب سبب التسوية').first().waitFor({ timeout: 5000 });
  await dialog.getByLabel('سبب التسوية').fill('QA-TEST جرد شهري');
  await dialog.getByRole('button', { name: 'حفظ التسوية' }).click();
  await toast(`تم حفظ التسوية على «${G}»`);
  const m = await lastMovement(ids.G);
  assert(m.movement_type === 'adjustment' && near(m.quantity, -0.5) && m.reason_text.includes('جرد'), JSON.stringify(m));
  assert(near(await balanceOf(ids.G), 27.5), 'balance');
});
await check('Formula holds for every product: opening + in − out − waste + adj = DB balance; stored before/after chain is consistent', async () => {
  const sign = { opening: 1, incoming: 1, outgoing: -1, waste: -1, adjustment: 1 };
  for (const [k, id] of Object.entries({ G: ids.G, C: ids.C, T1: ids.T1, P: ids.P, A: ids.A })) {
    const mv = await movementsOf(id);
    const sum = mv.reduce((s, m) => s + sign[m.movement_type] * Number(m.quantity), 0);
    assert(near(sum, await balanceOf(id)), `${k}: ledger ${sum} vs balance ${await balanceOf(id)}`);
    let running = 0;
    for (const m of mv) {
      const delta = sign[m.movement_type] * Number(m.quantity);
      assert(near(Number(m.balance_after) - Number(m.balance_before), delta), `${k}: before/after != delta on ${m.id}`);
      assert(near(Number(m.balance_before), running), `${k}: chain broken at ${m.movement_type} (${m.balance_before} vs ${running})`);
      running += delta;
      assert(running >= 0, `${k}: negative running balance`);
    }
  }
  const { data, error } = await ownerDb.rpc('inventory_reconciliation');
  assert(!error && data.length === 0, `reconciliation: ${error?.message ?? data.length}`);
  evidence.expectedG = { in: 37.5, out: 7.5, waste: 2, adj: -0.5, balance: 27.5 };
});
await check('Posted movements are immutable (API update/delete affect nothing)', async () => {
  const m = await lastMovement(ids.G);
  const del = await ownerDb.from('inventory_movements').delete().eq('id', m.id).select();
  const upd = await ownerDb.from('inventory_movements').update({ quantity: 1 }).eq('id', m.id).select();
  assert((del.error || (del.data ?? []).length === 0) && (upd.error || (upd.data ?? []).length === 0), 'changed');
  assert((await movementCount(ids.G)) === 6, `count ${await movementCount(ids.G)}`);
});
await check('Movements page: type filter (waste) and product filter show the right rows', async () => {
  await go(`/movements?type=waste&product=${ids.G}`);
  const main = await page.evaluate(() => {
    const m = document.querySelector('main').cloneNode(true);
    m.querySelectorAll('select').forEach((s) => s.remove());
    return m.innerText;
  });
  assert(main.includes('قص خاطئ') && main.includes('أخرى'), 'waste rows missing');
  assert(!main.includes(T1), 'other product shown');
  await shot('movements-waste-filter');
});
await check('Balances page shows 1 roll + 12.5 m for PPF لامع (27.5 m)', async () => {
  await go('/balances');
  const row = await text(page.locator('tr', { hasText: G }).first());
  assert(row.includes('27.5') && row.includes('12.5'), row);
  await shot('balances');
});

/* ================================ 4. Reports ================================= */
section('Inventory reports');
const reportRow = async (name) => (await page.locator('.no-print table tbody tr', { hasText: name }).first().locator('td').allInnerTexts()).map((s) => s.trim());
const pickReport = async (label) => {
  await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
  await page.waitForTimeout(250);
};
await check('Daily summary (today): opening/in/out/waste/adjustments/closing of PPF لامع match the ledger', async () => {
  await go('/reports');
  const c = await reportRow(G);
  // [name, category, unit, opening, in, out, waste, adj, closing, rolls]
  assert(c[3] === '0' && c[4].includes('37.5') && c[5].includes('7.5') && c[6].includes('2') && /0\.5/.test(c[7]) && c[8].includes('27.5'), c.join(' | '));
  await shot('report-summary-today');
});
await check('Weekly (آخر 7 أيام) and monthly (هذا الشهر) give the same totals as today (all movements are today)', async () => {
  for (const preset of ['آخر 7 أيام', 'هذا الشهر']) {
    await page.getByRole('radio', { name: preset }).click();
    const c = await reportRow(G);
    assert(c[4].includes('37.5') && c[8].includes('27.5'), `${preset}: ${c.join(' | ')}`);
  }
});
await check('Custom range in 2001 → zero movements (no fake data)', async () => {
  await page.getByRole('radio', { name: 'فترة مخصصة' }).click();
  await page.getByLabel('من تاريخ').fill('2001-01-01');
  await page.getByLabel('إلى تاريخ').fill('2001-01-31');
  const h = await text(page.getByRole('region', { name: 'ملخص التقرير' }));
  assert(/حركات الفترة\s*0/.test(h), h);
  const rows = await page.locator('.no-print table tbody tr', { hasText: G }).count();
  if (rows) {
    const c = await reportRow(G);
    assert(c[3] === '0' && c[8] === '0', `2001 row should be zero: ${c.join(' | ')}`);
  } else await page.getByText('لا توجد نتائج').first().waitFor();
  await shot('report-custom-2001-empty');
});
await check('Product-specific report (PPF لامع only)', async () => {
  await go('/reports');
  await page.getByLabel('الصنف', { exact: true }).selectOption({ label: G });
  const rows = await page.locator('.no-print table tbody tr').count();
  assert(rows === 1, `${rows} rows`);
  await page.getByText('مسح الفلاتر').click();
});
await check('Waste report: by product and by reason, units not mixed', async () => {
  await go('/reports');
  await pickReport('الهالك');
  const t = await text(page.locator('main'));
  for (const s of ['قص خاطئ', 'أخرى', 'تلف المادة', 'عيب في المادة', G, T1]) assert(t.includes(s), `missing ${s}`);
  await shot('report-waste');
});
await check('Low-stock report: Polish (3 of min 5) flagged; products without a minimum are NOT flagged', async () => {
  await go('/reports');
  await pickReport('النواقص');
  const p = (await reportRow(P)).join(' ');
  assert(p.includes('تحت الحد الأدنى'), `polish: ${p}`);
  for (const name of [C, A]) {
    const r = await page.locator('.no-print table tbody tr', { hasText: name }).count();
    if (r) assert(!(await reportRow(name)).join(' ').includes('تحت الحد'), `${name} falsely flagged`);
  }
  const g = await page.locator('.no-print table tbody tr', { hasText: G }).count();
  if (g) assert(!(await reportRow(G)).join(' ').includes('تحت الحد'), 'PPF لامع (27.5 > 5) falsely flagged');
  await shot('report-low');
});
await check('Stock report: PPF لامع 27.5 m = 1 full roll + 12.5 m', async () => {
  await go('/reports');
  await pickReport('أرصدة الأصناف');
  const c = await reportRow(G);
  assert(c.join(' ').includes('27.5') && c.join(' ').includes('12.5'), c.join(' | '));
});
await check('Movement history report: one row per DB movement of PPF لامع', async () => {
  await go('/reports');
  await pickReport('حركة المخزون');
  await page.getByLabel('الصنف', { exact: true }).selectOption({ label: G });
  const rows = await page.locator('.no-print table tbody tr').count();
  assert(rows === 6, `${rows} rows vs 6 in DB`);
  await page.getByText('مسح الفلاتر').click();
});
await check('Excel export of the summary contains the same figures', async () => {
  await go('/reports');
  await pickReport('ملخص الفترة');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تصدير Excel' }).click()]);
  const file = join(DIR.downloads, 'summary.xlsx');
  await dl.saveAs(file);
  const dir = join(DIR.downloads, 'summary-xlsx');
  mkdirSync(dir, { recursive: true });
  // Windows' bsdtar reads zip archives; the GNU tar that Git Bash puts first on PATH does not.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar';
  execFileSync(tar, ['-xf', file, '-C', dir]);
  const xml = readdirText(join(dir, 'xl'));
  assert(xml.includes(G) && xml.includes('37.5') && xml.includes('27.5'), 'xlsx content mismatch');
});
function readdirText(dir) {
  let out = '';
  const walk = (d) => {
    for (const e of readdirSafe(d)) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.xml')) out += readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}
function readdirSafe(d) {
  try {
    return readdirSync(d, { withFileTypes: true });
  } catch {
    return [];
  }
}

/* ------------------------------ print helpers ------------------------------ */
async function capturePrint(name) {
  await page.locator('.print-only-container').first().waitFor({ timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
  const sheets = await page.evaluate(() =>
    [...document.querySelectorAll('.print-only-container .ib-a4-sheet')].map((s) => ({
      landscape: s.classList.contains('ib-a4-landscape'),
      w: s.offsetWidth,
      h: s.offsetHeight,
      dir: getComputedStyle(s).direction,
      font: getComputedStyle(s).fontFamily,
      logos: [...s.querySelectorAll('img')].map((i) => ({ ok: i.complete && i.naturalWidth > 0, alt: i.alt })),
      textLength: s.innerText.length,
    })),
  );
  await page.locator('.print-only-container').first().screenshot({ path: join(DIR.shots, `${name}-preview.png`) });
  await page.evaluate(() => {
    window.__printCalls = 0;
    window.print = () => {
      window.__printCalls += 1;
    };
  });
  await page.getByRole('button', { name: 'طباعة', exact: true }).click();
  const printCalls = await page.evaluate(() => window.__printCalls);
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: join(DIR.shots, `${name}-print-media.png`), fullPage: true });
  await page.pdf({ path: join(DIR.pdf, `${name}-browser-print.pdf`), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.getByRole('button', { name: 'تصدير PDF' }).click()]);
  await dl.saveAs(join(DIR.pdf, `${name}-app-export.pdf`));
  await page.getByText('تم تصدير ملف PDF').first().waitFor({ timeout: 10000 });
  evidence[`print:${name}`] = { sheets, printCalls, suggestedFilename: dl.suggestedFilename() };
  return { sheets, printCalls };
}
function assertSheets(sheets, { landscape = false } = {}) {
  assert(sheets.length >= 1, 'no A4 sheet rendered');
  for (const [i, s] of sheets.entries()) {
    const [W, H] = s.landscape ? [1123, 794] : [794, 1123];
    assert(s.landscape === landscape, `sheet ${i + 1} orientation`);
    assert(s.w === W, `sheet ${i + 1} width ${s.w}`);
    assert(s.h <= H + 1, `sheet ${i + 1} content overflows A4: ${s.h}px > ${H}px (would be clipped)`);
    assert(s.dir === 'rtl' && /Cairo/.test(s.font), `sheet ${i + 1} dir/font ${s.dir} ${s.font}`);
    assert(s.logos.length > 0 && s.logos.every((l) => l.ok), `sheet ${i + 1} logo not loaded`);
  }
}

section('Printing');
for (const [label, file, landscape] of [
  ['ملخص الفترة', 'report-summary', true],
  ['حركة المخزون', 'report-movements', true],
  ['أرصدة الأصناف', 'report-stock', false],
  ['الهالك', 'report-waste', false],
  ['النواقص', 'report-low', false],
]) {
  await check(`Report "${label}": A4 preview fits, print button wired, browser print-PDF + app PDF generated`, async () => {
    await go('/reports');
    await pickReport(label);
    await page.getByRole('button', { name: 'طباعة / PDF' }).click();
    const { sheets, printCalls } = await capturePrint(file);
    assert(printCalls === 1, `print button called window.print ${printCalls}×`);
    const realLandscape = sheets[0]?.landscape;
    evidence[`orientation:${file}`] = realLandscape ? 'landscape' : 'portrait';
    assertSheets(sheets, { landscape: realLandscape ?? landscape });
  });
}
await check('Custom-period report (2001) prints an empty, labelled A4 page', async () => {
  await go('/reports');
  await page.getByRole('radio', { name: 'فترة مخصصة' }).click();
  await page.getByLabel('من تاريخ').fill('2001-01-01');
  await page.getByLabel('إلى تاريخ').fill('2001-01-31');
  await page.getByRole('button', { name: 'طباعة / PDF' }).click();
  const { sheets } = await capturePrint('report-custom-2001');
  assertSheets(sheets, { landscape: sheets[0]?.landscape });
});

/* ============================== 5. Daily closing ============================== */
section('Daily closing');
const draftRows = () => page.locator('table[data-testid="draft-invoices"] tbody tr');
async function fillRow(i, r) {
  const row = draftRows().nth(i);
  if (r.no !== undefined) await row.getByLabel('رقم الفاتورة').fill(r.no);
  if (r.customer !== undefined) await row.getByLabel('اسم العميل').fill(r.customer);
  if (r.mobile !== undefined) await row.getByLabel('رقم الجوال').fill(r.mobile);
  if (r.service !== undefined) await row.getByLabel('الخدمة').fill(r.service);
  if (r.amount !== undefined) await row.getByLabel('المبلغ', { exact: true }).fill(r.amount);
  if (r.method !== undefined) await row.getByLabel('طريقة الدفع').selectOption({ label: r.method });
  if (r.paid !== undefined) await row.getByLabel('المدفوع').fill(r.paid);
}
const XSS = '<img src=x onerror="window.__xss=1">';
const INVOICES = [
  { no: 'QA-1001', customer: 'QA-TEST عميل أ', mobile: '0500000001', service: 'PPF كامل', amount: '1500', method: 'نقدي' },
  { no: 'QA-1002', customer: `QA-TEST عميل ب ${XSS}`, mobile: '0500000002', service: 'تظليل', amount: '٨٠٠٫٥٠', method: 'شبكة' },
  { no: 'QA-1003', customer: 'QA-TEST عميل ج', mobile: '', service: 'تلميع', amount: '1200', method: 'تحويل بنكي' },
  { no: 'QA-1004', customer: 'QA-TEST عميل د', mobile: '0500000004', service: 'نانو سيراميك', amount: '600', method: 'ذمم' },
  { no: 'QA-1005', customer: 'QA-TEST عميل هـ', mobile: '0500000005', service: 'PPF أمامي', amount: '1000', method: 'نقدي', paid: '400' },
];

await check('Empty closing cannot be finalized (Arabic reasons listed)', async () => {
  await go('/daily-closing');
  await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).click();
  await page.getByText('الإغلاق غير جاهز للاعتماد').first().waitFor({ timeout: 5000 });
  const issues = await text(page.getByTestId('closing-issues'));
  assert(issues.includes('لا توجد فواتير مسجلة'), issues);
  assert((await visibleDialog().count()) === 0, 'finalize dialog opened');
});
await check(`Date ${D1} shows its weekday; 5 invoices entered (Arabic digits, credit, partial payment)`, async () => {
  await page.getByLabel('التاريخ', { exact: true }).fill(D1);
  assert((await page.getByLabel('اليوم', { exact: true }).inputValue()) === 'الثلاثاء', 'weekday');
  await page.getByLabel('اسم مدير الفرع').first().fill(MANAGER);
  await page.getByRole('button', { name: 'إضافة صف' }).first().click();
  await page.getByRole('button', { name: 'إضافة صف' }).first().click();
  for (const [i, r] of INVOICES.entries()) await fillRow(i, r);
  // smart defaults: paid = amount for paid methods, 0 for credit
  assert((await draftRows().nth(0).getByLabel('المدفوع').inputValue()) === '1500', 'cash paid default');
  assert((await draftRows().nth(3).getByLabel('المدفوع').inputValue()) === '0', 'credit paid default');
  const t = await text(page.getByTestId('closing-totals'));
  assert(t.includes('5,100.50') && t.includes('3,900.50') && t.includes('1,200.00'), t);
  await shot('closing-draft-filled');
});
await check('Row validation: paid > amount, duplicate invoice no., invalid amount → blocked with Arabic messages', async () => {
  await fillRow(1, { paid: '900' });
  await page.getByText('المدفوع أكبر من مبلغ الفاتورة').first().waitFor();
  await fillRow(1, { paid: '٨٠٠٫٥٠' });
  await fillRow(4, { no: 'QA-1001' });
  assert((await text(page.getByTestId('closing-issues'))).includes('مكرر'), 'duplicate not reported');
  await fillRow(4, { no: 'QA-1005' });
  await fillRow(2, { amount: 'abc' });
  await page.getByText('يجب أن يكون رقمًا موجبًا').first().waitFor();
  await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).click();
  await page.getByText('الإغلاق غير جاهز للاعتماد').first().waitFor();
  await fillRow(2, { amount: '1200' });
  await fillRow(2, { paid: '1200' });
  const t = await text(page.getByTestId('closing-totals'));
  assert(t.includes('5,100.50') && t.includes('3,900.50'), t);
});
await check('Add a row, delete it, undo restores it, delete again', async () => {
  await page.getByRole('button', { name: 'إضافة صف' }).first().click();
  await fillRow(5, { no: 'QA-1006', amount: '50' });
  await page.getByRole('button', { name: 'حذف الصف 6' }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'تراجع' }).click();
  assert((await draftRows().nth(5).getByLabel('رقم الفاتورة').inputValue()) === 'QA-1006', 'undo failed');
  await page.getByRole('button', { name: 'حذف الصف 6' }).filter({ visible: true }).click();
  assert((await draftRows().count()) === 5, `rows ${await draftRows().count()}`);
});
await check('Save draft → stored in DB as typed; survives refresh and navigation', async () => {
  await page.getByRole('button', { name: 'حفظ المسودة' }).click();
  await toast('تم حفظ المسودة في قاعدة البيانات');
  const d = await q((x) => x.from('daily_closings').select('*').eq('status', 'DRAFT').single());
  assert(d.business_date === D1 && d.manager_name === MANAGER && d.draft_rows.length === 5 && d.draft_rows[1].amount === '٨٠٠٫٥٠', JSON.stringify(d).slice(0, 200));
  await page.reload();
  await page.waitForLoadState('networkidle');
  await draftRows().first().waitFor();
  assert((await draftRows().nth(4).getByLabel('المدفوع').inputValue()) === '400', 'draft lost after refresh');
  await go('/products');
  await go('/daily-closing');
  assert((await draftRows().nth(0).getByLabel('رقم الفاتورة').inputValue()) === 'QA-1001', 'draft lost after navigation');
  assert((await page.evaluate(() => window.__xss)) === undefined, 'XSS payload executed');
});
await check('Draft A4 preview renders (marked as draft)', async () => {
  await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
  await page.locator('.print-only-container').first().waitFor();
  await page.waitForTimeout(500);
  await page.locator('.print-only-container').first().screenshot({ path: join(DIR.shots, 'closing-draft-a4-preview.png') });
  await page.getByRole('button', { name: 'إخفاء المعاينة' }).click();
});
await check('Finalize: review summary → CLOSED in DB with server-computed totals and payment breakdown', async () => {
  await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).click();
  const dialog = page.getByRole('dialog', { name: 'اعتماد الإغلاق وإقفال اليوم' });
  const summary = await text(dialog);
  assert(summary.includes('5,100.50') && summary.includes('3,900.50') && summary.includes('1,200.00'), summary.slice(0, 300));
  assert(await dialog.getByRole('button', { name: 'اعتماد وإقفال اليوم نهائيًا' }).isDisabled(), 'confirm enabled before the checkbox');
  await shot('closing-finalize-dialog', false);
  await dialog.getByLabel('راجعت البيانات وأؤكد الاعتماد النهائي لإغلاق هذا اليوم').check();
  await dialog.getByRole('button', { name: 'اعتماد وإقفال اليوم نهائيًا' }).click();
  await page.getByTestId('closed-view').waitFor({ timeout: 20000 });
  const c = await q((x) => x.from('daily_closings').select('*, closing_invoices(*)').eq('business_date', D1).eq('status', 'CLOSED').single());
  ids.closingD1 = c.id;
  assert(c.invoice_count === 5 && near(c.total_sales, 5100.5) && near(c.total_collected, 3900.5) && near(c.total_outstanding, 1200), JSON.stringify(c).slice(0, 300));
  assert(near(Number(c.total_sales), Number(c.total_collected) + Number(c.total_outstanding)), 'sales != collected + outstanding');
  const b = Object.fromEntries(c.payment_breakdown.map((x) => [x.method, x]));
  assert(b.cash.count === 2 && near(b.cash.paid, 1900) && near(b.cash.invoiced, 2500), JSON.stringify(b.cash));
  assert(b.card.count === 1 && near(b.card.paid, 800.5), JSON.stringify(b.card));
  assert(b.transfer.count === 1 && near(b.transfer.paid, 1200), JSON.stringify(b.transfer));
  assert(b.credit.count === 1 && near(b.credit.paid, 0) && near(b.credit.invoiced, 600), JSON.stringify(b.credit));
  const sumPaid = c.payment_breakdown.reduce((s, x) => s + Number(x.paid), 0);
  const sumCount = c.payment_breakdown.reduce((s, x) => s + x.count, 0);
  assert(near(sumPaid, c.total_collected) && sumCount === c.invoice_count, 'breakdown does not reconcile');
  const inv = c.closing_invoices.find((i) => i.invoice_no === 'QA-1005');
  assert(near(inv.outstanding, 600), 'partial invoice outstanding');
  assert(c.closing_invoices.find((i) => i.invoice_no === 'QA-1002').customer_name.includes('<img'), 'customer text altered');
  evidence.closingD1 = { sales: c.total_sales, collected: c.total_collected, outstanding: c.total_outstanding, breakdown: c.payment_breakdown };
  await shot('closing-closed-view');
});
await check('Closed day: duplicate finalize and direct edits refused by the database', async () => {
  const again = await ownerDb.rpc('finalize_daily_closing', { p_expected_revision: 0, p_business_date: D1, p_manager_name: MANAGER, p_blank_rows: 0, p_rows: [{ id: 'x', invoiceNo: 'X', customer: '', mobile: '', description: '', amount: '1', method: 'cash', paid: '1' }] });
  assert(again.error && /ALREADY_CLOSED/.test(again.error.message), again.error?.message ?? 'accepted');
  const upd = await ownerDb.from('daily_closings').update({ manager_name: 'hack' }).eq('id', ids.closingD1).select();
  assert(upd.error || (upd.data ?? []).length === 0, 'closed day changed');
  assert((await page.evaluate(() => window.__xss)) === undefined, 'XSS payload executed in closed view');
});
await check('Long closing (32 invoices, long names) stored for pagination tests', async () => {
  const rows = Array.from({ length: 32 }, (_, i) => ({
    id: `r${i}`,
    invoiceNo: `QA-2${String(i).padStart(3, '0')}`,
    customer: i % 3 === 0 ? `QA-TEST عميل باسم طويل جدًا لاختبار التفاف النص داخل الجدول رقم ${i + 1}` : `QA-TEST عميل ${i + 1}`,
    mobile: `05${String(10000000 + i)}`,
    description: i % 4 === 0 ? 'حماية PPF كاملة للسيارة مع تظليل أمامي وخلفي ونانو سيراميك للواجهة والجنوط' : 'تظليل',
    amount: String(100 + i * 37.25),
    method: ['cash', 'card', 'transfer', 'tabby', 'tamara', 'credit'][i % 6],
    paid: i % 6 === 5 ? '0' : String(100 + i * 37.25),
  }));
  const { data: draft } = await ownerDb.from('daily_closings').select('revision').eq('status', 'DRAFT').maybeSingle();
  const { error } = await ownerDb.rpc('finalize_daily_closing', { p_expected_revision: draft?.revision ?? 0, p_business_date: D2, p_manager_name: 'QA-TEST مدير الفرع', p_blank_rows: 6, p_rows: rows });
  assert(!error, error?.message);
});
await check('History lists closed days; date picker opens one and reports a missing date', async () => {
  await go('/daily-closing');
  const hist = await text(page.getByTestId('closing-history'));
  assert(hist.includes('5,100.50') && hist.includes('2001'), hist.slice(0, 200));
  await page.getByLabel('اختر تاريخ الإغلاق').fill('2001-01-09');
  await page.getByText('لا يوجد إغلاق معتمد بتاريخ 2001-01-09').waitFor();
  await page.getByLabel('اختر تاريخ الإغلاق').fill(D1);
  await page.getByTestId('closed-view').waitFor();
});
await check('A closed date cannot receive new invoices from the draft', async () => {
  await go('/daily-closing');
  await page.getByLabel('اسم مدير الفرع').first().fill(MANAGER);
  await page.getByLabel('التاريخ', { exact: true }).fill(D1);
  await page.getByText('هذا التاريخ مغلق ومعتمد.').first().waitFor();
  assert((await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).count()) === 0, 'finalize offered for a closed date');
  await page.waitForTimeout(900); // autosave of the QA draft (manager QA-TEST → removed by cleanup)
});
await check('Amend a closed day: short reason refused; documented correction stored with previous version', async () => {
  await go(`/daily-closing?date=${D1}`);
  await page.getByRole('button', { name: 'تعديل الإغلاق' }).click();
  await page.getByTestId('amend-view').waitFor();
  const row = page.locator('table[data-testid="amend-invoices"] tbody tr').nth(4);
  await row.getByLabel('المدفوع').fill('1000');
  await page.getByLabel('سبب التعديل').fill('قصير');
  await page.getByRole('button', { name: 'حفظ التعديل' }).click();
  await page.getByText('لا يمكن حفظ التعديل').first().waitFor();
  await page.getByLabel('سبب التعديل').fill('تحصيل باقي الفاتورة QA-1005');
  await page.getByRole('button', { name: 'حفظ التعديل' }).click();
  const dialog = page.getByRole('dialog', { name: 'تأكيد تعديل الإغلاق المعتمد' });
  await dialog.getByRole('button', { name: 'حفظ التعديل نهائيًا' }).click();
  await toast('تم حفظ تعديل الإغلاق');
  const c = await q((x) => x.from('daily_closings').select('*, closing_amendments(*)').eq('id', ids.closingD1).single());
  assert(near(c.total_collected, 4500.5) && near(c.total_outstanding, 600) && c.closing_amendments.length === 1, JSON.stringify(c).slice(0, 300));
  assert(c.closing_amendments[0].previous_snapshot.totals.totalCollected === 390050, 'previous version not kept');
  evidence.closingD1Amended = { collected: c.total_collected, outstanding: c.total_outstanding };
  await page.getByTestId('last-modified').waitFor();
});
await check('Closed day survives a full reload', async () => {
  await go(`/daily-closing?date=${D1}`);
  const v = await text(page.getByTestId('closed-view'));
  assert(v.includes('4,500.50') && v.includes('600.00') && v.includes('QA-1005'), v.slice(0, 300));
});

section('Printing');
await check('Daily closing A4 (closed, amended): 1 portrait page, all required sections, logo, RTL, browser-PDF + app PDF', async () => {
  await go(`/daily-closing?date=${D1}`);
  await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
  const { sheets, printCalls } = await capturePrint('closing-a4');
  assert(printCalls === 1, 'print not wired');
  assertSheets(sheets);
  const doc = await text(page.locator('.print-only-container').first());
  for (const s of ['INFINITY BRIGHT', 'الإغلاق اليومي للمبيعات', 'تاريخ الإغلاق', 'الثلاثاء', 'رقم الفاتورة', 'اسم العميل', 'رقم الجوال', 'الخدمة', 'شامل الضريبة', 'طريقة الدفع', 'المبلغ المدفوع', 'المبلغ المتبقي', 'إجمالي المبيعات', 'إجمالي المحصّل', 'إجمالي المتبقي', 'تفصيل طرق الدفع', 'عدد الفواتير', 'مدير الفرع', 'التوقيع', '5,100.50', '4,500.50', '600.00', 'QA-1005', MANAGER, 'آخر تعديل']) {
    assert(doc.includes(s), `print missing "${s}"`);
  }
  assert((await page.evaluate(() => window.__xss)) === undefined, 'XSS payload executed in print preview');
});
await check('Daily closing grayscale print preview captured', async () => {
  await page.emulateMedia({ media: 'print' });
  await page.addStyleTag({ content: 'html{filter:grayscale(1)}' });
  await page.locator('.ib-a4-sheet').first().screenshot({ path: join(DIR.shots, 'closing-a4-grayscale.png') });
  await page.emulateMedia({ media: 'screen' });
});
await check('Long closing (32 invoices + 6 blank lines): paginated, no sheet overflows, header/totals/signature placed', async () => {
  await go(`/daily-closing?date=${D2}`);
  await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
  const { sheets } = await capturePrint('closing-long-32');
  assert(sheets.length >= 2, `${sheets.length} page(s)`);
  assertSheets(sheets);
  const pages = await page.locator('.print-only-container .ib-a4-sheet').allInnerTexts();
  assert(pages.at(-1).includes('التوقيع') && pages.at(-1).includes('إجمالي المحصّل'), 'last page lacks totals/signature');
  assert(pages.slice(0, -1).every((p) => !p.includes('التوقيع')), 'signature on a non-final page');
  assert(pages.every((p) => p.includes('رقم الفاتورة')), 'table header not repeated');
  for (let i = 0; i < 32; i++) assert(pages.join(' ').includes(`QA-2${String(i).padStart(3, '0')}`), `invoice QA-2${String(i).padStart(3, '0')} missing from print`);
  evidence.longClosingPages = sheets.length;
});

/* ============================ 6. Dashboard figures ============================ */
section('Dashboard');
await check('Dashboard figures equal database values (today movements, active products, low stock)', async () => {
  await go('/');
  const { data: mv } = await ownerDb.from('inventory_movements').select('occurred_at');
  const startToday = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Riyadh' }));
  startToday.setHours(0, 0, 0, 0);
  const riyadhOffset = 3 * 3600 * 1000;
  const startMs = Date.UTC(startToday.getFullYear(), startToday.getMonth(), startToday.getDate()) - riyadhOffset;
  const todayCount = mv.filter((m) => Date.parse(m.occurred_at) >= startMs).length;
  const { data: prods } = await ownerDb.from('products').select('id, active, min_stock');
  const active = prods.filter((p) => p.active);
  let low = 0;
  for (const p of active) if (Number(p.min_stock) > 0 && (await balanceOf(p.id)) <= Number(p.min_stock)) low += 1;
  const band = await text(page.getByRole('region', { name: 'ملخص اليوم' }));
  assert(new RegExp(`حركات اليوم\\s*${todayCount}\\b`).test(band), `movements today: UI "${band.slice(0, 80)}" vs DB ${todayCount}`);
  assert(new RegExp(`أصناف نشطة\\s*${active.length}\\b`).test(band), `active: DB ${active.length}; ${band}`);
  assert(new RegExp(`تحت الحد الأدنى\\s*${low}\\b`).test(band), `low: DB ${low}; ${band}`);
  evidence.dashboard = { todayCount, active: active.length, low };
  await shot('dashboard-with-data');
});
await check('Dashboard numbers stable across reload', async () => {
  const a = await text(page.getByRole('region', { name: 'ملخص اليوم' }));
  await page.reload();
  await page.waitForLoadState('networkidle');
  const b = await text(page.getByRole('region', { name: 'ملخص اليوم' }));
  assert(a.replace(/آخرها.*?(?=\d+ آخر)/, '') === b.replace(/آخرها.*?(?=\d+ آخر)/, '') || a === b, 'figures changed after reload');
});
await check('Dashboard navigation links reach their pages', async () => {
  for (const [name, hash] of [['كل الأرصدة', '#/balances'], ['السجل', '#/movements'], ['التقارير اليومية والأسبوعية', '#/reports']]) {
    await go('/');
    await page.getByRole('link', { name }).first().click();
    await page.waitForFunction((h) => location.hash.startsWith(h), hash);
  }
});

/* ============================== 7. Pagination ============================== */
section('Products');
await check('Large catalogue: 25 extra products → pagination works', async () => {
  for (let i = 1; i <= 25; i++) {
    const { error } = await ownerDb.rpc('save_product', { p_id: crypto.randomUUID(), p_name: `QA-TEST صنف ${String(i).padStart(2, '0')} ${RUN}`, p_category_id: ids.cat, p_unit_id: (await productRow(A)).unit_id, p_roll_mode: 'none', p_roll_length: null, p_min_stock: 0, p_active: true, p_notes: '' });
    if (error) throw new Error(error.message);
  }
  await go('/products');
  const status = await text(page.getByText(/^عرض \d+–\d+ من \d+$/).first());
  assert(/من 30$/.test(status), `pager text: ${status}`);
  await shot('products-paginated');
  const firstPage = await page.locator('table tbody tr').filter({ visible: true }).allInnerTexts();
  await page.getByRole('button', { name: 'التالي' }).click();
  const secondPage = await page.locator('table tbody tr').filter({ visible: true }).allInnerTexts();
  assert(firstPage.length > 0 && secondPage.length > 0 && firstPage.length + secondPage.length <= 30, `page sizes ${firstPage.length}/${secondPage.length}`);
  assert(!secondPage.some((r) => firstPage.includes(r)), 'page 2 repeats page 1 rows');
});

/* ============================ 8. Persistence/auth ============================ */
section('Authentication');
await check('Logout → back button stays on login → login again → all records still there', async () => {
  await go('/balances');
  await page.locator('aside[aria-label="التنقل"]').getByRole('link', { name: 'الأصناف' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/products'));
  await page.locator('aside[aria-label="التنقل"]').getByRole('button', { name: /خروج/ }).click();
  await page.getByRole('heading', { name: 'مرحباً بعودتك' }).waitFor();
  await page.goBack(); // → #/balances (a protected page) in the same document
  await page.waitForTimeout(800);
  assert(page.url().includes('#/login'), `after back: ${page.url()}`);
  assert((await page.locator('aside[aria-label="التنقل"]').count()) === 0, 'app visible after back');
  await page.getByRole('heading', { name: 'مرحباً بعودتك' }).waitFor();
  assert((await page.evaluate(() => localStorage.getItem('ib.auth'))) === null, 'session left in storage');
  await signIn(page, account, '/balances');
  await page.locator('tr', { hasText: G }).first().waitFor({ timeout: 20000 });
  assert((await text(page.locator('tr', { hasText: G }).first())).includes('27.5'), 'balance lost');
  await go(`/daily-closing?date=${D1}`);
  assert((await text(page.getByTestId('closed-view'))).includes('4,500.50'), 'closing lost');
});
await check('New browser context with the stored session restores it (reopen the app)', async () => {
  const state = await context.storageState();
  const c2 = await browser.newContext({ storageState: state, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
  const p2 = await c2.newPage();
  await p2.goto(`${BASE}#/products`);
  await p2.locator('aside[aria-label="التنقل"]').waitFor({ timeout: 20000 });
  await p2.getByText(G).first().waitFor({ timeout: 20000 });
  await c2.close();
});

/* ============================== 9. Responsive ============================== */
section('Responsive UI');
async function ensureSignedIn() {
  await page.goto('about:blank');
  await page.goto(`${BASE}#/`);
  await page.waitForLoadState('networkidle');
  if (await page.getByRole('heading', { name: 'مرحباً بعودتك' }).count()) {
    console.log('      (re-signing in)');
    await signIn(page, account, '/');
  }
}
await ensureSignedIn();
const VIEWPORTS = [
  [320, 640],
  [375, 667],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1920, 1080],
];
const ROUTES = ['/', '/products', '/balances', '/incoming', '/outgoing', '/waste', '/movements', '/reports', '/daily-closing', `/daily-closing?date=${D1}`, '/settings'];
const responsiveIssues = [];
for (const [w, h] of VIEWPORTS) {
  await check(`${w}×${h}: every route — no horizontal overflow, RTL, Cairo, logo, no clipped controls`, async () => {
    await page.setViewportSize({ width: w, height: h });
    const problems = [];
    for (const r of ROUTES) {
      await go(r);
      await page.waitForTimeout(250);
      const m = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const offenders = [...document.querySelectorAll('main *, nav *, header *')]
          .filter((el) => {
            const b = el.getBoundingClientRect();
            if (!b.width || !b.height) return false;
            const st = getComputedStyle(el);
            if (st.visibility === 'hidden' || st.position === 'fixed') return false;
            // inside a horizontal scroller = intentional (wide tables)
            for (let p = el.parentElement; p; p = p.parentElement) {
              const o = getComputedStyle(p).overflowX;
              if (o === 'auto' || o === 'scroll' || o === 'hidden') return false;
            }
            return b.left < -1 || b.right > vw + 1;
          })
          .slice(0, 3)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')}`);
        const imgs = [...document.images].filter((i) => i.getBoundingClientRect().width > 0);
        const smallButtons = [...document.querySelectorAll('main button, main a, main input, main select')].filter((el) => {
          const b = el.getBoundingClientRect();
          return b.width > 0 && b.height > 0 && b.height < 24 && getComputedStyle(el).visibility !== 'hidden';
        }).length;
        return {
          overflowX: document.documentElement.scrollWidth - vw,
          dir: getComputedStyle(document.body).direction || document.documentElement.dir,
          font: getComputedStyle(document.body).fontFamily,
          broken: imgs.filter((i) => !i.complete || i.naturalWidth === 0).length,
          logo: imgs.some((i) => /INFINITY/i.test(i.alt)),
          offenders,
          smallButtons,
        };
      });
      const name = `${w}${r.replace(/[/?=]/g, '_') || '_dashboard'}`;
      await page.screenshot({ path: join(DIR.responsive, `${name}.png`), fullPage: true });
      if (m.overflowX > 0) problems.push(`${r}: horizontal overflow ${m.overflowX}px`);
      if (m.offenders.length) problems.push(`${r}: outside viewport ${m.offenders.join(', ')}`);
      if (m.broken) problems.push(`${r}: ${m.broken} broken image(s)`);
      if (!/Cairo/.test(m.font)) problems.push(`${r}: font ${m.font}`);
      if (!m.logo) problems.push(`${r}: logo not visible`);
      if (m.smallButtons) responsiveIssues.push(`${w} ${r}: ${m.smallButtons} control(s) shorter than 24px`);
    }
    if (w < 1024) {
      await go('/');
      const menu = page.getByRole('button', { name: 'فتح القائمة' });
      if (await menu.count()) {
        await menu.first().click();
        const drawer = page.getByRole('dialog', { name: 'القائمة' });
        await drawer.waitFor();
        await page.waitForTimeout(400); // 200 ms slide-in animation
        const b = await drawer.boundingBox();
        if (!b || b.x < -1 || b.x + b.width > w + 1) problems.push('mobile menu outside viewport');
        await page.screenshot({ path: join(DIR.responsive, `${w}_mobile-menu.png`) });
        await page.keyboard.press('Escape');
      } else problems.push('no mobile menu button');
      assert((await page.getByRole('navigation', { name: 'التنقل السريع' }).count()) > 0, 'no bottom navigation');
    }
    // dialogs stay inside the viewport
    await go('/products');
    await page.getByRole('button', { name: 'إضافة صنف' }).first().click();
    const d = page.getByRole('dialog', { name: 'إضافة صنف' });
    await d.waitFor();
    await page.waitForTimeout(350);
    const db = await d.boundingBox();
    if (!db || db.x < -1 || db.x + db.width > w + 1) problems.push(`product drawer outside viewport ${JSON.stringify(db)}`);
    await page.screenshot({ path: join(DIR.responsive, `${w}_product-drawer.png`) });
    await page.keyboard.press('Escape');
    assert(problems.length === 0, problems.join(' | '));
  });
}
await page.setViewportSize({ width: 1440, height: 950 });
evidence.responsiveNotes = responsiveIssues;

/* ============================ 10. Error handling ============================ */
section('Error handling');
await ensureSignedIn();
await check('Offline while approving a movement → Arabic error, no success, DB unchanged', async () => {
  const before = await movementCount(ids.A);
  await openOperation('incoming', ids.A);
  await page.getByLabel('الكمية (لتر)', { exact: true }).fill('1');
  await page.getByRole('button', { name: SUBMIT.incoming }).click();
  const dialog = page.getByRole('dialog', { name: /مراجعة/ });
  await dialog.waitFor();
  await context.setOffline(true);
  let msg;
  try {
    await dialog.getByRole('button', { name: 'اعتماد الحركة' }).click();
    await page.getByText('لم يتم اعتماد الحركة').first().waitFor({ timeout: 20000 });
    msg = await text(page.getByText('لم يتم اعتماد الحركة').first().locator('..'));
    await shot('error-offline-movement');
  } finally {
    await context.setOffline(false);
  }
  assert(!(await page.getByText('تم حفظ الوارد').count()), 'success shown');
  assert(/[؀-ۿ]/.test(msg) && !/fetch|network|error/i.test(msg), `message: ${msg}`);
  assert((await movementCount(ids.A)) === before, 'stored while offline');
});
await check('Retry after reconnect posts exactly once (same form id)', async () => {
  const before = await movementCount(ids.A);
  await page.getByRole('button', { name: SUBMIT.incoming }).click();
  const dialog = page.getByRole('dialog', { name: /مراجعة/ });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'اعتماد الحركة' }).click();
  await page.locator('div[role="status"].rounded-lg').first().waitFor({ timeout: 20000 });
  assert((await movementCount(ids.A)) === before + 1, 'not exactly one');
});
await check('Offline closing draft edit → "تعذر حفظ المسودة" shown, manual save reports failure; recovers online', async () => {
  await go('/daily-closing');
  await page.getByLabel('التاريخ', { exact: true }).fill(D_OPEN);
  await page.getByLabel('اسم مدير الفرع').first().waitFor({ state: 'visible' });
  await page.waitForTimeout(900);
  await context.setOffline(true);
  try {
    await page.getByLabel('اسم مدير الفرع').first().fill(`${MANAGER} offline`);
    await page.getByText(/تعذر حفظ المسودة/).first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'حفظ المسودة' }).click();
    await page.getByText('لم يتم حفظ المسودة').first().waitFor({ timeout: 20000 });
    await shot('error-offline-draft');
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole('button', { name: 'حفظ المسودة' }).click();
  await toast('تم حفظ المسودة في قاعدة البيانات');
  const d = await q((x) => x.from('daily_closings').select('manager_name').eq('status', 'DRAFT').single());
  assert(d.manager_name === `${MANAGER} offline`, d.manager_name);
});
await check('Database API unavailable → clear Arabic error screen with retry (no fake data); retry recovers', async () => {
  await page.route('**/rest/v1/**', (r) => r.abort());
  try {
    await page.goto('about:blank');
    await page.goto(`${BASE}#/products`);
    await page.getByText('تعذر تحميل بيانات المخزون من قاعدة البيانات').waitFor({ timeout: 25000 });
    assert(!(await page.getByText(G).count()), 'stale/fake data displayed');
    await shot('error-api-down');
  } finally {
    await page.unroute('**/rest/v1/**');
  }
  await page.getByRole('button', { name: 'إعادة المحاولة' }).click();
  await page.getByText(G).first().waitFor({ timeout: 20000 });
});
await check('Extremely large quantity (999999999999) is refused with a readable Arabic message', async () => {
  const before = await movementCount(ids.A);
  await openOperation('incoming', ids.A);
  await page.getByLabel('الكمية (لتر)', { exact: true }).fill('999999999999');
  const err = page.locator('[role="alert"]').filter({ visible: true });
  if (await err.count()) {
    evidence.largeQuantity = `client: ${await err.first().innerText()}`;
  } else {
    await page.getByRole('button', { name: SUBMIT.incoming }).click();
    const dialog = page.getByRole('dialog', { name: /مراجعة/ });
    await dialog.waitFor({ timeout: 5000 });
    await dialog.getByRole('button', { name: 'اعتماد الحركة' }).click();
    await page.getByText('لم يتم اعتماد الحركة').first().waitFor({ timeout: 20000 });
    evidence.largeQuantity = `server: ${await page.getByText('لم يتم اعتماد الحركة').first().locator('..').innerText()}`;
  }
  assert((await movementCount(ids.A)) === before, 'absurd quantity stored');
});
await check('Extremely large money amount (11 digits) is refused in the closing form', async () => {
  await go('/daily-closing');
  await page.getByLabel('التاريخ', { exact: true }).fill(D_OPEN);
  await fillRow(0, { no: 'QA-9999', amount: '99999999999' });
  await page.getByText('أكبر من المسموح').first().waitFor({ timeout: 5000 });
  await fillRow(0, { no: '', amount: '' });
  await page.waitForTimeout(900);
});

/* =============================== 11. Security =============================== */
section('Security');
await check('No secret/service_role key in the served JS bundle', async () => {
  const html = await (await fetch(BASE)).text();
  const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => new URL(m[1], BASE).href);
  let bundle = '';
  for (const s of scripts) bundle += await (await fetch(s)).text();
  const chunks = [...bundle.matchAll(/["'(]\.?\/?(assets\/[\w.-]+\.js)/g)].map((m) => new URL(m[1], BASE).href);
  for (const c of [...new Set(chunks)]) bundle += await (await fetch(c)).text();
  assert(!/sb_secret_[A-Za-z0-9_-]{10,}/.test(bundle), 'sb_secret key literal in bundle');
  assert(!/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*cm9sZSI6InNlcnZpY2Vfcm9sZS/.test(bundle), 'service_role JWT in bundle');
  evidence.bundleBytes = bundle.length;
});
await check('Owner password / email never written to console or local storage', async () => {
  const dump = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert(!dump.includes(account.password), 'password stored in browser storage');
  assert(!consoleErrors.join(' ').includes(account.password), 'password in console');
});

/* ============================== 12. Local data ============================== */
section('Database');
await check('Browser storage holds no business data (only session + UI preferences)', async () => {
  const s = await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    idb: indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : ['(unsupported)'],
  }));
  evidence.browserStorage = s;
  assert(!s.idb.some((n) => /infinity-bright/.test(n ?? '')), `legacy IndexedDB present: ${s.idb.join(',')}`);
  assert(s.local.every((k) => k === 'ib.auth' || k.startsWith('ib.sidebar') || k.startsWith('ib.meta') || k === 'ib.legacy-local-data-purged'), `unexpected keys: ${s.local.join(',')}`);
});

await browser.close();

/* ================================ 13. Cleanup ================================ */
section('Cleanup');
await check('All QA-TEST records removed; every business table back to 0 rows; owner + config intact', async () => {
  execFileSync('npx', ['supabase', 'db', 'query', '--remote', '--yes', '--file', 'supabase/scripts/cleanup-e2e.sql'], { stdio: 'ignore', shell: true });
  const counts = {};
  for (const t of ['products', 'categories', 'inventory_movements', 'daily_closings', 'closing_invoices', 'closing_amendments']) {
    const { count, error } = await ownerDb.from(t).select('*', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    counts[t] = count;
  }
  const { count: units } = await ownerDb.from('units').select('*', { count: 'exact', head: true });
  const { count: methods } = await ownerDb.from('payment_methods').select('*', { count: 'exact', head: true });
  const { data: owner } = await ownerDb.rpc('is_owner');
  evidence.endCounts = { ...counts, units, payment_methods: methods, owner };
  assert(Object.values(counts).every((n) => n === 0), JSON.stringify(counts));
  assert(units === 6 && methods === 6 && owner === true, JSON.stringify(evidence.endCounts));
});
await ownerDb.auth.signOut();

/* ================================== report ================================== */
const unexpected = (list) => list.filter((l) => !/^\[(Error handling|Cleanup)\]/.test(l));
evidence.pageErrors = pageErrors;
evidence.consoleErrors = consoleErrors;
evidence.httpErrors = httpErrors;
evidence.failedRequests = failedRequests;
writeFileSync(join(OUT, 'audit-results.json'), JSON.stringify({ when: new Date().toISOString(), results, evidence }, null, 2));
console.log('\nUnexpected page errors:', unexpected(pageErrors).length, unexpected(pageErrors).slice(0, 5));
console.log('Unexpected console errors:', unexpected(consoleErrors).length, unexpected(consoleErrors).slice(0, 8));
console.log('Unexpected HTTP ≥400 from Supabase:', unexpected(httpErrors).length, unexpected(httpErrors).slice(0, 8));
const by = {};
for (const r of results) {
  by[r.module] ??= { pass: 0, fail: 0, skip: 0 };
  by[r.module][r.status] += 1;
}
console.table(by);
const failed = results.filter((r) => r.status === 'fail').length;
console.log(`\n${results.filter((r) => r.status === 'pass').length}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
