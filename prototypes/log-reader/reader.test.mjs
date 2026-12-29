import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createServer, fictionalConnection } from './reader.mjs';

const logs = 'read_training_logs', dogs = 'list_training_dogs';
const args = { dog: 'dog-1', from: '2026-12-01', through: '2026-12-31' };
const client = () => new Client({ name: 'generic-fixture-client', version: '1.0.0' });

test('stdio client discovers two tools and reads a bounded fictional result', async () => {
  const c = client();
  try {
    await c.connect(new StdioClientTransport({ command: process.execPath, args: ['server.mjs'], stderr: 'ignore' }));
    const { tools } = await c.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), [dogs, logs]);
    assert(tools.every(t => t.annotations.readOnlyHint));
    assert.deepEqual((await c.callTool({ name: dogs, arguments: {} })).structuredContent.dogs, ['dog-1']);
    const response = await c.callTool({ name: logs, arguments: args });
    assert.equal(response.structuredContent.sessions.length, 3);
    assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
    assert.doesNotMatch(JSON.stringify(response), /secret|owner|author|token|notes|private/i);
    assert.equal((await c.callTool({ name: logs, arguments: { ...args, owner: 'B' } })).isError, true);
  } finally { await c.close(); }
});

test('revocation is enforced on every call, even on the same open transport', async () => {
  const connection = fictionalConnection();
  const server = createServer(connection), c = client();
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(a), c.connect(b)]);
    assert.equal((await c.callTool({ name: logs, arguments: args })).structuredContent.sessions.length, 3);
    connection.revoke();
    for (const [name, input] of [[logs, args], [dogs, {}]]) {
      const denied = await c.callTool({ name, arguments: input });
      assert.equal(denied.isError, true);
      assert.equal(denied.structuredContent, undefined);
    }
  } finally { await c.close(); await server.close(); }
});

test('owner, authorship, privacy, dog, date, limit, audit and expiration', () => {
  const events = [];
  let time = Date.parse('2026-12-29T10:00:00Z');
  const a = fictionalConnection({ audit: e => events.push(e), now: () => time });
  const b = fictionalConnection({ owner: 'B' });
  const counts = c => c.read(logs, args).sessions.map(r => r.skillsWorkedOnCount);
  assert.deepEqual(counts(a), [2, 4, 3]);
  assert.deepEqual(counts(b), [9]);
  assert.equal(a.read(logs, { ...args, limit: 1 }).truncated, true);
  assert.equal(a.read(logs, { ...args, from: '2026-12-17', through: '2026-12-17' }).sessions.length, 1);
  for (const extra of [{ owner: 'B' }, { dog: 'dog-2' }, { token: 'secret' }, { from: '2026-11-30' },
    { through: '2027-01-01' }, { limit: 51 }, { limit: 0 }, { through: '2026-12-32' }, { from: '2026-12-31', through: '2026-12-01' }]) {
    assert.throws(() => a.read(logs, { ...args, ...extra }), /Unavailable/);
  }
  assert.throws(() => a.read('unknown-secret', {}));
  time += 900000;
  assert.throws(() => a.read(dogs, {}));
  assert.throws(() => a.read(logs, args));
  assert.equal(events.length, 15);
  assert.doesNotMatch(JSON.stringify(events), /secret|dog-1|owner|token|notes/);
  assert.throws(() => fictionalConnection({ audit: () => { throw new Error('audit unavailable'); } }).read(logs, args));
});

test('a different principal, audience or scope cannot use the fixture grant', () => {
  const identity = { subject: 'A', audience: 'urn:example:fictional-training-logs', scope: 'training.logs:read' };
  for (const change of [{ subject: 'B' }, { audience: 'other' }, { scope: 'training.logs:write' }]) {
    const c = fictionalConnection({ principal: { ...identity, ...change } });
    assert.throws(() => c.read(dogs, {}), /Unavailable/);
    assert.throws(() => c.read(logs, args), /Unavailable/);
  }
});
