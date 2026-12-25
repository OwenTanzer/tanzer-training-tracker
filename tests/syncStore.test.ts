import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import type { Database } from '../src/data/db.ts';
const storage = new Map<string, string>();
let failStorage = false, failLegacyRemoval = false, failLegacyRead = false, failLegacyClaim = false;
let offline = false, offlineWrite = false, lostAck = false, unauthorized = false;
let remote: Database, revision = 0;
const originalFetch = globalThis.fetch;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => { if (failLegacyRead && k === 'abbys-dog-chej:db:v1') throw new Error('Read denied'); return storage.get(k) ?? null; },
  setItem: (k: string, v: string) => { if (failLegacyClaim && k === 'abbys-dog-chej:db:v1:claimed') throw new Error('Claim denied'); if (failStorage && (k.includes('outbox') || k.includes('server-cache'))) throw new Error('Quota'); storage.set(k, v); },
  removeItem: (k: string) => { if (failLegacyRemoval && k === 'abbys-dog-chej:db:v1') throw new Error('Remove denied'); storage.delete(k); },
} });
let vite: Awaited<ReturnType<typeof createServer>>;
let store: typeof import('../src/data/store.ts');
let data: typeof import('../src/data/db.ts');
before(async () => {
  globalThis.fetch = async (_url, options) => {
    if (offline) throw new Error('offline');
    if (unauthorized) return new Response('{}', { status: 401 });
    if (options?.method === 'PUT') {
      if (offlineWrite) throw new Error('upload interrupted');
      const body = JSON.parse(options.body as string);
      if (body.expectedUpdatedAt !== String(revision)) return new Response('{}', { status: 409 });
      remote = body.blob; revision++;
      if (lostAck) throw new Error('response lost');
      return new Response(JSON.stringify({ updatedAt: String(revision) }));
    }
    return new Response(JSON.stringify({ blob: remote, updatedAt: String(revision), sharedReports: [] }));
  };
  vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://test.invalid') } });
  store = await vite.ssrLoadModule('/src/data/store.ts') as typeof store;
  data = await vite.ssrLoadModule('/src/data/db.ts') as typeof data;
});
after(async () => { store.resetLocalStore(); await vite.close(); globalThis.fetch = originalFetch; });
async function setup() {
  store.resetLocalStore(); storage.clear(); offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = failLegacyClaim = false;
  remote = data.emptyDatabase(); revision = 0;
  await store.hydrateFromServer('abby');
  const dog = store.createDog('Hubble', 'folder'); await store.retrySync();
  return dog;
}
const input = (dogId: string, notes = 'training') => ({ dogId, phase: 'Phase 1' as const, redFlag: false, locationId: null, notes, picture: null, skillIds: [], milestoneIds: [], distractions: [], sessionDate: '2026-09-14' });

function seedPreAccountData(reportId = 'legacy-only-report'): string {
  const legacy = data.emptyDatabase();
  legacy.dogs = [{ id: 'legacy-dog', name: 'Legacy dog' } as Database['dogs'][number]];
  legacy.reports = [{ id: reportId, dogId: 'legacy-dog', notes: 'Only local copy', createdDate: '2026-09-14T10:00:00Z', updatedDate: '2026-09-14T10:00:00Z' } as Database['reports'][number]];
  const raw = JSON.stringify(legacy);
  storage.set('abbys-dog-chej:db:v1', raw);
  return raw;
}

test('real report save: offline acknowledgement is local only; rehydrate preserves and uploads after relaunch', async () => {
  const dog = await setup(); offline = true;
  assert.equal(store.createReport(input(dog.id), 'report-1').persisted, true);
  await store.retrySync(); assert.equal(remote.reports.length, 0); assert.equal(store.getSyncState().status, 'pending');
  store.resetLocalStore(); offline = false; await store.hydrateFromServer('abby'); await store.retrySync();
  assert.equal(remote.reports.length, 1); assert.equal(remote.reports[0].id, 'report-1');
  assert.equal(store.getSyncState().status, 'synced');
});

test('real report form retry after quota failure uses the same report ID', async () => {
  const dog = await setup(); failStorage = true;
  assert.equal(store.createReport(input(dog.id), 'report-1').persisted, false);
  await store.retrySync(); assert.equal(remote.reports.length, 1);
  assert.equal(store.createReport(input(dog.id), 'report-1').persisted, false);
  await store.retrySync(); assert.equal(remote.reports.length, 1);
  failStorage = false; await store.retrySync();
});

