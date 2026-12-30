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
let browser;
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch();
  for (const matched of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const local = structuredClone(fixture);
    local.dogs[0].warning = 'Synthetic earlier note';
    local.dogs[0].updatedDate = '2026-07-02T12:00:00.000Z';
    const deferred = [{ base: fixture, local }];
    let remote = structuredClone(local), writes = 0;
    if (!matched) remote.dogs[0].warning = 'Different note';
    remote.dogs[0].name = 'Indigo';
    remote.dogs[0].updatedDate = '2026-07-03T12:00:00.000Z';
    const key = 'abbys-dog-chej:outbox:' + session.instructorId;
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'ack-test.invalid') return route.abort();
      if (url.pathname.includes('account')) return route.fulfill({ json: session });
      if (req.method() === 'PUT') {
        remote = req.postDataJSON().blob;
        writes++;
      }
      await route.fulfill({ json: { blob: remote, updatedAt: String(writes + 1), sharedReports: [] } });
    });
    await context.addInitScript(({ session, fixture, deferred, key }) => {
      sessionStorage.setItem('ttt:landing-seen', '1');
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(session));
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
        base: fixture, local: fixture, deferred, revision: '1', batchId: 'test',
      }));
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) {
        if (k === key && !window.storageRestored) throw new DOMException('Full', 'QuotaExceededError');
        return original.call(this, k, v);
      };
    }, { session, fixture, deferred, key });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const tap = name => page.getByRole('button', { name, exact: true }).tap();
    const review = page.getByRole('button', { name: 'Review earlier changes' });
    const confirmed = page.getByRole('status').filter({ hasText: /Current changes saved to server/ });
    await page.goto(origin + '/dog/dog-1');
    await confirmed.waitFor();
    if (!matched) {
      await review.tap();
      await page.getByText(/Device storage is unavailable. Compare/).waitFor();
      console.log('Genuine conflict reproduced under quota denial');
    }
    assert.equal(await review.count(), matched ? 0 : 1);
    assert.equal(writes, 0);
    await tap('Retire dog');
    await tap('Confirm retirement');
    await page.getByRole('button', { name: 'Restore dog' }).waitFor();
    await confirmed.waitFor();
    assert.equal(writes, 1);
    assert.equal(remote.dogs[0].retirements.length, 1);
    assert.equal(remote.dogs[0].warning, matched ? 'Synthetic earlier note' : 'Different note');
    await page.reload();
    await confirmed.waitFor();
    assert.equal(await review.count(), matched ? 0 : 1);
    await page.evaluate(() => { window.storageRestored = true; });
    await tap('Retry storage');
    await page.getByRole('status').filter({ hasText: /^Saved to server$/ }).waitFor();
    assert.deepEqual(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).deferred, key), deferred);
    assert.equal(await review.count(), matched ? 0 : 1);
    assert.equal(writes, 1);
    console.log('Retired, reloaded, retried with retained branch', { matched });
    if (!matched) {
      const history = structuredClone(remote.dogs[0].retirements);
      await review.tap();
      const earlier = page.getByRole('heading', { name: 'Earlier version', exact: true }).locator('..');
      await earlier.getByRole('button', { name: 'Use this version' }).tap();
      await tap('Cancel');
      assert.equal(writes, 1);
      await earlier.getByRole('button', { name: 'Use this version' }).tap();
      await tap('Confirm choice');
      await page.getByRole('status').filter({ hasText: /^Saved to server$/ }).waitFor();
      assert.equal(writes, 2);
      assert.equal(remote.dogs[0].warning, 'Synthetic earlier note');
      assert.deepEqual(remote.dogs[0].retirements, history);
      assert.equal(remote.dogs[0].name, 'Indigo');
      await page.reload();
      await page.getByRole('button', { name: 'Restore dog' }).waitFor();
      assert.equal(await review.count(), 0);
      console.log('Explicit earlier choice preserved retirement and current name after reload');
    }
    await context.close();
  }
} finally { await browser?.close(); await vite.close(); }
