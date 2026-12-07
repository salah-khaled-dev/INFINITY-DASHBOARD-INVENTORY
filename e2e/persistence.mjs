/**
 * Persistence & lifecycle QA through the real UI (daily closing + inventory).
 * Uses a persistent browser profile so "close and reopen the application" is a real
 * browser restart. Never touches the user's real browser data.
 *
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   node e2e/persistence.mjs [screenshotDir]        (QA_PROFILE=<dir> to choose the profile folder)
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.QA_URL ?? 'http://localhost:4173/';
const OUT = process.argv[2] ?? 'e2e/screenshots/persistence';
const PROFILE = process.env.QA_PROFILE ?? join(tmpdir(), `ib-persistence-${Date.now()}`);
mkdirSync(OUT, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });
const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}\n      ${String(err?.message ?? err).split('\n')[0]}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

let context;
let page;
const pageErrors = [];
async function launch() {
  context = await chromium.launchPersistentContext(PROFILE, { executablePath, headless: true, viewport: { width: 1440, height: 950 }, locale: 'ar-SA', acceptDownloads: true });
  page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (e) => pageErrors.push(e.message));
}
/** Full application restart: the browser process is closed and started again on the same profile. */
async function restart() {
  await context.close();
  await launch();
}
const go = async (hash) => {
  // Fresh document every time (a hash-only change would keep the previous page state).
  await page.goto('about:blank');
  await page.goto(`${BASE}#${hash}`, { waitUntil: 'domcontentloaded' });
  await page.locator('main h1').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(150);
};
const text = async (locator = page.locator('main')) => (await locator.innerText()).replace(/\s+/g, ' ');
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });

/** Reads a store directly from IndexedDB (verification only). */
const readStore = (dbName, store) =>
  page.evaluate(
    ([dbName, store]) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(store)) return resolve([]);
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => {
            db.close();
            resolve(r.result);
          };
          r.onerror = () => reject(r.error);
        };
        req.onerror = () => reject(req.error);
      }),
    [dbName, store],
  );

const dateKey = (offsetDays) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TODAY = dateKey(0);
const YESTERDAY = dateKey(-1);

const draftRows = () => page.locator('table[data-testid="draft-invoices"] tbody tr');
async function fillRow(i, inv, cust, amount, methodLabel, paid) {
  const r = draftRows().nth(i);
  await r.getByLabel('رقم الفاتورة').fill(inv);
  await r.getByLabel('اسم العميل').fill(cust);
  await r.getByLabel('المبلغ').fill(amount);
  await r.getByLabel('طريقة الدفع').selectOption({ label: methodLabel });
  if (paid !== null) await r.getByLabel('المدفوع').fill(paid);
}
async function finalizeThroughDialog() {
  await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).click();
  const dialog = page.getByRole('dialog', { name: 'اعتماد الإغلاق وإقفال اليوم' });
  await dialog.waitFor();
  return dialog;
}

await launch();

/* =============================== Daily closing =============================== */

await check('Closing 1–2 — enter invoices and save the draft explicitly', async () => {
  await go('/daily-closing');
  await page.getByRole('heading', { name: 'الإغلاق اليومي' }).waitFor();
  await fillRow(0, '5001', 'عميل أ', '1150', 'نقدي', null);
  await fillRow(1, '5002', 'عميل ب', '4600.50', 'شبكة', null);
  await fillRow(2, '5003', 'عميل ج', '3450', 'ذمم', '1000');
  await page.getByRole('button', { name: 'حفظ المسودة' }).click();
  await page.getByText('تم حفظ المسودة على هذا الجهاز').first().waitFor({ timeout: 4000 });
  const status = await text(page.locator('section[aria-label="حالة الإغلاق"]'));
  assert(status.includes('جاهز للاعتماد'), `status: ${status}`);
  await shot('closing-1-draft-ready');
});

