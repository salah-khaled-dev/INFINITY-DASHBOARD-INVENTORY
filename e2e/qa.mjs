/**
 * End-to-end QA for the 9 acceptance scenarios, driven through the real UI.
 * Uses the locally installed Microsoft Edge or Chrome (no browser download).
 *
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   node e2e/qa.mjs [screenshotDir]
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.QA_URL ?? 'http://localhost:4173/';
const OUT = process.argv[2] ?? 'e2e/screenshots';
mkdirSync(OUT, { recursive: true });

const candidates = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const executablePath = candidates.find((p) => existsSync(p));

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err?.message ?? err).split('\n')[0] });
    console.log(`FAIL  ${name}\n      ${String(err?.message ?? err).split('\n')[0]}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-SA', acceptDownloads: true });
const page = await context.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(e.message));
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));

const go = async (hash) => {
  await page.goto(`${BASE}#${hash}`);
  await page.waitForLoadState('networkidle');
};

/** Records a movement through the operation screen and returns the receipt text. */
async function record(type, productId, fill, extra) {
  await go(`/${type}?product=${productId}`);
  await fill();
  if (extra) await extra();
  const submit = { incoming: 'حفظ الوارد', outgoing: 'حفظ الخارج', waste: 'حفظ الهالك' }[type];
  await page.getByRole('button', { name: submit }).click();
  // Review step: nothing is posted until the movement is confirmed.
  await page.getByRole('button', { name: 'اعتماد الحركة' }).click();
  const receipt = page.locator('div[role="status"].rounded-lg').first();
  await receipt.waitFor({ timeout: 5000 });
  return (await receipt.innerText()).replace(/\s+/g, ' ');
}
const method = (label) => page.getByRole('radio', { name: label }).click();
const typeIn = (label, value) => page.getByLabel(label, { exact: true }).fill(value);

await go('/');
await page.getByText('لوحة التحكم').first().waitFor();
await page.screenshot({ path: join(OUT, 'dashboard-empty-1440.png'), fullPage: true });

await check('Scenario 1 — PPF Glossy 15 + 7.5 = لفة كاملة + 7.5 م', async () => {
  await record('incoming', 'ppf-glossy', async () => {
    await method('باللفة');
    await typeIn('عدد اللفات', '1');
  });
  const r = await record('incoming', 'ppf-glossy', async () => {
    await method('بالمتر');
    await typeIn('الكمية (متر)', '7.5');
  });
  assert(r.includes('لفة كاملة + 7.5 م'), `receipt: ${r}`);
});

await check('Scenario 2 — PPF Colored 22 + 20 = 42 م (no invented rolls)', async () => {
  await record('incoming', 'ppf-colored', () => typeIn('الكمية (متر)', '22'));
  const r = await record('incoming', 'ppf-colored', async () => {
    await method('لفات بطولها الفعلي');
    await typeIn('عدد اللفات', '1');
    await typeIn('طول كل لفة فعليًا (م)', '20');
  });
  assert(r.includes('42 م') && !r.includes('لفة كاملة'), `receipt: ${r}`);
});

await check('Scenario 3 — Tint 01: 60 − 5 = لفة كاملة + 25 م', async () => {
  await record('incoming', 'tint-01', async () => {
    await method('باللفة');
    await typeIn('عدد اللفات', '2');
  });
  const r = await record('outgoing', 'tint-01', async () => {
    await typeIn('الكمية (متر)', '5');
  });
  assert(r.includes('لفة كاملة + 25 م'), `receipt: ${r}`);
});

await check('Scenario 4 — Waste 2 m reduces stock, recorded with reason', async () => {
  await record('incoming', 'ppf-matte', async () => {
    await method('باللفة');
    await typeIn('عدد اللفات', '1');
  });
  const r = await record(
    'waste',
    'ppf-matte',
    () => typeIn('الكمية (متر)', '2'),
    () => page.getByLabel('قص خاطئ').check(),
  );
  assert(r.includes('13 م'), `receipt: ${r}`);
  await page.screenshot({ path: join(OUT, 'waste-1440.png'), fullPage: true });
});

await check('Waste "أخرى" requires a description', async () => {
  await go('/waste?product=ppf-matte');
  await typeIn('الكمية (متر)', '1');
  await page.getByLabel('أخرى').check();
  await page.getByRole('button', { name: 'حفظ الهالك' }).click();
  await page.getByText('اكتب وصفًا لسبب الهالك').first().waitFor({ timeout: 3000 });
});

await check('Scenario 5 — Outgoing above balance is rejected', async () => {
  await go('/outgoing?product=ppf-glossy');
  await typeIn('الكمية (متر)', '30');
  await page.getByText('أكبر من الرصيد المتاح').first().waitFor({ timeout: 3000 });
  const disabled = await page.getByRole('button', { name: 'حفظ الخارج' }).isDisabled();
  assert(disabled, 'save button should be disabled');
  await page.screenshot({ path: join(OUT, 'outgoing-error-1440.png'), fullPage: true });
});

