/**
 * Shared helpers for the e2e scripts: browser path, test-account credentials and sign-in.
 * Credentials come from the environment (IB_TEST_EMAIL / IB_TEST_PASSWORD) or from the
 * git-ignored file .env.test.local. They are NEVER printed or written to screenshots/logs.
 */
import { existsSync, readFileSync } from 'node:fs';

export const BASE = process.env.QA_URL ?? 'http://localhost:4173/';

export const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** Returns { email, password } or null when no test account is configured. */
export function testAccount(prefix = 'IB_TEST') {
  const file = readEnvFile('.env.test.local');
  const email = process.env[`${prefix}_EMAIL`] ?? file[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`] ?? file[`${prefix}_PASSWORD`];
  return email && password ? { email, password } : null;
}

/** Signs in through the real login form and waits for the app shell. */
export async function signIn(page, account, hash = '/') {
  await page.goto(`${BASE}#/login?next=${encodeURIComponent(hash)}`);
  await page.getByRole('heading', { name: 'مرحباً بعودتك' }).waitFor({ timeout: 20000 });
  await page.getByLabel('البريد الإلكتروني').fill(account.email);
  await page.getByLabel('كلمة المرور', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: /تسجيل الدخول/ }).click();
  await page.locator('aside[aria-label="التنقل"]').waitFor({ timeout: 20000 });
}

/** Exits with a clear message when the live tests cannot run (no credentials). */
export function requireAccount(scriptName) {
  const account = testAccount();
  if (!account) {
    console.log(`SKIP  ${scriptName}: no test account. Set IB_TEST_EMAIL / IB_TEST_PASSWORD (env or .env.test.local).`);
    process.exit(0);
  }
  return account;
}