await check('Closing 3–4 — draft survives a refresh', async () => {
  await page.reload();
  await page.waitForLoadState('networkidle');
  await draftRows().first().waitFor();
  assert((await draftRows().nth(2).getByLabel('رقم الفاتورة').inputValue()) === '5003', 'draft rows not restored');
  assert((await text()).includes('9,200.50'), 'draft totals not restored');
});

await check('Closing — draft survives closing and reopening the browser', async () => {
  await restart();
  await go('/daily-closing');
  await draftRows().first().waitFor();
  assert((await draftRows().nth(1).getByLabel('المبلغ').inputValue()) === '4600.50', 'draft lost after restart');
  const closings = await readStore('infinity-bright-daily-closing', 'closings');
  assert(closings.length === 0, 'a draft must never be stored as a closing');
});

// A second tab opened on the same draft before finalization (used for the duplicate test).
let staleTab;
await check('Closing 5–6 — confirmation shows the summary; finalization makes the day CLOSED', async () => {
  staleTab = await context.newPage();
  await staleTab.goto(`${BASE}#/daily-closing`);
  await staleTab.waitForLoadState('networkidle');

  const dialog = await finalizeThroughDialog();
  const summary = await text(dialog);
  for (const part of ['عدد الفواتير', '3', '9,200.50', '6,750.50', '2,450.00', 'نقدي', 'شبكة', 'ذمم', 'لن يمكن إضافة أو تعديل فواتير هذا اليوم']) {
    assert(summary.includes(part), `confirmation missing "${part}"`);
  }
  const confirmBtn = dialog.getByRole('button', { name: 'اعتماد وإقفال اليوم نهائيًا' });
  assert(await confirmBtn.isDisabled(), 'final confirmation must require the explicit checkbox');
  await page.screenshot({ path: join(OUT, 'closing-2-confirmation.png') });
  await dialog.getByLabel('راجعت البيانات وأؤكد الاعتماد النهائي لإغلاق هذا اليوم').check();
  await confirmBtn.click();
  await page.locator('[data-testid="closed-view"]').waitFor({ timeout: 5000 });
  const view = await text(page.locator('[data-testid="closed-view"]'));
  assert(view.includes('مغلق') && view.includes('وقت الاعتماد') && view.includes('9,200.50') && view.includes('6,750.50') && view.includes('2,450.00'), `closed view: ${view.slice(0, 300)}`);
  const closings = await readStore('infinity-bright-daily-closing', 'closings');
  assert(closings.length === 1 && closings[0].status === 'CLOSED' && closings[0].date === TODAY, 'closing not stored as CLOSED');
  assert(typeof closings[0].finalizedAt === 'number', 'finalization timestamp missing');
  assert((await readStore('infinity-bright-daily-closing', 'drafts')).length === 0, 'draft should be removed once finalized');
  await shot('closing-3-closed-view');
});

await check('Closing 7–8 — after refresh the day is still CLOSED', async () => {
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.locator('[data-testid="closed-view"]').waitFor({ timeout: 5000 });
  assert((await text(page.locator('[data-testid="closed-view"]'))).includes('مغلق'), 'not closed after reload');
});

await check('Closing 9–10 — adding invoices to the closed day is blocked', async () => {
  await page.getByRole('button', { name: 'بدء إغلاق يوم جديد' }).click();
  const date = page.getByLabel('التاريخ', { exact: true });
  assert((await date.inputValue()) !== TODAY, 'new draft must not default to the closed date');
  await date.fill(TODAY);
  const status = await text(page.locator('section[aria-label="حالة الإغلاق"]'));
  assert(status.includes('مغلق') && status.includes('لا يمكن إضافة أو تعديل فواتير'), `status: ${status}`);
  assert(await page.getByRole('button', { name: 'إضافة صف' }).first().isDisabled(), 'add row must be disabled');
  assert(await draftRows().first().getByLabel('رقم الفاتورة').isDisabled(), 'invoice inputs must be read-only');
  assert((await page.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).count()) === 0, 'finalize must not be offered for a closed date');
  await shot('closing-4-closed-date-locked');
});

