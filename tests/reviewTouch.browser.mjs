// Run with PLAYWRIGHT_MODULE pointing to Playwright with WebKit installed.
// Only local Vite assets and intercepted synthetic account requests are allowed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const vite = await createServer({
  server: { host: '127.0.0.1', hmr: false, ws: false },
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://review.invalid') },
});
const { emptyDatabase } = await vite.ssrLoadModule('/src/data/db.ts');
const stamp = '2026-07-01T12:00:00.000Z';
const session = { token: 'test', instructorId: 'test', name: 'Test', createdAt: stamp, trainerSince: '2026-01-01' };
const key = 'abbys-dog-chej:outbox:test';
let browser;
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch();
  for (const mode of ['quota', 'matched', 'addition', 'rejected', 'conflict']) {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    let server = emptyDatabase(), writes = 0;
    server.folders = [{ id: 'folder', name: 'Test', parentFolderId: null, sortOrder: 0, createdDate: stamp, updatedDate: stamp }];
    server.dogs = [{ id: 'dog', name: 'Current', folderId: 'folder', currentPhase: 'Phase 1', sortOrder: 0, profilePhoto: null, graduated: false, released: false, passBackCopies: [], passBackSource: null, createdDate: stamp, updatedDate: stamp }];
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'review.invalid') return route.abort();
      if (url.pathname.includes('account')) return route.fulfill({ json: session });
      if (request.method() === 'PUT') {
        writes++;
        if (mode === 'rejected') return route.fulfill({ status: 422, json: { error: 'Test rejection' } });
        server = request.postDataJSON().blob;
        return route.fulfill({ json: { updatedAt: String(writes + 1) } });
      }
      return route.fulfill({ json: { blob: server, updatedAt: String(writes + 1), sharedReports: [] } });
    });
    await context.addInitScript(session => {
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(session));
    }, session);
    const page = await context.newPage();
    const home = page.getByRole('link', { name: 'My Folders' });
    await page.goto(origin);
    await home.waitFor();
    // Use the hydrated document so older optional fields do not cause an artificial conflict.
    const held = await page.evaluate(({ key, mode }) => {
      const entry = JSON.parse(localStorage.getItem(key));
      const base = structuredClone(entry.base), local = structuredClone(entry.local);
      base.dogs[0].name = 'Original';
      if (mode === 'addition' || mode === 'rejected') local.dogs.push({ ...local.dogs[0], id: 'second' });
      else if (mode !== 'matched') local.dogs[0].name = 'Earlier';
      entry.deferred = [{ base, local }];
      localStorage.setItem(key, JSON.stringify(entry));
      return entry.deferred;
    }, { key, mode });
    if (mode === 'quota') await page.addInitScript(key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, value) {
        if (k === key && !window.spaceAvailable) throw new DOMException('Quota', 'QuotaExceededError');
        original.call(this, k, value);
      };
    }, key);
    await page.reload();
    await home.waitFor();
    const review = page.getByRole('button', { name: 'Review earlier changes' });
    const read = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
    assert.deepEqual((await read()).deferred, held);
    assert.equal(writes, 0);
    if (mode === 'matched') {
      assert.equal(await review.count(), 0);
      assert.equal(await page.getByText(/haven’t synced/).count(), 0);
    } else {
      await page.evaluate(() => {
        window.events = [];
        for (const type of ['touchstart', 'touchend', 'click']) {
          document.addEventListener(type, event => window.events.push([type, event.target.tagName]), true);
        }
      });
      await review.tap();
      assert.deepEqual(await page.evaluate(() => window.events), [['touchstart','BUTTON'], ['touchend','BUTTON'], ['click','BUTTON']]);
      if (mode === 'quota') {
        await page.getByRole('alert').filter({ hasText: 'Device storage' }).waitFor();
        await page.locator('summary').filter({ hasText: 'Earlier' }).tap();
        await page.getByText('Current', { exact: true }).first().waitFor();
        assert.deepEqual((await read()).deferred, held);
        await page.evaluate(() => { window.spaceAvailable = true; });
        await review.tap();
      }
      if (mode === 'addition' || mode === 'rejected') {
        const apply = page.getByRole('button', { name: 'Apply earlier changes' });
        await apply.waitFor();
        assert.deepEqual((await read()).deferred, held);
        assert.equal(writes, 0);
        await apply.tap();
        const expected = mode === 'addition' ? /Saved to server/ : /Server declined/;
        await page.getByRole('status').filter({ hasText: expected }).waitFor();
        assert.equal(writes, 1);
        assert.equal(server.dogs.length, mode === 'addition' ? 2 : 1);
        assert.equal((await read()).local.dogs.length, 2);
      } else {
        await page.getByRole('heading', { name: 'Your changes need attention' }).waitFor();
        await page.getByRole('button', { name: 'Continue to app' }).tap();
        await home.waitFor();
        assert.deepEqual((await read()).deferred, held);
        assert.equal(writes, 0);
      }
    }
    console.log('PASS', mode, 'writes', writes);
    await context.close();
  }
} finally { await browser?.close(); await vite.close(); }
