/**
 * Daily-closing A4 document QA across data scenarios.
 * Each scenario runs in a fresh browser profile (never touches real data),
 * seeds the closing draft, then checks: preview sheets, app PDF export,
 * browser print (print-media PDF), page counts/sizes and totals.
 *   node e2e/closing.mjs [outDir]
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.QA_URL ?? 'http://localhost:4173/';
const OUT = process.argv[2] ?? 'e2e/screenshots/closing';
mkdirSync(OUT, { recursive: true });
const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));

const row = (i, o = {}) => ({
  id: `r${i}`,
  invoiceNo: String(1000 + i),
  customer: `عميل ${i}`,
  mobile: `05000000${String(i).padStart(2, '0')}`,
  description: 'حماية واجهة PPF لامع',
  amount: '1150',
  method: 'cash',
  paid: '1150',
  ...o,
});

const SCENARIOS = [
  { name: '1-one-invoice', rows: [row(1)], blankRows: 0, expectPages: 1 },
  {
    name: '2-multiple-methods-outstanding',
    rows: [
      row(1),
      row(2, { method: 'card', amount: '4600.50', paid: '4600.50' }),
      row(3, { method: 'transfer', amount: '2300', paid: '2300' }),
      row(4, { method: 'tabby', amount: '2000', paid: '2000' }),
      row(5, { method: 'tamara', amount: '1500', paid: '1500' }),
      row(6, { method: 'credit', amount: '3450', paid: '1000' }),
    ],
    blankRows: 0,
    expectPages: 1,
    expectTotals: ['15,000.50', '12,550.50', '2,450.00'],
  },
  {
    name: '3-long-texts',
    rows: [
      row(1, { customer: 'شركة النخبة المتحدة لتأجير السيارات الفاخرة والخدمات اللوجستية المتكاملة', description: 'تغطية كاملة PPF لامع مع عازل حراري درجة 02 للزجاج الأمامي والجانبي ونانو سيراميك للواجهة' }),
      row(2, { customer: 'محمد بن عبدالرحمن بن سليمان العتيبي', description: 'تلميع داخلي وخارجي' }),
    ],
    blankRows: 0,
    expectPages: 1,
  },
  { name: '4-zero-invoices', rows: [], blankRows: 0, expectPages: 1 },
  { name: '5-blank-manual-form', rows: [], blankRows: 10, expectPages: 1 },
  {
    name: '6-large-40-invoices',
    rows: Array.from({ length: 40 }, (_, i) => row(i + 1, i % 7 === 3 ? { method: 'credit', paid: '500' } : i % 5 === 2 ? { method: 'card' } : {})),
    blankRows: 0,
    expectPages: null,
  },
];

function pdfInfo(buf) {
  const s = buf.toString('latin1');
  const pages = (s.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
  const box = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(s);
  return { pages, mm: box ? [((+box[3] - +box[1]) * 25.4) / 72, ((+box[4] - +box[2]) * 25.4) / 72].map((n) => Math.round(n)) : null };
}

const results = [];
const browser = await chromium.launch({ executablePath, headless: true });

for (const sc of SCENARIOS) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(`${BASE}#/`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(
      (draft) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('infinity-bright-daily-closing', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('drafts', { keyPath: 'id' });
          req.onsuccess = () => {
            const tx = req.result.transaction('drafts', 'readwrite');
            tx.objectStore('drafts').put(draft);
            tx.oncomplete = () => {
              req.result.close();
              resolve(null);
            };
            tx.onerror = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
      { id: 'current', date: '2026-12-05', managerName: sc.name.startsWith('5') ? '' : 'مدير الفرع التجريبي', blankRows: sc.blankRows, rows: sc.rows, updatedAt: Date.now(), layoutVersion: 2 },
    );
    await page.goto(`${BASE}#/daily-closing`);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
    const sheets = page.locator('.ib-a4-sheet');
    await sheets.first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const sheetCount = await sheets.count();
    for (let i = 0; i < sheetCount; i += 1) await sheets.nth(i).screenshot({ path: join(OUT, `${sc.name}-sheet${i + 1}.png`) });

    // Overflow check: content must not exceed the A4 sheet height.
    const overflow = await sheets.evaluateAll((els) => els.map((el) => el.offsetHeight - 1123));
    const text = (await sheets.allInnerTexts()).join(' ').replace(/\s+/g, ' ');

    // App PDF export (html2canvas-pro + jsPDF)
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.getByRole('button', { name: 'تصدير PDF' }).click()]);
    const appPdf = join(OUT, `${sc.name}-app.pdf`);
    await download.saveAs(appPdf);
    const app = pdfInfo(readFileSync(appPdf));

    // Browser print path: print media + CSS @page A4
    await page.emulateMedia({ media: 'print' });
    await page.screenshot({ path: join(OUT, `${sc.name}-print-media.png`), fullPage: true });
    const printBuf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    writeFileSync(join(OUT, `${sc.name}-print.pdf`), printBuf);
    const printed = pdfInfo(printBuf);
    await page.emulateMedia({ media: 'screen' });

    const problems = [];
    if (sc.expectPages && sheetCount !== sc.expectPages) problems.push(`sheets ${sheetCount} ≠ ${sc.expectPages}`);
    if (app.pages !== sheetCount) problems.push(`app PDF pages ${app.pages} ≠ sheets ${sheetCount}`);
    if (printed.pages !== sheetCount) problems.push(`print PDF pages ${printed.pages} ≠ sheets ${sheetCount}`);
    if (JSON.stringify(app.mm) !== '[210,297]') problems.push(`app PDF size ${app.mm}`);
    if (JSON.stringify(printed.mm) !== '[210,297]') problems.push(`print PDF size ${printed.mm}`);
    if (overflow.some((o) => o > 1)) problems.push(`sheet overflow ${overflow.join(',')}`);
    for (const t of sc.expectTotals ?? []) if (!text.includes(t)) problems.push(`missing total ${t}`);
    if (!text.includes('السبت')) problems.push('day name missing');
    if (!text.includes('تاريخ الطباعة') || !text.includes('تاريخ الإغلاق')) problems.push('date labels missing');
    if (sc.rows.length === 0 && sc.blankRows === 0 && !text.includes('لا توجد فواتير')) problems.push('empty state missing');
    for (const r of sc.rows) if (!text.includes(r.invoiceNo)) problems.push(`invoice ${r.invoiceNo} missing`);
    if (errors.length) problems.push(errors.join(' | '));
    results.push({ name: sc.name, sheets: sheetCount, appPdf: app, printPdf: printed, problems });
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${sc.name}: ${sheetCount} sheet(s), app PDF ${app.pages}p ${app.mm}mm, print PDF ${printed.pages}p ${printed.mm}mm${problems.length ? `\n      ${problems.join('; ')}` : ''}`);
  } catch (err) {
    console.log(`FAIL  ${sc.name}\n      ${String(err?.message ?? err).split('\n')[0]}`);
    results.push({ name: sc.name, problems: [String(err)] });
  }
  await context.close();
}
await browser.close();
const failed = results.filter((r) => r.problems.length);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
process.exit(failed.length ? 1 : 0);