await check('Closing 11–12 — duplicate finalization from a stale tab creates no second closing', async () => {
  await staleTab.bringToFront();
  await staleTab.getByRole('button', { name: 'اعتماد الإغلاق وإقفال اليوم' }).click();
  const dialog = staleTab.getByRole('dialog', { name: 'اعتماد الإغلاق وإقفال اليوم' });
  await dialog.waitFor();
  await dialog.getByLabel('راجعت البيانات وأؤكد الاعتماد النهائي لإغلاق هذا اليوم').check();
  await dialog.getByRole('button', { name: 'اعتماد وإقفال اليوم نهائيًا' }).click();
  await staleTab.getByText('لم يتم اعتماد الإغلاق').first().waitFor({ timeout: 5000 });
  const closings = await readStore('infinity-bright-daily-closing', 'closings');
  assert(closings.length === 1, `expected 1 closing, found ${closings.length}`);
  assert(closings[0].totals.totalSales === 920050, 'original closing changed');
  await staleTab.close();
  await page.bringToFront();
});

await check('Closing 13–14 — history keeps each day with its original invoices and figures', async () => {
  await go('/daily-closing');
  await page.getByRole('button', { name: /متابعة مسودة|بدء إغلاق يوم جديد/ }).first().click().catch(() => undefined);
  await page.getByLabel('التاريخ', { exact: true }).fill(YESTERDAY);
  await fillRow(0, '4001', 'عميل أمس', '700', 'تحويل بنكي', null);
  const dialog = await finalizeThroughDialog();
  await dialog.getByLabel('راجعت البيانات وأؤكد الاعتماد النهائي لإغلاق هذا اليوم').check();
  await dialog.getByRole('button', { name: 'اعتماد وإقفال اليوم نهائيًا' }).click();
  await page.locator('[data-testid="closed-view"]').waitFor({ timeout: 5000 });

  const history = page.locator('table[data-testid="closing-history"] tbody tr');
  assert((await history.count()) === 2, 'history should list two closed days');
  await page.getByRole('button', { name: `عرض إغلاق ${TODAY}` }).click();
  const invoices = await text(page.locator('table[data-testid="closed-invoices"]'));
  assert(['5001', '5002', '5003', '1,150.00', '4,600.50', '3,450.00'].every((s) => invoices.includes(s)), `invoices: ${invoices}`);
  assert(!invoices.includes('4001'), 'another day leaked into this closing');
  const head = await text(page.locator('[data-testid="closed-view"] section').first());
  assert(head.includes('9,200.50') && head.includes('6,750.50') && head.includes('2,450.00'), `figures: ${head}`);
  // Picking a date in the history selector opens it too.
  await page.getByLabel('اختر تاريخ الإغلاق').fill(YESTERDAY);
  await page.locator('table[data-testid="closed-invoices"]').getByText('4001').waitFor();
  await shot('closing-5-history');
});

await check('Closing 15 — printing a closed day uses its stored snapshot', async () => {
  await page.getByRole('button', { name: `عرض إغلاق ${TODAY}` }).click();
  await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
  const sheet = page.locator('.ib-a4-sheet').first();
  await sheet.waitFor();
  const doc = await text(sheet);
  assert(doc.includes('مغلق ·') && doc.includes('5001') && doc.includes('9,200.50') && doc.includes('2,450.00'), `A4: ${doc.slice(0, 400)}`);
  await sheet.screenshot({ path: join(OUT, 'closing-6-a4-closed.png') });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.getByRole('button', { name: 'تصدير PDF' }).click()]);
  assert(download.suggestedFilename() === `daily-closing-${TODAY}.pdf`, `pdf name ${download.suggestedFilename()}`);
  await download.saveAs(join(OUT, download.suggestedFilename()));
});

