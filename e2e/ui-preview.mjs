/**
 * Visual preview WITHOUT a real account or database: a fake local session + fixture rows are served
 * by intercepting the Supabase requests inside the browser. Nothing reaches the real project.
 * Used for screenshots of UI changes (sidebar, product drawer, scrollbars).
 *
 *   npx vite --port 4190 --strictPort      (dev server)
 *   QA_URL=http://localhost:4190/ node e2e/ui-preview.mjs [screenshotDir]
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, executablePath } from './lib/session.mjs';

const OUT = process.argv[2] ?? 'e2e/screenshots/ui-preview';
mkdirSync(OUT, { recursive: true });

const now = new Date().toISOString();
const unit = (code, name, symbol, frac) => ({ id: crypto.randomUUID(), code, name, symbol, allows_fraction: frac, built_in: true, created_at: now, updated_at: now });
const FIXTURES = {
  units: [unit('meter', 'متر', 'م', true), unit('liter', 'لتر', 'لتر', true), unit('bottle', 'عبوة', 'عبوة', false), unit('piece', 'قطعة', 'قطعة', false), unit('kilogram', 'كيلوجرام', 'كجم', true), unit('box', 'كرتون', 'كرتون', false)],
  categories: process.env.EMPTY_CATALOG === '1' ? [] : [{ id: crypto.randomUUID(), name: 'أفلام الحماية PPF', sort_order: 1, created_at: now, updated_at: now }],
};

const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'owner@example.com', app_metadata: {}, user_metadata: {}, created_at: now };
const session = { access_token: 'preview', refresh_token: 'preview', token_type: 'bearer', expires_in: 3600 * 24, expires_at: Math.floor(Date.now() / 1000) + 3600 * 24, user };

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'ar-SA' });
await context.addInitScript((s) => localStorage.setItem('ib.auth', JSON.stringify(s)), session);
await context.route('**/auth/v1/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user) }));
await context.route('**/rest/v1/**', (route) => {
  const url = new URL(route.request().url());
  const table = url.pathname.split('/').pop();
  const rows = FIXTURES[table] ?? [];
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
});

const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`${BASE}#/products`);
await page.locator('aside[aria-label="التنقل"]').waitFor({ timeout: 20000 });
await page.waitForTimeout(600);
await page.locator('aside[aria-label="التنقل"]').screenshot({ path: join(OUT, 'sidebar.png') });

await page.getByRole('button', { name: 'إضافة صنف' }).first().click();
const drawer = page.getByRole('dialog', { name: 'إضافة صنف' });
await drawer.waitFor();
await page.waitForTimeout(300);
await page.screenshot({ path: join(OUT, 'drawer-empty.png') });

await drawer.getByLabel('اسم الصنف').fill('PPF لامع');
await drawer.getByRole('radio', { name: 'طول ثابت' }).click();
await drawer.getByLabel('طول اللفة القياسي').fill('15');
await drawer.getByLabel('الحد الأدنى للتنبيه').fill('5');
await drawer.getByText('إدخال رصيد افتتاحي').click();
await page.waitForTimeout(200);
await page.screenshot({ path: join(OUT, 'drawer-filled.png') });
const body = drawer.locator('div.overflow-y-auto').first();
await body.evaluate((el) => el.scrollTo(0, el.scrollHeight));
await page.waitForTimeout(200);
await page.screenshot({ path: join(OUT, 'drawer-scrolled.png') });

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(300);
await page.screenshot({ path: join(OUT, 'drawer-mobile.png') });

await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1440, height: 950 });
await page.locator('aside[aria-label="التنقل"]').getByRole('button', { name: 'طي القائمة' }).click();
await page.waitForTimeout(350);
await page.locator('aside[aria-label="التنقل"]').screenshot({ path: join(OUT, 'sidebar-collapsed.png') });

await browser.close();
console.log(errors.length ? `page errors: ${errors.join(' | ')}` : 'no page errors');
