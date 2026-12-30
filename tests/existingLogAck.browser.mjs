import { createServer } from 'vite';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const stamp = '2026-07-01T12:00:00.000Z';
const session = {
  token: 'synthetic-only',
  instructorId: 'fixture-trainer',
  name: 'Synthetic Trainer',
  profilePhotoUrl: null,
  trainerSince: '2026-01-01',
  createdAt: stamp,
};
const vite = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false, ws: false },
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://ack-test.invalid') },
});
const { emptyDatabase } = await vite.ssrLoadModule('/src/data/db.ts');
const fixture = emptyDatabase();
fixture.folders = [
  {
    id: 'folder',
    name: 'Synthetic dogs',
    parentFolderId: null,
    sortOrder: 0,
    createdDate: stamp,
    updatedDate: stamp,
  },
];
fixture.dogs = [
  {
    id: 'dog-1',
    name: 'Wisdom',
    folderId: 'folder',
    currentPhase: 'Phase 4',
    sortOrder: 0,
    profilePhoto: null,
    graduated: false,
    released: false,
    passBackCopies: [],
    passBackSource: null,
    createdDate: stamp,
    updatedDate: stamp,
  },
];
let browser;
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await webkit.launch({ headless: true });

  for (const mode of ['lost-newer', 'away', 'failure', 'delayed', 'lost', 'rejected', 'newer', 'durable']) {
    const newer = mode === 'newer' || mode === 'lost-newer';
    const context = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    const remote = structuredClone(fixture);
    remote.reports = [
      {
        id: 'old',
        dogId: 'dog-1',
        authorInstructorId: session.instructorId,
        createdDate: stamp,
        updatedDate: stamp,
        sessionDate: '2026-07-01',
        phase: 'Phase 4',
        notes: 'Original sentence.',
        picture: null,
        visibility: 'shared',
        redFlag: false,
        locationId: null,
        skillIds: [],
        milestoneIds: [],
        distractions: [],
      },
    ];
    let writes = 0,
      attempts = 0,
      signal,
      release;
    const requested = new Promise((r) => {
        signal = r;
      }),
      gate = new Promise((r) => {
        release = r;
      });
    await context.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      if (url.hostname !== 'ack-test.invalid') return route.abort();
      let body;
      if (url.pathname.includes('account')) body = session;
      else if (req.method() === 'PUT') {
        attempts++;
        signal();
        await gate;
        if (mode === 'rejected' || mode === 'durable' || (mode === 'failure' && attempts === 1))
          return route.fulfill({ status: mode === 'failure' ? 500 : 422, json: {} });
        const data = req.postDataJSON();
        assert.equal(data.expectedUpdatedAt, String(writes + 1));
        Object.assign(remote, data.blob);
        body = { updatedAt: String(++writes + 1) };
        if ((mode === 'lost' || mode === 'lost-newer') && attempts === 1) return route.abort();
      } else body = { blob: remote, updatedAt: String(writes + 1), sharedReports: [] };
      await route.fulfill({ json: body });
    });
    await context.addInitScript(
      ({ s, mode }) => {
        sessionStorage.setItem('ttt:landing-seen', '1');
        localStorage.setItem('abbys-dog-chej:session', JSON.stringify(s));
        if (mode === 'durable') return;
        const orig = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k.includes(':outbox:')) throw new DOMException('Full', 'QuotaExceededError');
          return orig.call(this, k, v);
        };
      },
      { s: session, mode },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    await page.goto(origin + '/dog/dog-1');
    if (mode === 'rejected') await page.getByPlaceholder('Search notes...').fill('Original sentence.');
    await page.getByTitle('Edit log').first().tap();
    const form = page.locator('form').filter({ has: page.locator('textarea') });
    const field = form.locator('textarea');
    const save = form.getByRole('button', { name: 'Save', exact: true });
    await field.fill('Original sentence. Appended a sentence.');
    await save.tap();
    await page.getByText(/Saving this edit to the server/).waitFor();
    await requested;
    assert.equal(remote.reports[0].notes, 'Original sentence.');
    if (newer) await field.fill('Newer notes');
    if (mode === 'away') {
      await page.getByRole('link', { name: /Folders/ }).first().tap();
      await page.waitForURL('**/folders');
    }
    release();
    if (mode === 'away') {
      await page.getByRole('status').filter({ hasText: /Current changes saved to server/ }).waitFor();
      await page.goBack();
    }
    if (['failure', 'lost', 'rejected', 'durable'].includes(mode)) {
      await form
        .getByRole('alert')
        .filter({ hasText: /Server save unconfirmed/ })
        .waitFor();
      assert.equal(await field.inputValue(), 'Original sentence. Appended a sentence.');
      assert.equal(
        await field.evaluate((e) => {
          e.select();
          return e.value.slice(e.selectionStart, e.selectionEnd);
        }),
        'Original sentence. Appended a sentence.',
      );
      assert.equal(
        await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))),
        true,
      );
      if (mode === 'rejected' || mode === 'durable') {
        assert.equal(remote.reports[0].notes, 'Original sentence.');
        assert.equal(writes, 0);
        assert.equal(await form.getByText(/No device copy/).count(), mode === 'durable' ? 0 : 1);
        console.log('PASS', mode, '422 retains original server and editable notes');
        await context.close();
        continue;
      }
      await form.getByRole('button', { name: 'Check save', exact: true }).tap();
    }
    if (mode === 'lost-newer') {
      await form.getByRole('alert').filter({ hasText: /Server save unconfirmed/ }).waitFor();
      assert.equal(writes, 1);
      assert.equal(remote.reports[0].notes, 'Original sentence. Appended a sentence.');
      assert.equal(remote.reports[0].id, 'old');
      assert.equal(remote.reports[0].createdDate, stamp);
      assert.equal(await field.inputValue(), 'Newer notes');
      await save.tap();
      await page.getByTitle('Edit log').first().or(page.getByText('Your changes need attention', {exact: true})).waitFor();
      assert.equal(await page.getByText('Your changes need attention', {exact: true}).count(), 0);
    }
    if (mode === 'newer') {
      await form.getByText(/Save again for your newer changes/).waitFor();
      assert.equal(await field.inputValue(), 'Newer notes');
      await save.tap();
    }
    await page.getByTitle('Edit log').first().waitFor();
    await page.getByText(/Unsaved draft available/).waitFor({ state: 'hidden' });
    assert.equal(remote.reports.length, 1);
    assert.equal(remote.reports[0].id, 'old');
    assert.equal(remote.reports[0].createdDate, stamp);
    assert.equal(writes, newer ? 2 : 1);
    assert.equal(attempts, newer || mode === 'failure' ? 2 : 1);
    const text = newer ? 'Newer notes' : 'Original sentence. Appended a sentence.';
    assert.equal(remote.reports[0].notes, text);
    await page.reload();
    await page.getByText(text, { exact: true }).waitFor();
    console.log('PASS', mode, 'attempts', attempts, 'writes', writes, 'single updated log after reload');
    await context.close();
  }
} finally {
  await browser?.close();
  await vite.close();
}
