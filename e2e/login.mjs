/**
 * Login page + route guard QA (real Supabase project from .env.local).
 *   node e2e/login.mjs [screenshotDir]
 * Live sign-in tests run only when a dedicated test account is provided:
 *   IB_TEST_EMAIL=... IB_TEST_PASSWORD=... node e2e/login.mjs
 * Credentials are never printed.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { testAccount } from './lib/session.mjs';

const BASE = process.env.QA_URL ?? 'http://localhost:4173/';
const OUT = process.argv[2] ?? 'e2e/screenshots/login';
mkdirSync(OUT, { recursive: true });
const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));
const account = testAccount();
const TEST_EMAIL = account?.email;
const TEST_PASSWORD = account?.password;

const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push('pass');
    console.log(`PASS  ${name}`);
  } catch (e) {
    results.push('fail');
    console.log(`FAIL  ${name}\n      ${String(e?.message ?? e).split('\n')[0]}`);
  }
};
const skip = (name, why) => {
  results.push('skip');
  console.log(`SKIP  ${name} — ${why}`);
};
const assert = (c, m) => {
  if (!c) throw new Error(m);
};

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const go = async (h) => {
  await page.goto(`${BASE}#${h}`);
  await page.waitForLoadState('networkidle');
};
const loginHeading = () => page.getByRole('heading', { name: 'مرحباً بعودتك' });
const submit = () => page.getByRole('button', { name: /تسجيل الدخول/ });

await check('Unauthenticated visit to a protected page redirects to login (next remembered)', async () => {
  await go('/products');
  await loginHeading().waitFor();
  assert(page.url().includes('#/login?next=%2Fproducts'), `url ${page.url()}`);
  assert((await page.locator('aside[aria-label="التنقل"]').count()) === 0, 'app shell rendered while signed out');
});

await check('Every route is guarded', async () => {
  for (const p of ['/', '/balances', '/incoming', '/movements', '/reports', '/daily-closing', '/settings']) {
    await go(p);
    await loginHeading().waitFor();
    assert(page.url().includes('#/login'), `${p} not redirected`);
  }
});

await check('No public sign-up / register / reset links', async () => {
  const text = await page.locator('body').innerText();
  for (const w of ['إنشاء حساب', 'تسجيل جديد', 'اشترك', 'Sign up', 'Register', 'نسيت كلمة المرور']) assert(!text.includes(w), `found "${w}"`);
});

await check('Developer credit links to salahkhaled.com in a new tab', async () => {
  const link = page.getByRole('link', { name: /^تصميم وتطوير/ });
  assert((await link.count()) === 1, 'credit missing');
  assert((await link.getAttribute('href')) === 'https://www.salahkhaled.com', 'wrong href');
  assert((await link.getAttribute('target')) === '_blank', 'no target _blank');
  assert((await link.getAttribute('rel')) === 'noopener noreferrer', 'wrong rel');
});

await check('Empty submit shows Arabic validation for both fields', async () => {
  await submit().click();
  await page.getByText('يرجى إدخال البريد الإلكتروني.').waitFor();
  await page.getByLabel('البريد الإلكتروني').fill('owner@example.com');
  await submit().click();
  await page.getByText('يرجى إدخال كلمة المرور.').waitFor();
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('name'));
  assert(focused === 'password', `focus on ${focused}`);
});

await check('Password show/hide toggle is accessible', async () => {
  const pw = page.getByLabel('كلمة المرور', { exact: true });
  await pw.fill('abc');
  assert((await pw.getAttribute('type')) === 'password', 'not hidden initially');
  await page.getByRole('button', { name: 'إظهار كلمة المرور' }).click();
  assert((await pw.getAttribute('type')) === 'text', 'not shown');
  await page.getByRole('button', { name: 'إخفاء كلمة المرور' }).click();
  assert((await pw.getAttribute('type')) === 'password', 'not hidden again');
});

await check('Wrong credentials → safe Arabic error from the real Supabase project', async () => {
  await go('/login');
  await page.getByLabel('البريد الإلكتروني').fill(`nobody-${Date.now()}@example.com`);
  await page.getByLabel('كلمة المرور', { exact: true }).fill('wrong-password-123');
  await submit().click();
  const alert = page.getByRole('alert').filter({ hasText: /غير صحيحة|تعذر الاتصال|محاولات كثيرة/ });
  await alert.waitFor({ timeout: 20000 });
  const msg = await alert.innerText();
  assert(/[\u0600-\u06FF]/.test(msg) && !/invalid|error|grant|sql|token/i.test(msg), `unsafe message: ${msg}`);
  console.log(`      message: ${msg.trim()}`);
  await page.screenshot({ path: join(OUT, 'error-invalid-credentials.png') });
  assert(page.url().includes('#/login'), 'left login page');
});

await check('Keyboard: Tab order email → password → toggle → submit, focus visible', async () => {
  await go('/login');
  await page.getByLabel('البريد الإلكتروني').focus();
  const order = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement?.getAttribute('name') || document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent?.trim()));
  }
  assert(order[0] === 'password' && order[1] === 'إظهار كلمة المرور' && order[2] === 'تسجيل الدخول', order.join(' → '));
  await page.screenshot({ path: join(OUT, 'keyboard-focus-submit.png') });
});

await check('Invalid stored session → login page, graceful (no crash)', async () => {
  await go('/login');
  await page.evaluate(() =>
    localStorage.setItem(
      'ib.auth',
      JSON.stringify({ access_token: 'x.y.z', refresh_token: 'invalid-refresh', expires_at: 1, expires_in: 0, token_type: 'bearer', user: { id: '00000000-0000-0000-0000-000000000000' } }),
    ),
  );
  await go('/products');
  await page.reload(); // a hash-only goto does not reload the app
  await loginHeading().waitFor({ timeout: 20000 });
  await page.getByText('انتهت الجلسة، يرجى تسجيل الدخول مجدداً.').waitFor({ timeout: 20000 });
  await page.screenshot({ path: join(OUT, 'session-expired.png') });
  assert((await page.locator('aside[aria-label="التنقل"]').count()) === 0, 'app rendered with invalid session');
  assert((await page.evaluate(() => localStorage.getItem('ib.auth'))) === null, 'dead session not cleared');
});

/* ------------------------------ Responsive ------------------------------ */
const VIEWPORTS = [
  ['mobile-320', 320, 568],
  ['mobile-375', 375, 667],
  ['mobile-390', 390, 844],
  ['mobile-430', 430, 932],
  ['tablet-portrait-768', 768, 1024],
  ['tablet-landscape-1024', 1024, 768],
  ['desktop-1366', 1366, 768],
  ['desktop-1920', 1920, 1080],
];
await page.evaluate(() => localStorage.clear());
for (const [name, width, height] of VIEWPORTS) {
  await check(`Responsive ${name} (${width}×${height})`, async () => {
    await page.setViewportSize({ width, height });
    await go('/login');
    await page.reload();
    await loginHeading().waitFor();
    await page.waitForTimeout(1000); // entrance animation
    const m = await page.evaluate(() => {
      const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
      const logo = [...document.querySelectorAll('img[alt="INFINITY BRIGHT"]')].find((i) => i.getBoundingClientRect().width > 0);
      const lr = logo?.getBoundingClientRect();
      const credit = [...document.querySelectorAll('a')].find((a) => a.href.startsWith('https://www.salahkhaled.com'));
      const cr = credit?.getBoundingClientRect();
      const btn = [...document.querySelectorAll('button[type=submit]')][0]?.getBoundingClientRect();
      const inputs = [...document.querySelectorAll('input')].map((i) => i.getBoundingClientRect());
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        docHeight: document.documentElement.scrollHeight,
        dir: getComputedStyle(document.querySelector('main')).direction,
        font: getComputedStyle(document.querySelector('h1')).fontFamily,
        logo: lr ? { w: lr.width, h: lr.height, natural: logo.naturalWidth / logo.naturalHeight } : null,
        credit: cr ? { top: cr.top, bottom: cr.bottom, left: cr.left, right: cr.right } : null,
        btnBottom: btn?.bottom,
        btnHeight: btn?.height,
        inputsOk: inputs.every((b) => b.left >= 0 && b.right <= window.innerWidth + 0.5 && b.height >= 44),
        hero: r('section')?.height,
      };
    });
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
    assert(m.overflowX <= 0, `horizontal overflow ${m.overflowX}px`);
    assert(m.dir === 'rtl', `direction ${m.dir}`);
    assert(/Cairo/.test(m.font), `font ${m.font}`);
    assert(m.logo && Math.abs(m.logo.w / m.logo.h - m.logo.natural) < 0.02, `logo ratio ${JSON.stringify(m.logo)}`);
    assert(m.credit && m.credit.left >= 0 && m.credit.right <= width, 'credit clipped');
    assert(m.credit.bottom <= m.docHeight, 'credit outside document');
    assert(m.inputsOk, 'inputs clipped or touch target < 44px');
    assert(m.btnHeight >= 44, `button height ${m.btnHeight}`);
    if (width < 768) {
      assert(m.hero <= height * 0.36, `hero too tall: ${m.hero}px of ${height}px`);
      if (height >= 660) assert(m.btnBottom <= height, `login button below the fold (${Math.round(m.btnBottom)} > ${height})`);
    }
    if (width >= 1024) assert(m.docHeight <= height + 1, `desktop page scrolls (${m.docHeight})`);
    console.log(`      hero ${Math.round(m.hero)}px · page ${m.docHeight}px · button bottom ${Math.round(m.btnBottom)}px`);
  });
}

