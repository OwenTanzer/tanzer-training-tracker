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
fixture.milestoneTemplates = [{ id: 'decision', phase: 'Phase 4', title: 'Synthetic decision', sortOrder: 0,
  isFinalOutcomeMilestone: true, repeatable: false, isTerminalOutcomeMilestone: false,
  allowedOutcomes: ['accepted'], outcomeOptions: [{ id: 'accepted', label: 'Accepted', completesMilestone: true }],
  createdDate: stamp, updatedDate: stamp }];
let browser;
try {
  await vite.listen(); const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch({ headless: true });
  for (const mode of ['quota-review', 'offline', 'failure', 'pending', 'denied']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const remote = structuredClone(fixture);
    let writes = 0, blocked = true, release;
    const gate = new Promise(resolve => { release = resolve; });
    const review = mode === 'quota-review';
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'ack-test.invalid') return route.abort();
      if (url.pathname.includes('account')) return route.fulfill({ json: session });
      if (req.method() !== 'PUT') return route.fulfill({ json: { blob: remote, updatedAt: String(writes + 1), sharedReports: [] } });
      await gate;
      if (blocked && ['offline', 'pending'].includes(mode)) return route.abort();
      if (blocked && mode === 'failure') return route.fulfill({ status: 500, json: {} });
      Object.assign(remote, req.postDataJSON().blob);
      await route.fulfill({ json: { updatedAt: String(++writes + 1) } });
    });
    await context.addInitScript(({ session, fixture, review }) => {
      sessionStorage.setItem('ttt:landing-seen', '1');
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(session));
      const key = 'abbys-dog-chej:outbox:' + session.instructorId;
      if (review && !localStorage.getItem(key)) {
        const local = JSON.parse(JSON.stringify(fixture));
        local.dogs[0].currentPhase = 'Phase 2';
        localStorage.setItem(key, JSON.stringify({ base: fixture, local: fixture, revision: '1',
          batchId: 'test', deferred: [{ base: fixture, local }] }));
      }
    }, { session, fixture, review });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const alerts = [];
    page.on('dialog', async dialog => { alerts.push(dialog.message()); await dialog.dismiss(); });
    await page.goto(origin + '/dog/dog-1');
    const earlier = page.getByRole('button', { name: 'Review earlier changes' });
    if (review) await earlier.waitFor();
    await page.getByRole('button', { name: 'Add warning' }).click();
    const warning = 'Synthetic warning '.repeat(30).trim();
    await page.getByLabel('Profile warning', { exact: true }).fill(warning);
    if (review) {
      // Fill this isolated WebKit origin up to a genuine browser quota exception.
      const error = await page.evaluate(() => {
        let name;
        for (const size of [65536, 512, 32]) {
          for (let i = 0; i < 1024; i++) {
            try { localStorage.setItem('fill-' + size + '-' + i, 'x'.repeat(size)); }
            catch (e) { name = e.name; break; }
          }
        }
        return name;
      });
      assert.equal(error, 'QuotaExceededError');
    } else if (mode !== 'pending') await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.includes(':outbox:')) throw new DOMException('Denied', 'SecurityError');
        return original.call(this, key, value);
      };
    });
    await page.getByRole('button', { name: 'Save warning' }).click();
    const status = page.getByRole('status').filter({ hasText: /Syncing/ });
    await status.waitFor();
    const protectedOnExit = () => page.evaluate(() =>
      !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    const during = await status.innerText();
    assert.equal(await protectedOnExit(), mode !== 'pending');
    if (mode !== 'pending') await page.getByText(/Saving profile to server/).waitFor();
    assert.equal(await page.getByText(/Profile save unconfirmed/).count(), 0);
    release();
    const succeeds = review || mode === 'denied';
    const retry = page.getByRole('button', { name: succeeds ? 'Retry storage' : 'Retry sync', exact: true });
    await retry.waitFor();
    const label = () => page.locator('div').filter({ has: retry }).last().getByRole('status').innerText();
    console.log(mode, alerts, during, await label());
    assert.deepEqual(alerts, []);
    if (mode !== 'pending') assert.match(during, /keep this page open/i);
    if (!succeeds) {
      if (mode !== 'pending') await page.getByText(/Profile save unconfirmed/).waitFor();
      assert.equal(writes, 0);
      assert.match(await label(), mode === 'pending' ? /Saved on this device/ : /keep this page open/i);
      blocked = false;
      await retry.click();
    }
    await page.getByRole('status').filter({ hasText: mode === 'pending' ? /^Saved to server$/ : /Current changes saved to server/ }).waitFor();
    assert.equal(remote.dogs[0].warning, warning);
    assert.equal(await protectedOnExit(), review);
    assert.equal(await page.getByText(/Profile save unconfirmed/).count(), 0);
    if (review) {
      await earlier.waitFor();
      await page.getByText(/Keep this page open to protect earlier changes/).waitFor();
      await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('fill-')).forEach(k => localStorage.removeItem(k)));
      await retry.click();
      await page.getByRole('status').filter({ hasText: /^Saved to server$/ }).waitFor();
      await earlier.waitFor();
    }
    if (mode === 'denied') {
      const decision = page.getByLabel('Synthetic decision outcome');
      await decision.selectOption('option:accepted');
      await page.getByRole('status').filter({ hasText: /Current changes saved to server/ }).waitFor();
      assert.equal(writes, 2);
      assert.equal(remote.dogMilestoneCompletions[0].outcome, 'accepted');
      assert.deepEqual(alerts, []);
    }
    await page.reload();
    await page.getByRole('note').filter({ hasText: warning }).waitFor();
    if (review) await earlier.waitFor();
    assert.equal(writes, mode === 'denied' ? 2 : 1);
    if (mode === 'denied') assert.equal(await page.getByLabel('Synthetic decision outcome').inputValue(), 'option:accepted');
    await context.close();
  }
} finally { await browser?.close(); await vite.close(); }