test('lost server acknowledgement and expired session both recover without another log entry', async () => {
  const dog = await setup(); lostAck = true;
  store.createReport(input(dog.id), 'report-1'); await store.retrySync(); assert.equal(remote.reports.length, 1);
  store.resetLocalStore(); lostAck = false; unauthorized = true;
  await assert.rejects(store.hydrateFromServer('abby'));
  unauthorized = false; await store.hydrateFromServer('abby'); await store.retrySync();
  assert.equal(remote.reports.length, 1); assert.equal(store.getSyncState().status, 'synced');
});

test('another account cannot inherit Abby pending edits', async () => {
  const dog = await setup(); offline = true;
  store.createReport(input(dog.id), 'abby-only'); await store.retrySync(); store.resetLocalStore();
  remote = data.emptyDatabase(); offline = false; await store.hydrateFromServer('other'); await store.retrySync();
  assert.equal(store.getSyncState().blob.reports.length, 0);
  assert.ok(storage.get('abbys-dog-chej:outbox:abby')?.includes('abby-only'));
});

test('legacy cache differences are retained for recovery instead of overwritten by successful GET', async () => {
  const dog = await setup(); offline = true;
  store.createReport(input(dog.id), 'old-cache-log'); await store.retrySync(); store.resetLocalStore();
  storage.delete('abbys-dog-chej:outbox:abby'); offline = false;
  await store.hydrateFromServer('abby'); await store.retrySync();
  assert.ok(store.getSyncState().blob.reports.some(r => r.id === 'old-cache-log'));
  assert.ok(remote.reports.some(r => r.id === 'old-cache-log'));
});

test('hydrating a populated account preserves an unclaimed pre-account report', async () => {
  store.resetLocalStore(); storage.clear();
  offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = false;
  const original = seedPreAccountData();
  remote = data.emptyDatabase();
  remote.dogs = [{ id: 'account-dog', name: 'Account dog' } as Database['dogs'][number]];
  revision = 0;

  await store.hydrateFromServer('other');
  await store.retrySync();

  assert.ok(storage.has('abbys-dog-chej:db:v1'));
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);
  assert.equal(remote.reports.length, 0);
  assert.equal(store.getSyncState().blob.reports.length, 0);
});

test('repeated hydration and account changes never assign a colliding legacy ID', async () => {
  store.resetLocalStore(); storage.clear();
  offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = false;
  const original = seedPreAccountData('same-report-id');
  remote = data.emptyDatabase();
  remote.dogs = [{ id: 'account-dog', name: 'Account dog' } as Database['dogs'][number]];
  remote.reports = [{ id: 'same-report-id', dogId: 'account-dog', notes: 'Different account record', createdDate: '2026-09-14T11:00:00Z' } as Database['reports'][number]];
  revision = 0;
  const accountDocument = JSON.stringify(remote);

  await store.hydrateFromServer('first-account');
  await store.hydrateFromServer('first-account');
  store.resetLocalStore();
  await store.hydrateFromServer('second-account');
  await store.retrySync();

  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);
  assert.equal(JSON.stringify(remote), accountDocument);
  assert.equal(store.getImportableLegacyDatabase(), null);
  assert.equal(store.getSyncState().blob.reports[0].notes, 'Different account record');
  await assert.rejects(store.importLegacyDatabase(), /already has data/);
});

test('legacy-only data is imported once into an empty account after server confirmation', async () => {
  store.resetLocalStore(); storage.clear();
  offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = false;
  seedPreAccountData();
  remote = data.emptyDatabase(); revision = 0;
  await store.hydrateFromServer('empty-account');
  assert.equal(store.getImportableLegacyDatabase()?.reports[0].id, 'legacy-only-report');

  await store.importLegacyDatabase();
  assert.equal(remote.reports.filter(r => r.id === 'legacy-only-report').length, 1);
  assert.equal(storage.has('abbys-dog-chej:db:v1'), false);
  assert.equal(storage.get('abbys-dog-chej:db:v1:claimed'), 'true');

  store.resetLocalStore();
  await store.hydrateFromServer('empty-account');
  await store.retrySync();
  assert.equal(remote.reports.filter(r => r.id === 'legacy-only-report').length, 1);
  await assert.rejects(store.importLegacyDatabase(), /already has data/);
});

test('interrupted import retains the original across restart and another account', async () => {
  store.resetLocalStore(); storage.clear();
  offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = false;
  const original = seedPreAccountData();
  remote = data.emptyDatabase(); revision = 0;
  await store.hydrateFromServer('empty-account');
  offlineWrite = true;
  await assert.rejects(store.importLegacyDatabase(), /pending/);
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);

  store.resetLocalStore(); offlineWrite = false;
  remote = data.emptyDatabase();
  remote.dogs = [{ id: 'other-dog', name: 'Other dog' } as Database['dogs'][number]];
  await store.hydrateFromServer('other-account');
  await store.retrySync();
  assert.equal(remote.reports.length, 0);
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  assert.ok(storage.get('abbys-dog-chej:outbox:empty-account')?.includes('legacy-only-report'));
});