await check('Closing — correcting a closed day requires a reason and shows last edit time + reason', async () => {
  await go(`/daily-closing?date=${TODAY}`);
  await page.getByRole('button', { name: 'تعديل الإغلاق' }).click();
  const rows = page.locator('table[data-testid="amend-invoices"] tbody tr');
  await rows.nth(1).getByLabel('المبلغ').fill('4000');
  await rows.nth(1).getByLabel('المدفوع').fill('4000');
  await page.getByRole('button', { name: 'حفظ التعديل' }).click();
  await page.getByText('اكتب سبب التعديل').first().waitFor({ timeout: 3000 });
  assert((await readStore('infinity-bright-daily-closing', 'closings')).find((c) => c.date === TODAY).totals.totalSales === 920050, 'saved without a reason');
  await page.getByLabel('سبب التعديل').fill('تصحيح مبلغ فاتورة 5002 بعد مراجعة الإيصال');
  await page.getByRole('button', { name: 'حفظ التعديل' }).click();
  const summary = await text(page.locator('[data-testid="amend-summary"]'));
  assert(summary.includes('9,200.50') && summary.includes('8,600.00'), `before/after: ${summary}`);
  await page.screenshot({ path: join(OUT, 'closing-7-amend-confirm.png') });
  await page.getByRole('button', { name: 'حفظ التعديل نهائيًا' }).click();
  await page.locator('[data-testid="last-modified"]').waitFor({ timeout: 5000 });
  await page.reload();
  await page.locator('[data-testid="last-modified"]').waitFor({ timeout: 8000 });
  const last = await text(page.locator('[data-testid="last-modified"]'));
  assert(last.includes('آخر تعديل') && last.includes('تصحيح مبلغ فاتورة 5002') && last.includes('عدد التعديلات: 1'), `last modified: ${last}`);
  const log = await text(page.locator('[data-testid="amendment-log"]'));
  assert(log.includes('9,200.50 ← 8,600.00'), `log: ${log}`);
  const stored = (await readStore('infinity-bright-daily-closing', 'closings')).find((c) => c.date === TODAY);
  assert(stored.status === 'CLOSED' && stored.totals.totalSales === 860000 && stored.amendments.length === 1 && stored.amendments[0].previous.totals.totalSales === 920050, 'amendment not stored correctly');
  await page.getByRole('button', { name: 'معاينة A4 والطباعة' }).click();
  const doc = await text(page.locator('.ib-a4-sheet').first());
  assert(doc.includes('آخر تعديل') && doc.includes('8,600.00'), 'print does not show the correction');
  await shot('closing-8-amended');
});

/* ================================= Inventory ================================= */

const moveCount = async () => (await readStore('infinity-bright-inventory', 'movements')).length;
async function openOperation(type, product) {
  await go(`/${type}?product=${product}`);
}
const submitLabel = { incoming: 'حفظ الوارد', outgoing: 'حفظ الخارج', waste: 'حفظ الهالك' };
async function review(type) {
  await page.getByRole('button', { name: submitLabel[type] }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'اعتماد الحركة' }).waitFor();
  return dialog;
}
async function post(type) {
  const dialog = await review(type);
  await dialog.getByRole('button', { name: 'اعتماد الحركة' }).click();
  await page.locator('div[role="status"].rounded-lg').first().waitFor({ timeout: 5000 });
  return text(page.locator('div[role="status"].rounded-lg').first());
}
const balanceRow = async (name) => text(page.locator('tr', { hasText: name }).first());

await check('Inventory 1 — inbound (1.5 rolls) is reviewed, then posted', async () => {
  await openOperation('incoming', 'ppf-glossy');
  await page.getByRole('radio', { name: 'باللفة' }).click();
  await page.getByLabel('عدد اللفات', { exact: true }).fill('1.5');
  const draftState = await text(page.locator('[data-testid="movement-draft-state"]'));
  assert(draftState.includes('مسودة حركة'), `draft state: ${draftState}`);
  const before = await moveCount();
  const dialog = await review('incoming');
  const r = await text(dialog);
  assert(r.includes('PPF لامع') && r.includes('22.5 م') && r.includes('لفة كاملة + 7.5 م'), `review: ${r}`);
  assert((await moveCount()) === before, 'the review step must not post anything');
  await page.screenshot({ path: join(OUT, 'inventory-1-review.png') });
  await dialog.getByRole('button', { name: 'اعتماد الحركة' }).click();
  const receipt = await text(page.locator('div[role="status"].rounded-lg').first());
  assert(receipt.includes('حركة معتمدة') && receipt.includes('لفة كاملة + 7.5 م'), `receipt: ${receipt}`);
  assert((await moveCount()) === before + 1, 'movement not stored');
});

