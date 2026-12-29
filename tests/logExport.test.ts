import test from 'node:test';
import assert from 'node:assert/strict';
import { exportSource, makeLogExport } from '../src/lib/logExport.ts';

const dates = { from: '2026-12-01', through: '2026-12-29' };
const scope = { dog: 'internal', ...dates, notes: false };
const dogs = [{ id: 'internal', name: 'Private name' }, { id: 'second', name: 'Another' }];
const row = { dogId: 'internal', sessionDate: dates.from, createdDate: '2026-12-30T23:59:00Z',
  phase: 'Phase 2', authorInstructorId: 'author', visibility: 'shared', redFlag: false,
  notes: '=formula,"quotes"\r\n</pre>🐕', picture: 'sensitive.jpg', locationId: 'address',
  skillIds: ['a', 'b', 'a'], milestoneIds: ['m'], distractions: [{ severity: 'Mild', distractionId: 'id' }, { severity: 'private text' }] };

test('inclusive session days, stable dog aliases and closed field list', () => {
  const source = exportSource({ dogs, reports: [
    { ...row, sessionDate: dates.through }, { ...row, dogId: 'second' }, row,
    { ...row, sessionDate: '2026-11-30' }, { ...row, sessionDate: '2026-12-30' },
  ] }, 'author');
  const result = makeLogExport(source, scope);
  assert.deepEqual(result.sessions.map(s => s.sessionDate), [dates.from, dates.through]);
  assert.deepEqual(result.sessions[0], { dog: 'Dog 1', sessionDate: dates.from, phase: 'Phase 2',
    skillsWorkedOnCount: 2, milestonesWorkedOnCount: 1, distractionRatings: ['Mild'] });
  assert.deepEqual(makeLogExport(source, { ...scope, dog: null }).sessions.map(s => s.dog), ['Dog 1', 'Dog 2', 'Dog 2']);
  assert.equal(makeLogExport(source, { ...scope, dog: 'wrong' }).sessions.length, 0);
  assert.equal(makeLogExport(source, { ...scope, from: dates.through }).sessions.length, 1);
});

test('reject unowned, shared overlays, private flags, malformed dates, identifiers and unchecked free text', () => {
  const reports = [{ authorInstructorId: 'other' }, { authorInstructorId: null }, { authorInstructorId: undefined },
    { redFlag: true }, { visibility: 'private' }, { visibility: undefined }, { redFlag: undefined }, { dogId: 'unknown' },
    { phase: 'private text' }, { sessionDate: '2026-02-30' }].map(change => ({ ...row, ...change }));
  const source = exportSource({ dogs, reports, sharedReports: [row] }, 'author');
  assert.deepEqual(source.rows, []);
  assert.throws(() => exportSource({ dogs, reports }, ''));
  assert.throws(() => exportSource({ dogs: [...dogs, dogs[0]], reports }, 'author'));
  for (const from of ['2026-02-30', '', '2026-12-31']) assert.throws(() => makeLogExport(source, { ...scope, from }));
});

test('only opt-in notes round-trip as literal JSON strings', () => {
  const source = exportSource({ dogs, reports: [row] }, 'author');
  assert.doesNotMatch(JSON.stringify(makeLogExport(source, scope)), /formula|private|internal|address|author|sensitive/i);
  const text = JSON.stringify(makeLogExport(source, { ...scope, notes: true }));
  assert.equal(JSON.parse(text).sessions[0].notes, row.notes);
});