test('lost import acknowledgement and failed removal retain the legacy source', async () => {
  store.resetLocalStore(); storage.clear();
  offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = false;
  const original = seedPreAccountData();
  remote = data.emptyDatabase(); revision = 0;
  await store.hydrateFromServer('empty-account');
  lostAck = true;
  await assert.rejects(store.importLegacyDatabase(), /pending/);
  assert.equal(remote.reports.filter(r => r.id === 'legacy-only-report').length, 1);
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  lostAck = false;
  await store.retrySync();
  assert.equal(remote.reports.filter(r => r.id === 'legacy-only-report').length, 1);
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);

  store.resetLocalStore(); storage.clear();
  seedPreAccountData(); remote = data.emptyDatabase(); revision = 0;
  await store.hydrateFromServer('empty-account');
  failLegacyRemoval = true;
  await assert.rejects(store.importLegacyDatabase(), /Remove denied/);
  assert.equal(remote.reports.filter(r => r.id === 'legacy-only-report').length, 1);
  assert.equal(storage.has('abbys-dog-chej:db:v1'), true);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);
  failLegacyRemoval = false;
});

test('unreadable legacy storage is never cleared or claimed by hydration', async () => {
  store.resetLocalStore(); storage.clear();
  offline = offlineWrite = lostAck = unauthorized = failStorage = failLegacyRemoval = failLegacyRead = false;
  const original = seedPreAccountData();
  remote = data.emptyDatabase();
  remote.dogs = [{ id: 'account-dog', name: 'Account dog' } as Database['dogs'][number]];
  revision = 0; failLegacyRead = true;
  await store.hydrateFromServer('account');
  failLegacyRead = false;
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);
});

test('failed explicit decline keeps pre-account data unclaimed for a retry', () => {
  store.resetLocalStore(); storage.clear();
  failLegacyRemoval = false; failLegacyRead = false;
  const original = seedPreAccountData();
  failLegacyRemoval = true;
  assert.throws(() => store.declineLegacyImport(), /Remove denied/);
  assert.equal(storage.get('abbys-dog-chej:db:v1'), original);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);
  failLegacyRemoval = false;
});

test('successful explicit decline does not report a redundant marker write failure', () => {
  store.resetLocalStore(); storage.clear();
  failLegacyRemoval = false; failLegacyRead = false; failLegacyClaim = false;
  seedPreAccountData();
  failLegacyClaim = true;
  assert.doesNotThrow(() => store.declineLegacyImport());
  assert.equal(storage.has('abbys-dog-chej:db:v1'), false);
  assert.equal(storage.has('abbys-dog-chej:db:v1:claimed'), false);
  failLegacyClaim = false;
});

test('editing the form after failed persistence updates privacy and skills on the same log', async () => {
  const dog = await setup(); const skill = store.getSyncState().blob.checklistItems[0];
  failStorage = true; offline = true;
  store.createReport(input(dog.id), 'retry-log'); await store.retrySync();
  store.createReport({ ...input(dog.id), redFlag: true, skillIds: [skill.id] }, 'retry-log');
  assert.equal(store.getSyncState().blob.reports.length, 1);
  assert.equal(store.getSyncState().blob.reports[0].visibility, 'private');
  assert.ok(store.getSyncState().blob.completions.some(c => c.checklistItemId === skill.id && c.inProgress));
  assert.throws(() => store.createReport(input('another-dog'), 'retry-log'));
  await store.retrySync(); failStorage = false; offline = false; await store.retrySync();
  assert.equal(remote.reports[0].visibility, 'private');
});

test('a token replaced by another tab cannot redirect pending data into that account', async () => {
  const dog = await setup(); offline = true;
  store.createReport(input(dog.id), 'abby-only'); await store.retrySync();
  const api = await vite.ssrLoadModule('/src/lib/api.ts');
  api.setToken('different-account-token'); offline = false;
  const previous = JSON.stringify(remote);
  await store.retrySync();
  assert.equal(JSON.stringify(remote), previous);
  assert.equal(store.getSyncState().status, 'auth');
  assert.ok(storage.get('abbys-dog-chej:outbox:abby')?.includes('abby-only'));
});