await check('Inventory 2 — persisted after refresh', async () => {
  await page.reload();
  await go('/balances');
  assert((await balanceRow('PPF لامع')).includes('22.5'), 'glossy balance lost after reload');
});

await check('Inventory 3–4 — outbound reduces stock correctly', async () => {
  await openOperation('outgoing', 'ppf-glossy');
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('5');
  const receipt = await post('outgoing');
  assert(receipt.includes('لفة كاملة + 2.5 م'), `receipt: ${receipt}`); // 17.5 m with 15 m rolls
});

await check('Inventory 5–6 — outbound above stock is rejected and stock unchanged', async () => {
  const before = await moveCount();
  await openOperation('outgoing', 'ppf-glossy');
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('30');
  await page.getByText('أكبر من الرصيد المتاح').first().waitFor({ timeout: 3000 });
  const state = await text(page.locator('[data-testid="movement-draft-state"]'));
  assert(state.includes('حركة مرفوضة'), `state: ${state}`);
  assert(await page.getByRole('button', { name: 'حفظ الخارج' }).isDisabled(), 'save must be disabled');
  await page.getByRole('button', { name: 'حفظ الخارج' }).click({ force: true }).catch(() => undefined);
  assert((await page.getByRole('button', { name: 'اعتماد الحركة' }).count()) === 0, 'review must not open for a rejected movement');
  assert((await moveCount()) === before, 'rejected movement was stored');
  await shot('inventory-2-rejected');
  await go('/balances');
  assert((await balanceRow('PPF لامع')).includes('17.5'), 'stock changed after rejection');
});

await check('Inventory 7–9 — waste with every reason reduces stock exactly once; "أخرى" needs notes', async () => {
  const reasons = ['قص خاطئ', 'تلف المادة', 'عيب في المادة', 'أخرى'];
  for (const reason of reasons) {
    await openOperation('waste', 'ppf-glossy');
    await page.getByLabel('الكمية (متر)', { exact: true }).fill('1');
    await page.getByLabel(reason, { exact: true }).check();
    if (reason === 'أخرى') {
      await page.getByRole('button', { name: 'حفظ الهالك' }).click();
      await page.getByText('اكتب وصفًا لسبب الهالك').first().waitFor({ timeout: 3000 });
      assert((await page.getByRole('button', { name: 'اعتماد الحركة' }).count()) === 0, '"أخرى" without notes must not reach review');
      await page.getByLabel('وصف السبب').fill('تلف أثناء النقل');
    }
    await post('waste');
  }
  await go('/balances');
  assert((await balanceRow('PPF لامع')).includes('13.5'), `after 4 × 1 m waste: ${await balanceRow('PPF لامع')}`);
  const wastes = (await readStore('infinity-bright-inventory', 'movements')).filter((m) => m.type === 'waste');
  assert(wastes.length === 4, `waste count ${wastes.length}`);
  assert(wastes.every((w) => w.status === 'posted' && typeof w.balanceBefore === 'number' && w.balanceAfter === w.balanceBefore - 1000), 'waste before/after not stored');
  assert(wastes.some((w) => w.wasteReason === 'other' && w.reasonText === 'تلف أثناء النقل'), 'other notes missing');
});

await check('Inventory 10–11 — double-click on confirm posts once', async () => {
  const before = await moveCount();
  await openOperation('incoming', 'ppf-colored');
  await page.getByLabel('الكمية (متر)', { exact: true }).fill('7.5');
  const dialog = await review('incoming');
  await dialog.getByRole('button', { name: 'اعتماد الحركة' }).dblclick();
  await page.locator('div[role="status"].rounded-lg').first().waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  assert((await moveCount()) === before + 1, `expected one new movement, got ${(await moveCount()) - before}`);
  await go('/balances');
  assert((await balanceRow('PPF ألوان')).includes('7.5'), `colored: ${await balanceRow('PPF ألوان')}`);
});

