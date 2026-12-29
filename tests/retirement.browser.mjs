import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { Miniflare } = require('../worker/node_modules/miniflare');
const { buildSync } = require('../worker/node_modules/esbuild');
const script = buildSync({
  entryPoints: ['worker/src/index.ts'], format: 'esm', bundle: true, write: false,
}).outputFiles[0].text;
const mf = new Miniflare({
  modules: true, compatibilityDate: '2026-07-01', script, d1Databases: ['DB'],
  bindings: { ALLOWED_ORIGINS: 'http://127.0.0.1:5198' },
});
let vite, browser;
try {
  const db = await mf.getD1Database('DB');
  const schema = readFileSync('worker/schema.sql', 'utf8').replace(/--.*/g, '');
  for (const sql of schema.split(';').filter(s => s.trim())) await db.prepare(sql).run();
  const api = (await mf.ready).origin;
  async function request(path, token, body, method = body ? 'POST' : 'GET') {
    const response = await fetch(api + '/api/' + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert(response.ok, path + ' ' + response.status);
    return response.json();
  }
  vite = await createServer({
    server: { host: '127.0.0.1', port: 5198, strictPort: true },
    define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(api) },
  });
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const { emptyDatabase } = await vite.ssrLoadModule('/src/data/db.ts');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
  for (const width of [320, 390]) {
    const session = await request('instructors', '', { name: 'Trainer' + width, passcode: 'fixture' });
    const other = await request('instructors', '', { name: 'Other' + width, passcode: 'fixture' });
    const read = () => request('data', session.token);
    const blob = emptyDatabase();
    const stamp = '2026-07-01T12:00:00.000Z';
    const dates = { createdDate: stamp, updatedDate: stamp };
    blob.folders = [{ id: 'f', name: 'Roster', parentFolderId: null, sortOrder: 0, ...dates }];
    blob.pinnedFolderId = 'f';
    blob.dogs = ['Maple', 'Indigo', 'Clover'].map((name, sortOrder) => ({
      id: name, name, sortOrder, folderId: 'f', currentPhase: 'Phase 1', graduationProgress: 0,
      profilePhoto: '/fixture.jpg', graduated: false, released: false, ...dates,
    }));
    blob.reports = [{ id: 'log', dogId: 'Indigo', phase: 'Phase 1', notes: 'Original note',
      sessionDate: '2026-07-01', picture: '/log.jpg', redFlag: true, locationId: null,
      skillIds: [], milestoneIds: [], distractions: [], ...dates }];
    await request('data', session.token, { blob, expectedUpdatedAt: (await read()).updatedAt }, 'PUT');
    const colorScheme = width === 320 ? 'light' : 'dark';
    const context = await browser.newContext({ colorScheme, viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
    await context.addInitScript(s => {
      sessionStorage.setItem('ttt:landing-seen', '1');
      localStorage.setItem('abbys-dog-chej:session', JSON.stringify(s));
    }, session);
    const page = await context.newPage();
    const errors = [];
    page.setDefaultTimeout(30000);
    page.on('pageerror', e => errors.push(e.message));
    const tap = name => page.getByRole('button', { name, exact: true }).tap();
    const synced = () => page.waitForResponse(r => r.request().method() === 'PUT' && r.ok());
    const cards = page.locator('a[href^="/dog/"]:visible');
    const indigo = page.locator('a[href="/dog/Indigo"]:visible');
    const order = async () => cards.evaluateAll(links => links.map(link => link.pathname.split('/').at(-1)));
    const folder = async () => {
      await page.getByRole('link', { name: /Folders/ }).first().tap();
      await page.getByRole('link', { name: /Roster/ }).tap();
      await indigo.waitFor();
    };
    await page.goto(origin + '/');
    await folder();
    assert.deepEqual(await order(), ['Maple', 'Indigo', 'Clover']);
    await indigo.tap();
    await tap('Retire dog');
    await tap('Cancel');
    assert.equal((await read()).blob.dogs[1].retirements, undefined);
    await tap('Retire dog');
    if (width === 390) await page.getByLabel('Retirement reason').fill('Private note');
    await Promise.all([synced(), tap('Confirm retirement')]);
    const dog = (await read()).blob.dogs[1];
    assert.equal(dog.retirements[0].reason, width === 390 ? 'Private note' : null);
    assert.equal(dog.retirements[0].restoredAt, null);
    await page.reload();
    await page.getByRole('button', { name: 'Restore dog' }).waitFor();
    await page.goto(origin + '/');
    const retiredList = page.getByRole('button', { name: '1 Retired dogs' });
    await retiredList.waitFor();
    assert.equal(await indigo.count(), 0);
    await retiredList.tap();
    await page.getByRole('link', { name: /Indigo.*Retired/ }).tap();
    await page.getByRole('button', { name: 'Restore dog' }).waitFor();
    await page.goto(origin + '/red-flags');
    await page.getByText('Original note').first().waitFor();
    await folder();
    assert.deepEqual(await order(), ['Maple', 'Indigo', 'Clover']);
    await page.getByRole('link', { name: /Indigo.*Retired/ }).waitFor();
    const label = indigo.getByText('Retired', { exact: true });
    const colors = await label.evaluate(el => {
      const surface = el.closest('a').parentElement;
      const style = getComputedStyle(surface);
      return [document.documentElement.style.colorScheme, style.backgroundColor, getComputedStyle(el).color];
    });
    assert.equal(colors[0], colorScheme);
    assert.notEqual(colors[1], await cards.first().evaluate(el => getComputedStyle(el.parentElement).backgroundColor));
    console.log('Retired card and label', colors);

    // Long-press the retired card and drag it ahead of Maple.
    const cdp = await context.newCDPSession(page);
    const touch = (type, box) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: box ? [{ x: box.x + 30, y: box.y + box.height / 2 }] : [],
    });
    await indigo.scrollIntoViewIfNeeded();
    const start = await indigo.boundingBox();
    const end = await cards.first().boundingBox();
    await touch('touchStart', start);
    await page.waitForTimeout(550);
    const savedOrder = synced();
    // Start across the row before moving up so pan-y doesn't take over.
    await touch('touchMove', { ...start, x: start.x + 35 });
    await touch('touchMove', { ...end, x: end.x + 35 });
    await page.waitForTimeout(100);
    await touch('touchEnd');
    await savedOrder;
    await page.reload();
    await indigo.waitFor();
    assert.deepEqual(await order(), ['Indigo', 'Maple', 'Clover']);
    await page.getByText('Retired dogs (1)').tap();
    await page.getByText('Indigo · View or restore').tap();
    await Promise.all([synced(), tap('Restore dog')]);
    await folder();
    assert.deepEqual(await order(), ['Indigo', 'Maple', 'Clover']);
    assert.equal(await label.count(), 0);
    const restored = (await read()).blob;
    assert(restored.dogs[1].retirements[0].restoredAt);
    assert.equal(restored.dogs[1].profilePhoto, '/fixture.jpg');
    assert.equal(restored.reports[0].notes, 'Original note');
    assert.equal(restored.reports[0].picture, '/log.jpg');
    assert.equal(restored.reports[0].dogId, 'Indigo');
    await request('dogs/transfer', session.token, { dogId: 'Indigo', targetInstructorName: other.name });
    const received = await request('data', other.token);
    assert.equal(received.blob.dogs[0].retirements, undefined);
    assert(!JSON.stringify(received).includes('Private note'));
    assert.deepEqual(errors, []);
    await context.close();
    console.log('PASS touch, reload, D1, restore and transfer privacy', width);
  }
} finally {
  await browser?.close();
  await vite?.close();
  await mf.dispose();
}
