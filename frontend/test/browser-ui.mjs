// Run against a local frontend with synthetic intercepted API responses only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.UI_TEST_URL || 'http://127.0.0.1:4179';
assert.equal(new URL(base).hostname, '127.0.0.1', 'Use a loopback frontend only');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const failures = [];
try {
  for (const role of process.env.UI_TEST_ROLES?.split(',') || ['student', 'admin', 'coordinator', 'instructor']) {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', error => console.error(role + ' page error: ' + error.message));
    page.on('console', message => { if (message.type() === 'error') console.error(role + ' console: ' + message.text().slice(0, 300)); });
    const user = { id: 'synthetic-' + role, name: 'Test ' + role, email: role + '@example.test', role, component: 'CWTS', coordinatorScope: 'CWTS', studentProfile: { studentNumber: 'TEST-1' }, data: { generalEducationComplete: true, preferredComponent: 'CWTS', examTaken: true, municipalities: ['Naval'] } };
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const path = url.pathname.slice(4);
      let body = [];
      if (path === '/auth/me' || path === '/nstp/students/me') body = { success: true, data: user };
      else if (path.endsWith('/progress')) body = { success: true, data: { progress: [], attempts: [] } };
      else if (path.includes('/grades') || path.includes('/grade-roster')) body = { success: true, data: [], meta: { page: Number(url.searchParams.get('page') || 1), total: 0, totalPages: 1 } };
      else if (path === '/nstp/admin/coordinators') body = { success: true, data: { items: [], pagination: { total: 0, pages: 1 } } };
      else if (path.endsWith('/modules') || path.endsWith('/assessments')) body = [];
      else if (path.includes('/coordinators/') || path.includes('/instructors/')) body = { success: true, data: [] };
      else if (path.includes('/capacity')) body = { success: true, data: {} };
      await route.fulfill({ json: body });
    });
    try {
      await page.goto(base);
      const opener = page.getByRole('button', { name: /open.*navigation/i }).first();
      await opener.waitFor({ timeout: 20000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, role + ': horizontal overflow');
      const nav = page.getByRole('navigation', { name: /portal navigation/i });
      assert.equal(await nav.count(), 0, role + ': closed drawer must not be accessible');
      await opener.click();
      const drawer = page.getByRole('dialog', { name: /portal navigation/i });
      await drawer.waitFor();
      assert.equal(await drawer.evaluate(el => el.contains(document.activeElement)), true, role + ': drawer focus');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await drawer.evaluate(el => el.contains(document.activeElement)), true, role + ': trapped focus');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert.equal(await opener.evaluate(el => el === document.activeElement), true, role + ': focus returned');
      await page.setViewportSize({ width: 768, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, role + ': tablet overflow');
      await page.setViewportSize({ width: 1280, height: 800 });
      await nav.waitFor();
      assert.equal(await nav.locator('[aria-current="page"]').count(), 1, role + ': current page');
      await nav.getByRole('button').first().focus();
      await page.waitForTimeout(350);
      assert.ok(await nav.evaluate(el => el.closest('aside').getBoundingClientRect().width > 200), role + ': keyboard expands sidebar');
      console.log('PASS ' + role + ': mobile drawer, focus, desktop navigation');
    } catch (error) { failures.push(role + ': ' + error.message); console.error(failures.at(-1)); console.error((await page.locator('body').innerText()).slice(0, 700)); }
    finally { await context.close(); }
  }
  const loginContext = await browser.newContext({ viewport: { width: 360, height: 700 }, serviceWorkers: 'block' });
  try {
    const page = await loginContext.newPage();
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname.endsWith('/auth/me')) return route.fulfill({ status: 401, json: { success: false, error: 'Authentication required' } });
      return route.fulfill({ json: { success: true, data: [] } });
    });
    await page.goto(base);
    const login = page.getByRole('button', { name: 'Login', exact: true }).first();
    await login.click({ timeout: 20000 });
    const dialog = page.getByRole('dialog', { name: 'Sign in to your account' });
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
    await dialog.getByLabel('Password', { exact: false }).filter({ hasNot: page.locator('button') }).first().fill('synthetic-test-password');
    const password = dialog.locator('input[autocomplete="current-password"]');
    assert.equal(await password.getAttribute('type'), 'password');
    await dialog.getByRole('button', { name: 'Show password', exact: true }).click();
    assert.equal(await password.getAttribute('type'), 'text');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await login.evaluate(el => el === document.activeElement), true);
    console.log('PASS login: modal focus, password visibility, Escape and focus restoration');
  } finally { await loginContext.close(); }
} finally { await browser.close(); }
assert.deepEqual(failures, []);
