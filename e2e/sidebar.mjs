/**
 * Visual QA for the navigation: expanded, active, hover, collapsed + tooltip,
 * quick jump (Ctrl+K), keyboard focus, tablet and mobile drawer.
 * Signs in with the test account first (IB_TEST_EMAIL / IB_TEST_PASSWORD, env or .env.test.local).
 *   node e2e/sidebar.mjs [screenshotDir]
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, executablePath, requireAccount, signIn } from './lib/session.mjs';

const OUT = process.argv[2] ?? 'e2e/screenshots';
mkdirSync(OUT, { recursive: true });
const account = requireAccount('sidebar.mjs');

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

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const go = async (h) => {
  await page.goto(`${BASE}#${h}`);
  await page.waitForLoadState('networkidle');
};
const aside = () => page.locator('aside[aria-label="التنقل"]');

await signIn(page, account);
await go('/');
await check('Expanded sidebar: all destinations present, no inner scroll at 900px', async () => {
  for (const label of ['لوحة التحكم', 'أرصدة المخزون', 'الأصناف', 'سجل الحركات', 'التقارير', 'تسجيل وارد', 'تسجيل خارج', 'تسجيل هالك', 'الإغلاق اليومي', 'الإعدادات']) {
    assert((await aside().getByRole('link', { name: label }).count()) === 1, `missing ${label}`);
  }
  const nav = aside().locator('nav');
  const scroll = await nav.evaluate((el) => el.scrollHeight - el.clientHeight);
  assert(scroll <= 0, `nav scrolls by ${scroll}px`);
  await aside().screenshot({ path: join(OUT, 'sidebar-expanded-dashboard.png') });
});

await check('Active state on an operation tile', async () => {
  await go('/incoming');
  const tile = aside().getByRole('link', { name: 'تسجيل وارد' });
  assert((await tile.getAttribute('aria-current')) === 'page', 'aria-current missing');
  await aside().getByRole('link', { name: 'التقارير' }).hover();
  await aside().screenshot({ path: join(OUT, 'sidebar-incoming-active-hover-reports.png') });
});

await check('Keyboard focus ring is visible', async () => {
  await go('/');
  await page.locator('body').click({ position: { x: 700, y: 400 } });
  await aside().getByRole('link', { name: 'الأصناف' }).focus();
  await page.keyboard.press('Tab');
  await aside().screenshot({ path: join(OUT, 'sidebar-keyboard-focus.png') });
});

await check('Quick jump: Ctrl+K, filter, Enter navigates', async () => {
  await go('/');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'انتقال سريع' });
  await dialog.waitFor();
  await page.keyboard.type('هالك');
  await page.screenshot({ path: join(OUT, 'command-palette.png') });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.hash.startsWith('#/waste'));
  await dialog.waitFor({ state: 'detached' });
  // Arabic normalisation: "الاصناف" without hamza finds "الأصناف"
  await page.keyboard.press('Control+k');
  await dialog.waitFor();
  await page.keyboard.type('الاصناف');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.hash.startsWith('#/products'));
});

await check('Collapsed mode: 64px rail, tooltip on hover, expand again', async () => {
  await go('/balances');
  await aside().getByRole('button', { name: 'طي القائمة' }).click();
  await page.waitForTimeout(300);
  const width = await aside().evaluate((el) => el.getBoundingClientRect().width);
  assert(Math.round(width) === 64, `collapsed width ${width}`);
  await aside().getByRole('link', { name: 'سجل الحركات' }).hover();
  await page.waitForTimeout(250);
  const tip = aside().getByRole('tooltip', { name: 'سجل الحركات' });
  assert(await tip.isVisible(), 'tooltip not visible');
  await page.screenshot({ path: join(OUT, 'sidebar-collapsed-tooltip.png'), clip: { x: 1100, y: 0, width: 340, height: 900 } });
  await aside().getByRole('button', { name: 'توسيع القائمة' }).click();
  await page.waitForTimeout(300);
  const w2 = await aside().evaluate((el) => el.getBoundingClientRect().width);
  assert(Math.round(w2) === 248, `expanded width ${w2}`);
});

await check('Backup status turns current after a backup', async () => {
  await go('/settings');
  // The "last backup" time is per browser; this context is fresh, so there is none yet.
  const before = await aside().getByRole('link', { name: /محفوظ سحابيًا/ }).innerText();
  assert(before.includes('لا توجد نسخة'), `before: ${before}`);
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تنزيل نسخة احتياطية' }).click()]);
  await page.waitForTimeout(300);
  const after = await aside().getByRole('link', { name: /محفوظ سحابيًا/ }).innerText();
  assert(after.includes('اليوم'), `after: ${after}`);
  await aside().screenshot({ path: join(OUT, 'sidebar-settings-after-backup.png') });
});

await check('Tablet 1024: sidebar visible, content not overflowing', async () => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await go('/');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 1, `overflow ${overflow}`);
  await page.screenshot({ path: join(OUT, 'tablet-1024.png') });
});

await check('Mobile 390: drawer uses the same navigation and closes on navigate', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/');
  await page.getByRole('button', { name: 'فتح القائمة' }).click();
  const drawer = page.getByRole('dialog', { name: 'القائمة' });
  await drawer.waitFor();
  await page.screenshot({ path: join(OUT, 'mobile-drawer.png') });
  await drawer.getByRole('link', { name: 'التقارير' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/reports'));
  assert((await drawer.count()) === 0, 'drawer did not close');
});

await check('No uncaught errors', async () => assert(errors.length === 0, errors.join(' | ')));
await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