/* ----------------------- Live auth (needs test account) ----------------------- */
if (!TEST_EMAIL || !TEST_PASSWORD) {
  for (const n of ['Valid login → requested page', 'Reload restores session', 'Logout → login', 'Protected URL after logout → login'])
    skip(n, 'no IB_TEST_EMAIL / IB_TEST_PASSWORD provided');
} else {
  await page.setViewportSize({ width: 1366, height: 768 });
  await check('Valid login → requested page', async () => {
    await go('/products');
    await page.getByLabel('البريد الإلكتروني').fill(TEST_EMAIL);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(TEST_PASSWORD);
    await submit().click();
    await page.locator('aside[aria-label="التنقل"]').waitFor({ timeout: 20000 });
    assert(page.url().endsWith('#/products'), `url ${page.url()}`);
  });
  await check('Reload restores session', async () => {
    await page.reload();
    await page.locator('aside[aria-label="التنقل"]').waitFor({ timeout: 20000 });
    await page.screenshot({ path: join(OUT, 'signed-in-dashboard.png') });
  });
  await check('Logout → login', async () => {
    await page.locator('aside[aria-label="التنقل"]').getByRole('button', { name: /خروج/ }).click();
    await loginHeading().waitFor();
    assert(page.url().endsWith('#/login'), `url ${page.url()}`);
    assert((await page.evaluate(() => localStorage.getItem('ib.auth'))) === null, 'session left in storage');
  });
  await check('Protected URL after logout → login', async () => {
    await go('/settings');
    await loginHeading().waitFor();
    assert(page.url().includes('#/login'), `url ${page.url()}`);
  });
}

await check('No uncaught page errors', async () => assert(errors.length === 0, errors.join(' | ')));
await browser.close();
const count = (k) => results.filter((r) => r === k).length;
console.log(`\n${count('pass')} passed, ${count('fail')} failed, ${count('skip')} skipped`);
process.exit(count('fail') ? 1 : 0);