await check('Scenario 6 — Daily report: Arabic day, separate waste, closing balance', async () => {
  await go('/reports');
  const day = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long' }).format(new Date());
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  assert(text.includes(day), `day name ${day} missing`);
  assert(text.includes('PPF مطفي'), 'matte not shown in summary');
  // Summary columns (desktop): الصنف، الفئة، الوحدة، أول المدة، الوارد، الخارج، الهالك، التسويات، آخر المدة، باللفات
  const cells = (await page.locator('tr', { hasText: 'PPF مطفي' }).first().locator('td').allInnerTexts()).map((t) => t.trim());
  const [opening, incoming, outgoing, waste, adjust, closing] = cells.slice(3, 9);
  assert(
    opening === '0' && incoming === '15' && outgoing === '0' && waste === '2' && adjust === '0' && closing === '13',
    `matte cells: ${cells.join(' | ')}`,
  );
  await page.getByRole('button', { name: /^الهالك/ }).click();
  const wasteText = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  assert(wasteText.includes('قص خاطئ') && wasteText.includes('PPF مطفي'), 'waste report missing matte wrong-cut');
  await page.screenshot({ path: join(OUT, 'reports-waste-1440.png'), fullPage: true });
  await page.getByRole('button', { name: /^ملخص الفترة/ }).click();
  await page.screenshot({ path: join(OUT, 'reports-1440.png'), fullPage: true });
});

await check('Report Excel export downloads an .xlsx file', async () => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تصدير Excel' }).click()]);
  const path = join(OUT, download.suggestedFilename());
  await download.saveAs(path);
  assert(download.suggestedFilename().endsWith('.xlsx'), 'not xlsx');
});

await check('Report PDF export (html2canvas-pro + jsPDF) downloads a PDF', async () => {
  await page.getByRole('button', { name: 'طباعة / PDF' }).click();
  await page.locator('.ib-a4-sheet').first().waitFor();
  await page.screenshot({ path: join(OUT, 'report-preview-1440.png'), fullPage: true });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'تصدير PDF' }).click()]);
  const path = join(OUT, download.suggestedFilename());
  await download.saveAs(path);
  assert(download.suggestedFilename().endsWith('.pdf'), 'not pdf');
});

await check('Scenario 7 — Persistence after reload', async () => {
  await page.reload();
  await go('/balances');
  const row = (await page.locator('tr', { hasText: 'PPF لامع' }).first().innerText()).replace(/\s+/g, ' ');
  assert(row.includes('22.5'), `glossy row after reload: ${row}`);
  const colored = (await page.locator('tr', { hasText: 'PPF ألوان' }).first().innerText()).replace(/\s+/g, ' ');
  assert(colored.includes('42'), `colored row: ${colored}`);
  await page.screenshot({ path: join(OUT, 'balances-1440.png'), fullPage: true });
});

await check('Movement history shows before → after and supports type filter', async () => {
  await go('/movements?type=waste');
  // Only the movement list, not the filter dropdowns (which list every product).
  const text = (await page.locator('main section ul').allInnerTexts()).join(' ').replace(/\s+/g, ' ');
  assert(text.includes('قص خاطئ') && text.includes('15 م ← 13 م'), `history: ${text.slice(0, 400)}`);
  assert(!text.includes('PPF لامع'), 'type filter leaked other movements');
  await go('/movements');
  await page.screenshot({ path: join(OUT, 'movements-1440.png'), fullPage: true });
});

await check('Correction creates a documented adjustment (no edit of history)', async () => {
  await go('/movements?product=tint-01&type=outgoing');
  await page.getByRole('button', { name: 'تصحيح' }).first().click();
  await page.getByLabel('الكمية الصحيحة (م)').fill('4');
  await page.getByLabel('سبب التسوية').fill('خطأ في إدخال الكمية');
  await page.getByRole('button', { name: 'حفظ التسوية' }).click();
  await page.getByText('تم حفظ التسوية').first().waitFor({ timeout: 4000 });
  await go('/balances');
  const row = (await page.locator('tr', { hasText: 'تظليل درجة 01' }).first().innerText()).replace(/\s+/g, ' ');
  assert(row.includes('56'), `tint after correction: ${row}`);
});

await check('Product management: add a product with opening balance', async () => {
  await go('/products');
  await page.getByRole('button', { name: 'إضافة صنف' }).first().click();
  await page.getByLabel('اسم الصنف').fill('PPF مطفي أسود');
  await page.getByRole('radio', { name: 'طول ثابت' }).click();
  await page.getByLabel('طول اللفة القياسي (م)').fill('15');
  await page.getByText('إدخال رصيد افتتاحي').click();
  await page.getByLabel('عدد اللفات').fill('1.5');
  await page.screenshot({ path: join(OUT, 'product-drawer-1440.png') });
  await page.getByRole('button', { name: 'إضافة الصنف' }).click();
  await page.getByText('تمت إضافة «PPF مطفي أسود»').waitFor({ timeout: 4000 });
  const row = (await page.locator('tr', { hasText: 'PPF مطفي أسود' }).first().innerText()).replace(/\s+/g, ' ');
  assert(row.includes('لفة كاملة + 7.5 م'), `new product row: ${row}`);
  await page.screenshot({ path: join(OUT, 'products-1440.png'), fullPage: true });
});