await check('Inventory 12–13 — history: no edit/delete, statuses, reasons and before → after', async () => {
  await go('/movements?product=ppf-glossy');
  const list = await text(page.locator('main section ul').first());
  assert(list.includes('حركة معتمدة'), 'status missing');
  assert(list.includes('17.5 م ← 16.5 م') || (await text()).includes('17.5 م ← 16.5 م'), 'before → after missing');
  const all = await text();
  for (const r of ['قص خاطئ', 'تلف المادة', 'عيب في المادة', 'تلف أثناء النقل']) assert(all.includes(r), `reason ${r} missing`);
  assert((await page.getByRole('button', { name: /حذف|تعديل/ }).count()) === 0, 'history must not offer edit or delete');
  await shot('inventory-3-history');
});

await check('Inventory 14 — everything is still there after closing and reopening the browser', async () => {
  const beforeMoves = await moveCount();
  await restart();
  await go('/balances');
  assert((await moveCount()) === beforeMoves, 'movements lost after restart');
  assert((await balanceRow('PPF لامع')).includes('13.5') && (await balanceRow('PPF ألوان')).includes('7.5'), 'balances changed after restart');
  await go('/daily-closing');
  await page.locator('table[data-testid="closing-history"]').waitFor();
  assert((await page.locator('table[data-testid="closing-history"] tbody tr').count()) === 2, 'closings lost after restart');
});

/* ============================== Backup / restore ============================= */

let backupPath;
await check('Backup includes closings and movements', async () => {
  await go('/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تنزيل نسخة احتياطية' }).click()]);
  backupPath = join(OUT, 'backup-v2.json');
  await download.saveAs(backupPath);
  const file = JSON.parse(readFileSync(backupPath, 'utf8'));
  assert(file.version === 2, `version ${file.version}`);
  assert(file.dailyClosing.closings.length === 2, 'closings missing from backup');
  assert(file.data.movements.length === (await moveCount()), 'movements missing from backup');
  await shot('settings-backup');
});

await check('Restore on a fresh device brings back closings and stock', async () => {
  const fresh = await context.browser()?.newContext?.() ?? null;
  // Persistent contexts have no browser handle: use a separate headless browser for the "new device".
  const other = fresh ? null : await chromium.launch({ executablePath, headless: true });
  const ctx = fresh ?? (await other.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true }));
  const p = await ctx.newPage();
  await p.goto(`${BASE}#/settings`);
  await p.waitForLoadState('networkidle');
  await p.locator('#restore-file').setInputFiles(backupPath);
  await p.getByLabel('أفهم أن البيانات الحالية ستُستبدل بالكامل').check();
  await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'استبدال البيانات' }).click()]);
  await p.getByText('تمت استعادة البيانات').first().waitFor({ timeout: 8000 });
  await p.goto(`${BASE}#/daily-closing?date=${TODAY}`);
  await p.waitForLoadState('networkidle');
  await p.locator('[data-testid="closed-view"]').waitFor({ timeout: 5000 });
  assert((await p.locator('table[data-testid="closing-history"] tbody tr').count()) === 2, 'restored closings missing');
  await p.goto(`${BASE}#/balances`);
  await p.waitForLoadState('networkidle');
  assert((await p.locator('tr', { hasText: 'PPF لامع' }).first().innerText()).includes('13.5'), 'restored stock wrong');
  await ctx.close();
  if (other) await other.close();
});

/* ========================== Existing data (migration) ======================== */

