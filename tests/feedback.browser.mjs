import { createServer } from 'vite';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const stamp = '2026-07-01T12:00:00.000Z';
const session = { token: 'synthetic-only', instructorId: 'fixture-trainer', name: 'Synthetic Trainer', profilePhotoUrl: null, trainerSince: '2026-01-01', createdAt: stamp };
const vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, ws: false }, define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://ack-test.invalid') } });
const { emptyDatabase } = await vite.ssrLoadModule('/src/data/db.ts');
const fixture = emptyDatabase();
let browser;
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch({ headless: true });
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 780 } });
    const reports = [];
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'ack-test.invalid') return route.abort();
      if (url.pathname === '/api/feedback') {
        reports.push(req.postDataJSON());
        if (reports.length === 1) return route.abort();
        if (reports.length === 2) return route.fulfill({ status: 500, json: {} });
        if (reports.length === 3) return route.fulfill({ status: 404, json: { error: 'Not found' } });
        if (reports.length === 4) return route.fulfill({ json: { id: 'wrong' } });
        return route.fulfill({ json: { id: reports.at(-1).id } });
      }
      if (url.pathname.includes('account')) return route.fulfill({ json: session });
      if (width === 390) return route.abort();
      return route.fulfill({ json: { blob: fixture, updatedAt: '1', sharedReports: [] } });
    });
    await context.addInitScript(session => {
      sessionStorage.setItem('ttt:landing-seen', '1');
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(session));
    }, session);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(origin);
    await page.locator('summary').filter({ hasText: 'User Feedback' }).click();
    const form = page.locator('details form').filter({ hasText: 'Send report' });
    await form.locator('select').selectOption('bug');
    await form.locator('textarea').fill('Synthetic fixture');
    if (width === 390) await form.locator('input').check();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (let index = 0; index < 4; index++) {
      await page.getByRole('button', { name: index ? 'Retry report' : 'Send report' }).click();
      await page.getByText(/couldn’t confirm/).waitFor();
      assert.equal(await page.locator('textarea[name=description]').inputValue(), 'Synthetic fixture');
    }
    await page.getByRole('button', { name: 'Retry report' }).click();
    await page.getByText(/Report saved/).waitFor();
    assert.equal(reports.length, 5);
    for (const report of reports) assert.deepEqual(report, {
      id: reports[0].id, kind: 'bug', description: 'Synthetic fixture',
      ...(width === 390 ? { screen: 'recovery' } : {}),
    });
    console.log('Passed', width);
    await context.close();
  }
} finally {
  await browser?.close();
  await vite.close();
}
