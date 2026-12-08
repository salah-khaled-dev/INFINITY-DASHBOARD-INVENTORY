// Horizontal-overflow probe for phone widths: login page (signed out) and every app route (signed in).
// Usage: node e2e/overflow-check.mjs [outDir]   (needs the preview on BASE and .env.test.local)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, executablePath, testAccount } from './lib/session.mjs';

const OUT = process.argv[2] ?? 'test-artifacts/overflow';
mkdirSync(OUT, { recursive: true });
const WIDTHS = [320, 360, 375, 390, 414, 430];
const ROUTES = ['/', '/balances', '/products', '/movements', '/reports', '/incoming', '/outgoing', '/waste', '/daily-closing', '/settings'];

const probe = () => {
  const vw = document.documentElement.clientWidth;
  const wide = [...document.querySelectorAll('body *')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' && cs.visibility === 'hidden') return false;
      return r.right > vw + 1 || r.left < -1;
    })
    // keep the outermost offenders only
    .filter((el, _, all) => !all.some((o) => o !== el && o.contains(el)))
    .slice(0, 8)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return `${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 4).join('.')} [${Math.round(r.left)}→${Math.round(r.right)}]`;
    });
  return { vw, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth, wide };
};

const browser = await chromium.launch({ executablePath, headless: true });
let failures = 0;
async function run(label, page, path) {
  await page.goto(`${BASE}#${path}`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const m = await page.evaluate(probe);
  const scrollable = await page.evaluate(() => {
    window.scrollTo(400, window.scrollY);
    const x = window.scrollX;
    window.scrollTo(0, window.scrollY);
    return x;
  });
  const bad = m.scrollW > m.vw || scrollable > 0;
  if (bad) failures += 1;
  console.log(`${bad ? 'FAIL' : 'PASS'}  ${label} ${path}  scrollW=${m.scrollW} vw=${m.vw} scrollX=${scrollable}${m.wide.length ? `  outside: ${m.wide.join(' | ')}` : ''}`);
  await page.screenshot({ path: join(OUT, `${label}${path.replace(/\//g, '_')}.png`) });
}

for (const w of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar' });
  const page = await ctx.newPage();
  await run(`${w}-signedout`, page, '/login');
  await ctx.close();
}
const account = testAccount();
if (account) {
  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar' });
    const page = await ctx.newPage();
    // the desktop sidebar is hidden on phones, so wait for the main area instead of signIn()'s sidebar
    await page.goto(`${BASE}#/login`);
    await page.getByLabel('البريد الإلكتروني').fill(account.email);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: /تسجيل الدخول/ }).click();
    await page.locator('main').waitFor({ timeout: 20000 });
    for (const r of ROUTES) await run(`${w}`, page, r);
    await ctx.close();
  }
} else console.log('SKIP  signed-in routes: no .env.test.local account');
await browser.close();
console.log(failures ? `${failures} overflow problem(s)` : 'no horizontal overflow');
process.exit(failures ? 1 : 0);
