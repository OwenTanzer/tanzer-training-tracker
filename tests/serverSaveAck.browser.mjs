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
  await vite.listen(); const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch({ headless: true });
  for (const width of [320, 390]) for (const mode of ['lost-outbox', 'lost-both', 'lost-edit', 'quota', 'failure', 'ack', 'offline', 'edit-during-ack', 'cleanup-failure']) {
    const lost = mode.startsWith('lost-');
    if (width === 320 && (lost || ['quota', 'failure'].includes(mode))) continue;
    const context = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width, height: 844 } });
    const ids = [];
    let remote = structuredClone(fixture), writes = 0, release;
    const gate = new Promise(r => { release = r; });
    let signal; const requested = new Promise(r => { signal = r; });
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'ack-test.invalid') return route.abort();
      let body;
      if (url.pathname.includes('account')) body = session;
      else if (req.method() === 'PUT') {
        ids.push(req.postDataJSON().blob.reports[0].id);
        signal();
        if (mode === 'offline') return route.abort();
        await gate;
        if (mode === 'failure' && ids.length === 1) return route.fulfill({ status: 500, json: {} });
        const data = req.postDataJSON();
        assert.equal(data.expectedUpdatedAt, String(writes + 1));
        remote = data.blob; body = { updatedAt: String(++writes + 1) };
        if (lost && writes === 1) return route.abort();
      } else body = { blob: remote, updatedAt: String(writes + 1), sharedReports: [] };
      await route.fulfill({ json: body });
    });
    await context.addInitScript(({ session, mode }) => {
      sessionStorage.setItem('ttt:landing-seen', '1');
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(session));
      if (mode === 'quota') {
        localStorage.setItem('abbys-dog-chej:outbox:' + session.instructorId, JSON.stringify({
          base: { reports: [] }, local: { reports: [] }, batchId: 'fictional', revision: '1',
          deferred: [{ base: { reports: [] }, local: { reports: [] } }],
        }));
        return;
      }
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (['failure', 'lost-both', 'lost-edit'].includes(mode) && (key.startsWith('ttt:log-draft:') || key.includes(':outbox:'))) throw new DOMException('Denied', 'SecurityError');
        if (key.includes(':outbox:') || key.includes(':server-cache:')) throw new DOMException('Quota', 'QuotaExceededError');
        return original.call(this, key, value);
      };
    }, { session, mode });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    await page.goto(origin + '/dog/dog-1/report/new');
    await page.getByRole('heading', {name: 'New Training Log for Wisdom'}).waitFor();
    if (mode === 'quota') {
      const measurements = await page.evaluate(async () => {
        const raw = localStorage.getItem('abbys-dog-chej:outbox:fixture-trainer');
        const envelope = JSON.parse(raw);
        let error;
        for (const size of [65536, 512, 32]) {
          for (let i = 0; i < 1024; i++) {
            try { localStorage.setItem('fill-' + size + '-' + i, 'x'.repeat(size)); }
            catch (e) { error = e.name; break; }
          }
        }
        return { error, characters: raw.length, branches: envelope.deferred.length,
          totalCharacters: Object.keys(localStorage).reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0),
          estimate: typeof navigator.storage?.estimate, persist: typeof navigator.storage?.persist,
          persisted: await navigator.storage?.persisted?.().catch(() => 'unavailable') };
      });
      console.log('WebKit fixture', measurements);
      assert.equal(measurements.error, 'QuotaExceededError');
    }
    await page.locator('textarea').fill('Test log');
    if (['quota','failure'].includes(mode)) await page.getByText(/Draft unavailable on this device/).waitFor();
    if (mode === 'cleanup-failure') await page.evaluate(() => {
      const original = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function(key) { if (key.startsWith('ttt:log-draft:')) throw new Error('Device removal denied'); return original.call(this, key); };
    });
    await page.getByRole('button', {name: 'Save Log', exact: true}).tap();
    await requested;
    const pending = page.getByText(/Saving to the server[.] Keep this form open/);
    const failed = page.getByText(/Server save unconfirmed/);
    if (mode !== 'offline') {
      await pending.waitFor();
      assert.equal(await failed.count(), 0);
      assert.equal(await page.locator('p.text-red-500').count(), 0);
      if (['quota','failure'].includes(mode)) {
        await page.getByText('Backup options', { exact: true }).tap();
        const reason = mode === 'quota' ? 'QuotaExceededError' : 'SecurityError';
        const details = await page.getByLabel('Log backup').innerText();
        assert(details.includes('Draft storage · ' + reason));
        assert(details.includes('Sync storage · ' + reason));
        assert(details.includes('recovery copies ' + (mode === 'quota' ? 1 : 0)));
        assert(!details.includes('Test log'));
        await page.getByText('Backup options', { exact: true }).tap();
      }
    } else await failed.waitFor();
    assert(page.url().endsWith('/report/new'));
    assert.equal(await page.getByText('Current changes saved to server · device copy unavailable', {exact:true}).filter({visible:true}).count(), 0);
    if (mode === 'offline') {
      assert.equal(remote.reports.length, 0);
      console.log('PASS', width, mode, 'unconfirmed save retains form and warning');
      release(); await context.close(); continue;
    }
    if (mode === 'edit-during-ack') await page.locator('textarea').fill('Latest unsent notes');
    release();
    if (lost) {
      await failed.waitFor();
      assert.equal(writes, 1);
      const first = structuredClone(remote.reports[0]);
      assert.equal(await page.getByText(/Draft unavailable on this device/).count(), mode === 'lost-outbox' ? 0 : 1);
      if (mode === 'lost-edit') await page.locator('textarea').fill('Latest unsent notes');
      await page.getByRole('button', { name: 'Save Log', exact: true }).tap();
      await Promise.race([page.waitForURL('**/dog/dog-1'), page.getByText('Your changes need attention', { exact: true }).waitFor()]);
      assert(page.url().endsWith('/dog/dog-1'), 'retry must not create a conflict');
      assert.equal(ids.length, mode === 'lost-edit' ? 2 : 1);
      assert.equal(remote.reports[0].createdDate, first.createdDate);
      if (mode !== 'lost-edit') assert.deepEqual(remote.reports[0], first);
    }
    if (mode === 'failure') {
      await failed.waitFor();
      assert.equal(await page.locator('textarea').inputValue(), 'Test log');
      await page.getByRole('button', { name: 'Save Log', exact: true }).tap();
    }
    if (mode === 'edit-during-ack') {
      await page.getByText('Your earlier submitted version was saved to the server.', {exact:false}).waitFor();
      assert(page.url().endsWith('/report/new'));
      assert.equal(await page.locator('textarea').inputValue(), 'Latest unsent notes');
      await page.getByRole('button', {name: 'Save Log', exact:true}).click();
    }
    await page.waitForURL('**/dog/dog-1');
    await page.getByText('Current changes saved to server · device copy unavailable', {exact:true}).filter({visible:true}).waitFor();
    assert.equal(remote.reports.length, 1);
    assert.equal(new Set(ids).size, 1);
    assert.equal(await failed.count(), 0);
    assert.equal(await pending.count(), 0);
    assert.equal(remote.reports[0].notes, ['edit-during-ack','lost-edit'].includes(mode) ? 'Latest unsent notes' : 'Test log');
    await page.getByRole('link', {name: '+ New Training Log', exact:true}).waitFor();
    await page.screenshot({path: `/tmp/dog-ack-${width}-${mode}.png`, fullPage:true});
    await page.reload();
    await page.getByText(remote.reports[0].notes, {exact:true}).waitFor();
    await page.getByRole('link', {name: '+ New Training Log', exact:true}).click();
    await page.getByRole('heading', {name: 'New Training Log for Wisdom'}).waitFor();
    assert.equal(await page.locator('textarea').inputValue(), '');
    console.log('PASS', width, mode, 'confirmed log survives reload; next form starts fresh');
    await context.close();
  }
} finally { await browser?.close(); await vite.close(); }