test('overlapping startup hydrations cannot strand an obsolete tab lock', async () => {
  await setup(); store.resetLocalStore();
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: {
    async request(_name: string, _options: unknown, callback: (lock: object) => Promise<void>) {
      await new Promise(resolve => setImmediate(resolve));
      return callback({});
    },
  } });
  try {
    const first = store.hydrateFromServer('abby');
    // Let first request start, then supersede it before its callback runs.
    await Promise.resolve();
    const second = store.hydrateFromServer('abby');
    let timer: ReturnType<typeof setTimeout>;
    await Promise.race([Promise.all([first, second]), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stranded lock')), 1000); })]).finally(() => clearTimeout(timer));
    assert.equal(store.getSyncState().status, 'synced');
  } finally {
    store.resetLocalStore();
    if (original) Object.defineProperty(globalThis.navigator, 'locks', original);
    else Reflect.deleteProperty(globalThis.navigator, 'locks');
  }
});

test('exact submitted record is confirmed despite device persistence failure', async () => {
  const dog = await setup(); failStorage = true; offlineWrite = true;
  const { report } = store.createReport(input(dog.id, 'Test log'), 'confirmed-log');
  const submitted = structuredClone(report);
  assert.equal(store.isReportServerConfirmed(submitted), false);
  await store.retrySync(); assert.equal(store.isReportServerConfirmed(submitted), false);
  offlineWrite = false; await store.retrySync();
  assert.equal(store.getSyncState().status, 'storage-error');
  assert.equal(store.isReportServerConfirmed(submitted), true);
  assert.equal(store.isReportServerConfirmed({ ...submitted, notes: 'Unsent later edit' }), false);
});

test('retry snapshot describes latest submitted fields, not the previous report object', async () => {
  const dog = await setup(); failStorage = true;
  store.createReport(input(dog.id, 'Earlier notes'), 'same-log'); await store.retrySync();
  offlineWrite = true;
  const latest = store.createReport(input(dog.id, 'Latest notes'), 'same-log');
  assert.equal(latest.report.notes, 'Latest notes');
  assert.equal(store.isReportServerConfirmed(latest.report), false);
  await store.retrySync(); assert.equal(store.isReportServerConfirmed(latest.report), false);
  offlineWrite = false; await store.retrySync();
  assert.equal(store.isReportServerConfirmed(latest.report), true);
  assert.equal(remote.reports.filter(r => r.id === 'same-log').length, 1);
});

test('profile conflicts open on server data even when the device cannot save the deferral', async () => {
  const dog = await setup();
  offline = true;
  store.updateDog(dog.id, { name: 'Device edit' });
  await store.retrySync();
  store.resetLocalStore();
  offline = false;
  remote.dogs[0].name = 'Server edit';
  const before = ++revision;
  failStorage = true;
  await store.hydrateFromServer('abby');
  assert.equal(store.getSyncState().status, 'storage-error');
  assert.equal(store.getSyncState().conflicts.length, 0);
  assert.equal(store.getSyncState().blob.dogs[0].name, 'Server edit');
  assert.equal(revision, before);
  assert.ok(storage.get('abbys-dog-chej:outbox:abby')?.includes('Device edit'));
  failStorage = false;
  await store.retrySync();
  assert.equal(await store.resumeSyncRecovery(), true);
  assert.equal(store.getSyncState().conflicts.length, 1);
  // Closing the page mid-review must not put the prompt back in front of the app.
  store.resetLocalStore();
  await store.hydrateFromServer('abby');
  assert.equal(store.getSyncState().conflicts.length, 0);
  assert.equal(await store.resumeSyncRecovery(), true);
  const conflict = store.getSyncState().conflicts[0];
  assert.equal((conflict.local as { name: string }).name, 'Device edit');
  assert.equal((conflict.remote as { name: string }).name, 'Server edit');
  assert.equal(revision, before);
});

test('entry still requires review when the server deleted an edited dog', async () => {
  const dog = await setup();
  offline = true;
  store.updateDog(dog.id, { name: 'Device edit' });
  await store.retrySync();
  store.resetLocalStore();
  offline = false;
  remote.dogs = [];
  revision++;
  await store.hydrateFromServer('abby');
  assert.equal(store.getSyncState().conflicts[0].id, dog.id);
  assert.equal(store.getSyncState().conflicts[0].remote, undefined);
});

test('a conflicting training log keeps mixed changes in review on entry', async () => {
  const dog = await setup();
  store.createReport(input(dog.id), 'practice-log');
  await store.retrySync();
  store.resetLocalStore();
  const base = structuredClone(remote);
  const local = structuredClone(base);
  local.dogs[0].name = 'Device edit';
  local.reports[0].notes = 'Device note';
  storage.set('abbys-dog-chej:outbox:abby', JSON.stringify({ base, local, revision: String(revision), batchId: 'mixed' }));
  remote.dogs[0].name = 'Server edit';
  remote.reports[0].notes = 'Server note';
  revision++;
  await store.hydrateFromServer('abby');
  assert.deepEqual(store.getSyncState().conflicts.map(c => c.collection).sort(), ['dogs', 'reports']);
});
