// An offline policy simulator. There is deliberately no Tracker HTTP or database client.
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const day = z.iso.date();
const list = z.strictObject({});
const dog = z.string().regex(/^dog-[1-9][0-9]{0,2}$/);
const query = z.strictObject({ dog, from: day, through: day, limit: z.int().min(1).max(50).default(20) });
const phase = z.enum(['Phase 1', 'Phase 2', 'Phase 3', 'Phase 4']);
const row = z.strictObject({ sessionDate: day, phase, skillsWorkedOnCount: z.int().min(0).max(1000) });
const result = z.strictObject({ asOf: z.iso.datetime(), sessions: z.array(row).max(50), truncated: z.boolean() });
const roster = z.strictObject({ asOf: z.iso.datetime(), dogs: z.array(dog).max(10) });
const records = [
  { owner: 'A', author: 'A', dog: 'one', date: '2026-12-03', phase: 'Phase 1', skills: 2 },
  { owner: 'A', author: 'A', dog: 'one', date: '2026-12-17', phase: 'Phase 2', skills: 4 },
  { owner: 'A', author: 'A', dog: 'one', date: '2026-12-28', phase: 'Phase 2', skills: 3 },
  { owner: 'B', author: 'B', dog: 'one', date: '2026-12-03', phase: 'Phase 4', skills: 9 },
  { owner: 'A', author: 'B', dog: 'one', date: '2026-12-03', phase: 'Phase 4', skills: 8 },
  { owner: 'A', author: 'A', dog: 'other', date: '2026-12-03', phase: 'Phase 4', skills: 7 },
  { owner: 'A', author: 'A', dog: 'one', date: '2026-11-30', phase: 'Phase 4', skills: 6 },
].map(r => ({ ...r, visibility: 'shared', redFlag: false, notes: 'fixture-only secret' }));
records.push({ ...records[0], visibility: 'private' }, { ...records[1], redFlag: true });

const dayMs = 86400000;
const audience = 'urn:example:fictional-training-logs';
const scope = 'training.logs:read';
const deny = () => { throw new Error('Unavailable for this connection.'); };

// Only the local test harness binds an identity. No tool can mint a grant,
// select a principal, access another connection, or change permissions.
export function fictionalConnection({
  owner = 'A', now = Date.now, audit = () => {},
  // Test-only stand-in for the output of a trusted authentication layer.
  principal = { subject: owner, audience, scope },
} = {}) {
  if (!['A', 'B'].includes(owner)) deny();
  const grant = { subject: owner, audience, scope, expires: now() + 15 * 60_000,
    from: '2026-12-01', through: '2026-12-31', dogs: new Map([['dog-1', 'one']]) };
  let revoked = false;
  const actor = Object.freeze({ ...principal });
  const record = event => audit({ grant: 'fixture-' + owner, ...event });
  function read(operation, args) {
    const instant = now();
    const asOf = new Date(instant).toISOString();
    let output;
    try {
      if (revoked || instant >= grant.expires || actor.subject !== grant.subject ||
          actor.audience !== grant.audience || actor.scope !== grant.scope) deny();
      if (operation === 'list_training_dogs') {
        list.parse(args);
        output = roster.parse({ asOf, dogs: [...grant.dogs.keys()] });
      } else if (operation === 'read_training_logs') {
        const { dog, from, through, limit } = query.parse(args);
        const id = grant.dogs.get(dog);
        if (!id || from < grant.from || through > grant.through || from > through ||
          Date.parse(through) - Date.parse(from) >= 31 * dayMs) deny();
        const rows = records.filter(r => r.owner === actor.subject && r.author === actor.subject &&
          r.dog === id && r.visibility === 'shared' && r.redFlag === false && r.date >= from && r.date <= through)
          .sort((a, b) => a.date.localeCompare(b.date));
        output = result.parse({ asOf, truncated: rows.length > limit, sessions: rows.slice(0, limit).map(r =>
          ({ sessionDate: r.date, phase: r.phase, skillsWorkedOnCount: r.skills })) });
      } else deny();
    } catch {
      record({ at: asOf, operation: ['list_training_dogs', 'read_training_logs'].includes(operation) ? operation : 'unknown', outcome: 'denied' });
      deny();
    }
    record({ at: asOf, operation, outcome: 'allowed', count: output.sessions?.length ?? output.dogs.length });
    return output;
  }
  return { read, revoke: () => { revoked = true; } };
}

export function createServer(connection) {
  const server = new McpServer({ name: 'fictional-training-reader', version: '0.1.0' });
  function tool(name, description, inputSchema, outputSchema) {
    server.registerTool(name, {
      description, inputSchema, outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    }, args => {
      try {
        const data = connection.read(name, args);
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
      } catch {
        return { isError: true, content: [{ type: 'text', text: 'Unavailable for this connection.' }] };
      }
    });
  }
  tool('list_training_dogs', 'List fictional dog aliases in this connection.', list, roster);
  tool('read_training_logs', 'Read fictional session dates, phases and skill counts. Inclusive December 2026 dates only.', query, result);
  return server;
}
