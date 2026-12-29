import { createServer } from 'vite';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const stamp = '2026-07-01T12:00:00.000Z';
const session = { token: 'synthetic-only', instructorId: 'fixture-trainer', name: 'Synthetic Trainer', profilePhotoUrl: null, trainerSince: '2026-01-01', createdAt: stamp };
const vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, ws: false }, define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://ack-test.invalid') } });
const { emptyDatabase } = await vite.ssrLoadModule('/src/data/db.ts');
const fixture = emptyDatabase();
fixture.folders = [{ id: 'folder', name: 'Synthetic dogs', parentFolderId: null, sortOrder: 0, createdDate: stamp, updatedDate: stamp }];
fixture.dogs = [{ id: 'dog-1', name: 'Wisdom', folderId: 'folder', currentPhase: 'Phase 4', sortOrder: 0, profilePhoto: null, graduated: false, released: false, passBackCopies: [], passBackSource: null, createdDate: stamp, updatedDate: stamp }];
fixture.pinnedFolderId = 'folder';
let browser;
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch();
  for (const width of [320, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 }, timezoneId: 'America/Los_Angeles',
      colorScheme: width === 320 ? 'light' : 'dark',
    });
    let remote = structuredClone(fixture), writes = 0;
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'ack-test.invalid') return route.abort();
      if (url.pathname.includes('account')) return route.fulfill({ json: session });
      if (req.method() === 'PUT') {
        remote = req.postDataJSON().blob;
        return route.fulfill({ json: { updatedAt: String(++writes + 1) } });
      }
      return route.fulfill({ json: { blob: remote, updatedAt: String(writes + 1), sharedReports: [] } });
    });
    await context.addInitScript(s => {
      sessionStorage.setItem('ttt:landing-seen', '1');
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(s));
    }, session);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.clock.install({ time: new Date('2026-12-29T07:30:00Z') });
    const card = page.locator('a[href="/dog/dog-1"]');
    async function toggle(name) {
      await page.goto(origin + '/dog/dog-1');
      await page.getByRole('checkbox', { name: 'Flagged Logs' }).waitFor();
      await Promise.all([page.waitForResponse(r => r.request().method() === 'PUT' && r.ok()),
        page.getByRole('button', { name: name + ' for Wisdom' }).click()]);
    }
    await toggle('Skip today');
    await page.goto(origin + '/');
    await page.getByRole('link', { name: 'Flagged Logs' }).waitFor();
    await card.getByText('Skipped today').waitFor();
    assert.match(await card.getAttribute('class'), /bg-gray-200/);
    await page.goto(origin + '/folder/folder');
    await card.getByText('Skipped today').waitFor();
    const surface = card.locator('..');
    assert.match(await surface.getAttribute('class'), /bg-gray-200/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await toggle('Undo skip');
    await page.goto(origin + '/folder/folder');
    await card.waitFor();
    assert.doesNotMatch(await surface.getAttribute('class'), /bg-gray-200/);
    await toggle('Skip today');
    await page.goto(origin + '/folder/folder');
    await card.getByText('Skipped today').waitFor();
    await page.clock.fastForward(31 * 60 * 1000);
    await card.getByText('Skipped today').waitFor({ state: 'hidden' });
    assert.doesNotMatch(await surface.getAttribute('class'), /bg-gray-200/);
    assert.equal(writes, 3);
    console.log('PASS', width, 'skip, undo, midnight, flagged logs');
    await context.close();
  }
} finally { await browser?.close(); await vite.close(); }
