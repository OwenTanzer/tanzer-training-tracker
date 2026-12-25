import test from 'node:test';
import assert from 'node:assert/strict';
import type { Dog } from '../src/types.ts';
import { isRetired, retirementChange } from '../src/lib/retirement.ts';
import { dogStatistics } from '../src/lib/milestoneAnalytics.ts';
import { isCurrentlyAssigned, isDogNeedingAttention } from '../src/lib/dailyWork.ts';
import { merge, applyChoice, SyncEngine } from '../src/lib/sync.ts';

const legacy = {
  id: 'one', name: 'Indigo', folderId: 'f', passBackCopies: [],
  graduated: false, released: false, graduationProgress: 30, excludedFromStats: false,
} as Dog;
const at = '2026-07-01T00:00:00Z';

test('legacy dogs stay assigned until retirement, restore retains both intervals', () => {
  assert(!isRetired(legacy));
  assert(isCurrentlyAssigned(legacy));
  const first = { ...legacy, ...retirementChange(legacy, at, '  note  ') };
  assert(!isCurrentlyAssigned(first));
  assert(!isDogNeedingAttention(first, 'f', {}));
  const restored = { ...first, ...retirementChange(first, at) };
  assert(isCurrentlyAssigned(restored));
  assert(isRetired(first));
  const again = retirementChange(restored, at, '  ');
  assert.deepEqual(again.retirements?.map(r => r.reason), ['note', null]);
  assert(isRetired(again));
});

test('retirement never infers trainer attribution, graduation, release or exclusion', () => {
  for (const [fields, expected] of [
    [{}, null],
    [{ graduationProgress: 100 }, null],
    [{ graduated: true, graduationProgress: 100 }, 100],
    [{ released: true }, 0],
    [{ released: true, excludedFromStats: true }, 0],
  ] as const) {
    const dog = { ...legacy, ...fields };
    const before = dogStatistics([dog]);
    for (const reason of [undefined, 'Outside training', 'Training decision']) {
      const retired = { ...dog, ...retirementChange(dog, at, reason) };
      const stats = dogStatistics([retired]);
      assert.deepEqual(stats.overall, before.overall);
      assert.equal(stats.overall.percent, expected);
      assert.deepEqual(stats.refined, before.refined);
      assert.equal(stats.lists.active.length, 0);
      assert.deepEqual(stats.lists.retired, [retired]);
      assert.deepEqual(stats.lists.all, [retired]);
    }
  }
});

test('a concurrent dog edit requires review and a separate new log survives resolution', () => {
  const base = { dogs: [legacy], reports: [] };
  const retired = { ...legacy, ...retirementChange(legacy, at) };
  const local = { ...base, dogs: [retired] };
  const remote = { dogs: [{ ...legacy, name: 'Updated' }], reports: [{ id: 'log', dogId: legacy.id }] };
  const { conflicts, blob } = merge(base, local, remote);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].remote, remote.dogs[0]);
  assert.deepEqual(conflicts[0].local, retired);
  applyChoice(blob, conflicts[0], conflicts[0].local);
  assert.deepEqual(blob.dogs, [retired]);
  assert.deepEqual(blob.reports, remote.reports);
});

test('later career retirement retains 1 of 2, incomplete unrelated retirement stays neutral', () => {
  const grad = { ...legacy, graduated: true, graduationProgress: 100 };
  const released = { ...legacy, id: 'two', released: true };
  const later = { ...grad, ...retirementChange(grad, at) };
  const early = { ...legacy, id: 'three', ...retirementChange(legacy, at, 'Unrelated') };
  const expected = { graduated: 1, released: 1, percent: 50 };
  for (const dogs of [[grad, released], [later, released], [later, released, early]]) {
    const stats = dogStatistics(dogs);
    assert.deepEqual(stats.overall, expected);
    assert.deepEqual(stats.refined, expected);
    assert.deepEqual(stats.lists.active, []);
  }
  const stats = dogStatistics([later, { ...released, excludedFromStats: true }, early]);
  assert.deepEqual(stats.overall, expected);
  assert.equal(stats.refined.percent, 100);
});

test('reviewing a deferred old profile cannot silently overwrite newer graduation and retirement', async () => {
  const old = { dogs: [legacy] };
  const current = { dogs: [{ ...legacy, graduated: true, graduationProgress: 100, ...retirementChange(legacy, at) }] };
  let writes = 0;
  const engine = new SyncEngine({
    read: async () => ({ blob: current, updatedAt: '2' }),
    write: async () => { writes++; return { updatedAt: '3' }; },
    persist: () => true, changed() {}, diagnostic() {},
  }, {
    base: current, local: current, revision: '2', batchId: 'fixture',
    deferred: [{ base: old, local: { dogs: [{ ...legacy, name: 'Old edit' }] } }],
  });
  try {
    assert(await engine.resumeRecovery());
    assert.equal(engine.status, 'conflict');
    assert.equal(engine.conflicts.length, 1);
    assert.deepEqual(engine.conflicts[0].remote, current.dogs[0]);
    assert.equal(writes, 0);
    assert(engine.resolve(0, 'remote'));
    await engine.flush();
    assert.deepEqual(engine.local, current);
    assert.equal(writes, 0);
  } finally {
    engine.stop();
  }
});
