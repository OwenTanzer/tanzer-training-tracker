import { createServer } from 'vite';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { webkit, chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const vite = await createServer({ server: { host: '127.0.0.1', hmr: false, ws: false },
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://export.invalid') } });
const { emptyDatabase } = await vite.ssrLoadModule('/src/data/db.ts');
const date = '2026-12-29', stamp = date + 'T18:00:00.000Z';
const session = { token: 'synthetic', instructorId: 'owner', name: 'Trainer', createdAt: stamp, trainerSince: '2026-01-01' };
const blob = emptyDatabase();
blob.dogs = [{ id: 'dog-id', name: 'Hidden dog', folderId: 'folder', currentPhase: 'Phase 1', sortOrder: 0, createdDate: stamp, updatedDate: stamp }];
blob.folders = [{ id: 'folder', name: 'Test', parentFolderId: null, sortOrder: 0, createdDate: stamp, updatedDate: stamp }];
const report = { id: 'log-id', dogId: 'dog-id', sessionDate: date, createdDate: stamp, updatedDate: stamp, phase: 'Phase 1',
  visibility: 'shared', redFlag: false, notes: '="quoted",\n</pre>🐕', authorInstructorId: 'owner', picture: 'secret.jpg',
  skillIds: [], milestoneIds: [], distractions: [] };
blob.reports = [report, { ...report, id: 'another', notes: 'foreign', authorInstructorId: 'other' }];
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  for (const [engine, width] of [[webkit, 320], [chromium, 390]]) {
    const browser = await engine.launch(engine === chromium ? { executablePath: process.env.CHROMIUM_EXECUTABLE || '/usr/bin/google-chrome' } : {});
    try {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true });
      const page = await context.newPage();
      let mode = 'ok', downloaded = 0;
      const unexpected = [];
      page.on('download', () => downloaded++);
      page.on('pageerror', error => unexpected.push(error.message));
      await context.addInitScript(s => localStorage.setItem('abbys-dog-chej:session', JSON.stringify(s)), session);
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin === origin) return route.continue();
        if (url.origin !== 'https://export.invalid' || req.method() !== 'GET' ||
          req.headers().authorization !== 'Bearer synthetic' || !['/api/account', '/api/data'].includes(url.pathname)) {
          unexpected.push(req.method() + ' ' + url.pathname);
          return route.abort();
        }
        if (url.pathname === '/api/account') return route.fulfill({ json: mode === 'switched' ? { ...session, instructorId: 'other' } : session });
        const data = structuredClone(blob);
        if (mode === 'private') data.reports[0].visibility = 'private';
        return route.fulfill({ json: { blob: data, updatedAt: '1', sharedReports: [] } });
      });
      await page.goto(origin + '/settings');
      await page.getByRole('link', { name: /Export training logs/ }).tap();
      const dog = page.getByRole('combobox');

      await dog.waitFor();
      assert.equal(await page.locator('pre').count(), 0);
      await page.getByLabel('From').fill(date);
      await page.getByLabel('Through').fill(date);
      await dog.selectOption('1');
      const button = page.getByRole('button', { name: 'Download JSON' });
      await button.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      for (const notes of [false, true]) {
        if (notes) await page.getByRole('checkbox').tap();
        const preview = await page.locator('pre').innerText();
        const [file] = await Promise.all([page.waitForEvent('download'), button.tap()]);
        assert.equal(file.suggestedFilename(), 'training-logs.json');
        const bytes = await readFile(await file.path(), 'utf8');
        assert.equal(bytes, preview);
        assert.doesNotMatch(bytes, /Hidden dog|dog-id|log-id|foreign|secret|synthetic|owner/);
        assert.equal(JSON.parse(bytes).sessions.length, 1);
        assert.equal(JSON.parse(bytes).sessions[0].notes, notes ? report.notes : undefined);
      }
      await dog.selectOption('all');
      assert.equal(await page.getByRole('checkbox').isChecked(), false);
      mode = 'switched';
      await button.tap();
      await page.getByText(/Couldn’t verify or download/).waitFor();
      assert.equal(await page.locator('pre').count(), 0);
      mode = 'ok';
      await page.getByRole('button', { name: 'Try again' }).tap();
      await dog.selectOption('1');
      mode = 'private';
      await button.tap();
      await page.getByText(/saved logs changed/).waitFor();
      assert.equal(await page.locator('pre').count(), 0);
      assert.equal(downloaded, 2);
      assert.deepEqual(unexpected, []);
      console.log('PASS', engine.name(), width, 'local download, note consent, account and privacy recheck');
    } finally { await browser.close(); }
  }
} finally { await vite.close(); }