await check('Existing v1 data (old draft, old movements) opens unchanged after the update', async () => {
  const other = await chromium.launch({ executablePath, headless: true });
  const ctx = await other.newContext({ viewport: { width: 1440, height: 950 } });
  const p = await ctx.newPage();
  await p.goto(`${BASE}#/`);
  await p.waitForLoadState('networkidle');
  // Remove what the app just created and write data exactly as the previous version stored it.
  await p.evaluate(async () => {
    const del = (name) => new Promise((res) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => res(null); });
    await del('infinity-bright-daily-closing');
    await del('infinity-bright-inventory');
    const open = (name, version, stores, data) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open(name, version);
        req.onupgradeneeded = () => {
          for (const [s, idx] of stores) {
            const os = req.result.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' });
            if (idx) os.createIndex(idx, idx);
          }
        };
        req.onsuccess = () => {
          const tx = req.result.transaction(Object.keys(data), 'readwrite');
          for (const [s, rows] of Object.entries(data)) for (const row of rows) tx.objectStore(s).put(row);
          tx.oncomplete = () => { req.result.close(); resolve(null); };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    await open('infinity-bright-daily-closing', 1, [['drafts']], {
      drafts: [{ id: 'current', date: '2026-12-01', managerName: 'قديم', blankRows: 0, rows: [{ id: 'r1', invoiceNo: '9001', customer: 'عميل قديم', mobile: '', description: '', amount: '300', method: 'cash', paid: '300' }], updatedAt: 1, layoutVersion: 2 }],
    });
    await open('infinity-bright-inventory', 1, [['units'], ['categories'], ['products'], ['movements', 'productId'], ['meta']], {
      movements: [{ id: 'legacy-1', productId: 'ppf-glossy', type: 'incoming', quantity: 15000, entry: { method: 'base' }, occurredAt: Date.now() - 86400000, recordedAt: Date.now() - 86400000, wasteReason: null, reasonText: '', notes: 'قديم', correctsMovementId: null }],
    });
  });
  await p.goto(`${BASE}#/daily-closing`);
  await p.reload();
  await p.waitForLoadState('networkidle');
  await p.locator('table[data-testid="draft-invoices"] tbody tr').first().waitFor();
  assert((await p.locator('table[data-testid="draft-invoices"] tbody tr').first().getByLabel('رقم الفاتورة').inputValue()) === '9001', 'old draft not loaded');
  // The old draft can be edited (saved with a revision) and finalized.
  await p.locator('table[data-testid="draft-invoices"] tbody tr').first().getByLabel('اسم العميل').fill('عميل قديم معدل');
  await p.getByRole('button', { name: 'حفظ المسودة' }).click();
  await p.getByText('تم حفظ المسودة على هذا الجهاز').first().waitFor({ timeout: 4000 });
  await p.goto(`${BASE}#/movements`);
  await p.waitForLoadState('networkidle');
  const list = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
  assert(list.includes('حركة معتمدة') && list.includes('قديم'), 'legacy movement not shown as posted');
  const stored = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('infinity-bright-inventory'); r.onsuccess = () => { const g = r.result.transaction('movements').objectStore('movements').get('legacy-1'); g.onsuccess = () => res(g.result); }; }));
  assert(stored && stored.quantity === 15000 && stored.status === undefined, 'legacy record must be kept as stored (read as posted, not rewritten)');
  await ctx.close();
  await other.close();
});

/* ============================ Screens at other sizes ========================== */

await check('Closing screens: no horizontal overflow at 390px and 768px', async () => {
  if (page.isClosed()) page = await context.newPage();
  const offenders = [];
  for (const [w, h] of [[390, 844], [768, 1024]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const r of ['/daily-closing', `/daily-closing?date=${TODAY}`, '/movements']) {
      await go(r);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) offenders.push(`${r}@${w} (+${overflow})`);
      await page.screenshot({ path: join(OUT, `${r.replace(/[/?=]/g, '_')}-${w}.png`), fullPage: true });
    }
  }
  assert(offenders.length === 0, offenders.join(', '));
});

await check('No uncaught page errors', async () => {
  assert(pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
});

await context.close();
try {
  rmSync(PROFILE, { recursive: true, force: true });
} catch {
  // the browser may still hold the profile for a moment; it is a temp folder
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
