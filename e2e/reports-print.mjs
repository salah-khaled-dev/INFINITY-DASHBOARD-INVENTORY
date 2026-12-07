/**
 * Inventory report documents QA: every report type → A4 preview, app PDF and
 * browser print PDF, with orientation, page count and on-screen/document totals.
 * Runs in a fresh browser profile with generated test movements (never real data).
 *   node e2e/reports-print.mjs [outDir]
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.QA_URL ?? 'http://localhost:4173/';
const OUT = process.argv[2] ?? 'e2e/screenshots/reports';
mkdirSync(OUT, { recursive: true });
const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));

function pdfInfo(buf) {
  const s = buf.toString('latin1');
  const pages = (s.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
  const box = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(s);
  return { pages, mm: box ? [((+box[3] - +box[1]) * 25.4) / 72, ((+box[4] - +box[2]) * 25.4) / 72].map(Math.round) : null };
}

/** Deterministic test movements over the last 12 days (incoming first, so no negatives). */
function testMovements() {
  const day = (d, h) => {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), t.getDate() - d, h, 0).getTime();
  };
  const out = [];
  let n = 0;
  const mv = (productId, type, qty, d, h, extra = {}) =>
    out.push({ id: `qa-${++n}`, productId, type, quantity: Math.round(qty * 1000), entry: { method: 'base' }, occurredAt: day(d, h), recordedAt: day(d, h), wasteReason: null, reasonText: '', notes: '', correctsMovementId: null, ...extra });
  mv('ppf-glossy', 'incoming', 75, 12, 9);
  mv('ppf-matte', 'incoming', 45, 12, 9);
  mv('tint-01', 'incoming', 90, 12, 9);
  mv('tint-02', 'incoming', 60, 12, 9);
  mv('ppf-colored', 'incoming', 37.5, 12, 10);
  mv('alcohol', 'incoming', 20, 12, 10);
  mv('polish', 'incoming', 12, 12, 10);
  for (let d = 11; d >= 0; d -= 1) {
    mv('ppf-glossy', 'outgoing', 3.5, d, 11, { notes: 'تركيب واجهة أمامية' });
    mv('tint-01', 'outgoing', 4, d, 12);
    if (d % 2 === 0) mv('ppf-matte', 'outgoing', 2.5, d, 13);
    if (d % 3 === 0) mv('ppf-glossy', 'waste', 0.75, d, 14, { wasteReason: 'wrong_cut' });
    if (d % 4 === 1) mv('tint-02', 'waste', 1.5, d, 15, { wasteReason: 'other', reasonText: 'تجعد أثناء التركيب' });
    if (d % 2 === 1) mv('alcohol', 'outgoing', 0.5, d, 16);
  }
  return out;
}

const REPORTS = [
  { tab: 'ملخص الفترة', file: 'summary', orientation: 'landscape' },
  { tab: 'حركة المخزون', file: 'movements', orientation: 'landscape', minPages: 2 },
  { tab: 'أرصدة الأصناف', file: 'stock', orientation: 'portrait' },
  { tab: 'الهالك', file: 'waste', orientation: 'portrait' },
  { tab: 'النواقص', file: 'low', orientation: 'portrait' },
];

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${BASE}#/`);
await page.waitForLoadState('networkidle');
await page.getByText('لوحة التحكم').first().waitFor();
await page.evaluate(
  (moves) =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open('infinity-bright-inventory', 1);
      req.onsuccess = () => {
        const tx = req.result.transaction('movements', 'readwrite');
        for (const m of moves) tx.objectStore('movements').put(m);
        tx.oncomplete = () => resolve(null);
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    }),
  testMovements(),
);
await page.reload();
await page.waitForLoadState('networkidle');

let failed = 0;
await page.goto(`${BASE}#/reports`);
await page.getByRole('heading', { name: 'التقارير' }).first().waitFor();
for (const r of REPORTS) {
  try {
    // Switching the report tab also closes the previous preview.
    await page.getByRole('button', { name: new RegExp(`^${r.tab}`) }).click();
    if (await page.getByRole('radio', { name: 'آخر 30 يومًا' }).count()) await page.getByRole('radio', { name: 'آخر 30 يومًا' }).click();
    await page.getByRole('button', { name: 'طباعة / PDF' }).click();
    const sheets = page.locator('.ib-a4-sheet');
    await sheets.first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const count = await sheets.count();
    for (let i = 0; i < count; i += 1) await sheets.nth(i).screenshot({ path: join(OUT, `${r.file}-sheet${i + 1}.png`) });
    // A sheet taller than A4 means content overflowed the page.
    const overflow = await sheets.evaluateAll((els) => els.map((el) => el.offsetHeight - (el.classList.contains('ib-a4-landscape') ? 794 : 1123)));
    const landscape = await sheets.first().evaluate((el) => el.classList.contains('ib-a4-landscape'));

    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.getByRole('button', { name: 'تصدير PDF' }).click()]);
    const appPath = join(OUT, `${r.file}-app.pdf`);
    await download.saveAs(appPath);
    const app = pdfInfo(readFileSync(appPath));

    await page.emulateMedia({ media: 'print' });
    const printBuf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    writeFileSync(join(OUT, `${r.file}-print.pdf`), printBuf);
    const printed = pdfInfo(printBuf);

    const expectMm = r.orientation === 'landscape' ? '[297,210]' : '[210,297]';
    const problems = [];
    if (landscape !== (r.orientation === 'landscape')) problems.push(`orientation ${landscape ? 'landscape' : 'portrait'}`);
    if (r.minPages && count < r.minPages) problems.push(`expected ≥${r.minPages} pages, got ${count}`);
    if (app.pages !== count) problems.push(`app PDF ${app.pages}p ≠ ${count}`);
    if (printed.pages !== count) problems.push(`print PDF ${printed.pages}p ≠ ${count}`);
    if (JSON.stringify(app.mm) !== expectMm) problems.push(`app PDF size ${app.mm}`);
    if (JSON.stringify(printed.mm) !== expectMm) problems.push(`print PDF size ${printed.mm}`);
    if (overflow.some((o) => o > 1)) problems.push(`overflow ${overflow}`);
    if (problems.length) failed += 1;
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${r.tab}: ${count} page(s) ${r.orientation}, app ${app.pages}p ${app.mm}, print ${printed.pages}p ${printed.mm}${problems.length ? `\n      ${problems.join('; ')}` : ''}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${r.tab}\n      ${String(err?.message ?? err).split('\n')[0]}`);
  }
}
if (errors.length) {
  failed += 1;
  console.log(`FAIL  page errors: ${errors.join(' | ')}`);
}
await browser.close();
console.log(`\n${REPORTS.length - Math.min(failed, REPORTS.length)}/${REPORTS.length} reports passed`);
process.exit(failed ? 1 : 0);
