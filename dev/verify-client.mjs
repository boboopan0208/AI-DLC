import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
export const state = new URL(process.env.DLC_VALIDATION ? '../.dlc-local/run/validation/' : '../.dlc-local/run/', import.meta.url);
const defaultLogin = JSON.parse(await readFile(new URL('login.json', state), 'utf8'));
export const login = process.env.DLC_TEST_LOGIN_FILE
  ? JSON.parse(await readFile(process.env.DLC_TEST_LOGIN_FILE, 'utf8')) : defaultLogin;
export const web = process.env.DLC_VALIDATION ? 'http://127.0.0.1:3211' : 'http://127.0.0.1:3210';
const api = process.env.DLC_VALIDATION ? 'http://127.0.0.1:48081/admin-api' : 'http://127.0.0.1:48080/admin-api';

export async function call(route, options = {}) {
  const headers = { connection: 'close', ...options.headers };
  if (options.data) headers['content-type'] = 'application/json';
  return fetch(api + route, {
    method: options.method ?? (options.data || options.body ? 'POST' : 'GET'),
    headers,
    body: options.data ? JSON.stringify(options.data) : options.body,
    signal: AbortSignal.timeout(options.timeout ?? 15000),
  });
}

export async function json(route, options = {}) {
  const response = await call(route, options);
  return { status: response.status, ...await response.json() };
}

export async function tenantId() {
  const tenant = await json(`/system/tenant/get-id-by-name?name=${encodeURIComponent(login.tenant)}`);
  assert.equal(tenant.code, 0);
  assert.ok(tenant.data);
  return String(tenant.data);
}

export async function authorize(username, password, tenant) {
  const reply = await json('/system/auth/login', {
    headers: { 'tenant-id': tenant }, data: { username, password },
  });
  assert.equal(reply.code, 0, `Login failed: ${reply.code}`);
  assert.ok(reply.data.accessToken);
  return { 'tenant-id': tenant, authorization: `Bearer ${reply.data.accessToken}` };
}

export async function openBrowser() {
  const { chromium } = require(process.env.DLC_PLAYWRIGHT_MODULE || 'playwright');
  const workingDirectory = process.cwd();
  try {
    process.chdir(tmpdir());
    return await chromium.launch({ executablePath: process.env.DLC_CHROMIUM_EXECUTABLE });
  } finally {
    process.chdir(workingDirectory);
  }
}

export async function signIn(page, route, account = login) {
  page.setDefaultTimeout(120000);
  await page.goto(web + route, { waitUntil: 'domcontentloaded' });
  const password = page.locator('input[type="password"]').first();
  await password.waitFor();
  if (account.username !== defaultLogin.username) {
    await page.getByPlaceholder(/请输入用户名|Enter your username/i).fill(account.username);
  }
  await password.fill(account.password);
  await page.getByRole('button', { name: /^登\s*录$/ }).click();
  await page.locator('main.dlc-workspace').waitFor();
}