await check('Scenario 8 — Daily closing calculations, independent of inventory', async () => {
  await go('/daily-closing');
  await page.getByRole('heading', { name: 'الإغلاق اليومي' }).waitFor();
  const rows = page.locator('table[data-testid="draft-invoices"] tbody tr');
  const fillRow = async (i, inv, cust, amount, methodLabel, paid) => {
    const r = rows.nth(i);
    await r.getByLabel('رقم الفاتورة').fill(inv);
    await r.getByLabel('اسم العميل').fill(cust);
    await r.getByLabel('المبلغ').fill(amount);
    await r.getByLabel('طريقة الدفع').selectOption({ label: methodLabel });
    if (paid !== null) await r.getByLabel('المدفوع').fill(paid);
  };
  await fillRow(0, '1001', 'عميل أ', '1150', 'نقدي', null);
  await fillRow(1, '1002', 'عميل ب', '4600.50', 'شبكة', null);
  await fillRow(2, '1003', 'عميل ج', '3450', 'ذمم', '1000');
  await page.getByRole('button', { name: 'إضافة صف' }).first().click();
  await fillRow(3, '1004', 'عميل د', '2300', 'تحويل بنكي', null);
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  assert(text.includes('11,500.50'), 'total sales 11,500.50 missing');
  assert(text.includes('9,050.50'), 'total collected 9,050.50 missing');
  assert(text.includes('2,450.00'), 'outstanding 2,450.00 missing');
  // remove the last row → totals drop by 2,300
  await rows.nth(3).getByRole('button', { name: /حذف الصف/ }).click();
  const after = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  assert(after.includes('9,200.50'), 'total after removing row should be 9,200.50');
  await page.screenshot({ path: join(OUT, 'closing-1440.png'), fullPage: true });
  await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
  const doc = (await page.locator('.ib-a4-sheet').first().innerText()).replace(/\s+/g, ' ');
  assert(doc.includes('مؤسسة نوادر الفرسان للتجارة') && doc.includes('التوقيع') && doc.includes('مدير الفرع') && doc.includes('تابي') && doc.includes('تمارا'), 'document header/signature/payment methods missing');
  assert(!/PPF|تظليل|نانو|مخزون/.test(doc), 'closing document must not contain inventory data');
  await page.screenshot({ path: join(OUT, 'closing-a4-1440.png'), fullPage: true });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'تصدير PDF' }).click()]);
  await download.saveAs(join(OUT, download.suggestedFilename()));
});

await check('Daily closing draft survives reload', async () => {
  await page.waitForTimeout(900); // autosave is debounced 500 ms
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.getByLabel('رقم الفاتورة').first().waitFor();
  assert((await page.getByLabel('رقم الفاتورة').first().inputValue()) === '1001', 'draft not restored');
});

await check('Backup export downloads JSON', async () => {
  await go('/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تنزيل نسخة احتياطية' }).click()]);
  const path = join(OUT, 'backup.json');
  await download.saveAs(path);
  await page.screenshot({ path: join(OUT, 'settings-1440.png'), fullPage: true });
});

await go('/');
await page.screenshot({ path: join(OUT, 'dashboard-1440.png'), fullPage: true });
await page.screenshot({ path: join(OUT, 'dashboard-1440-firstscreen.png') });

// Scenario 9 — responsive layouts: screenshots and horizontal-overflow check.
const routes = ['/', '/balances', '/incoming?product=ppf-glossy', '/movements', '/reports', '/products', '/daily-closing', '/settings'];
for (const [w, h] of [
  [1280, 800],
  [1024, 768],
  [768, 1024],
  [390, 844],
]) {
  await check(`Scenario 9 — no horizontal overflow at ${w}px`, async () => {
    await page.setViewportSize({ width: w, height: h });
    const offenders = [];
    for (const r of routes) {
      await go(r);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) offenders.push(`${r} (+${overflow}px)`);
      const name = r.replace(/[/?=]/g, '_').replace(/^_$/, 'dashboard') || 'dashboard';
      await page.screenshot({ path: join(OUT, `${name}-${w}.png`), fullPage: true });
    }
    assert(offenders.length === 0, `overflow on ${offenders.join(', ')}`);
  });
}

await check('Mobile: quick action sheet and navigation drawer open', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/');
  await page.getByRole('button', { name: 'تسجيل حركة' }).click();
  await page.getByRole('dialog', { name: 'تسجيل حركة' }).waitFor();
  await page.screenshot({ path: join(OUT, 'mobile-quick-sheet-390.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  await page.getByRole('dialog', { name: 'القائمة' }).waitFor();
  await page.screenshot({ path: join(OUT, 'mobile-drawer-390.png') });
});

await check('No uncaught errors in the console', async () => {
  const relevant = consoleErrors.filter((e) => !/favicon/i.test(e));
  assert(relevant.length === 0, relevant.slice(0, 3).join(' | '));
});

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
