import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
let vite: Awaited<ReturnType<typeof createServer>>;
let worker: typeof import('../worker/src/index.ts').default;
before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false } });
  worker = (await vite.ssrLoadModule('/worker/src/index.ts')).default;
});
after(async () => { await vite.close(); });
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

test('authenticated feedback persists once, retries alerts and isolates records', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const schema = readFileSync('worker/schema.sql', 'utf8');
  db.exec(schema);
  db.exec(schema);
  db.exec(`INSERT INTO instructors VALUES ('a','tester','x','x',NULL,'2026-01-01');
    INSERT INTO sessions VALUES ('test','a','2026-01-01','2099-01-01');
    INSERT INTO instructor_data VALUES ('a','{}','original')`);
  const env = { ALLOWED_ORIGINS: '*', DB: { prepare(sql: string) {
    const statement = db.prepare(sql);
    return { bind(...args: string[]) {
      return {
        first: () => statement.get(...args),
        run: () => ({ success: true, meta: statement.run(...args) }),
      };
    } };
  } }, FEEDBACK_WEBHOOK: 'https://discord.com/api/webhooks/fixture' } as unknown as Parameters<typeof worker.fetch>[1];
  const alerts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.searchParams.get('wait'), 'true');
    alerts.push(String(options.body));
    return alerts.length === 1 ? new Response(null, { status: 503 }) : Response.json({ id: 'received' });
  });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) } as ExecutionContext;
  const id = crypto.randomUUID();
  const send = (patch = {}, token = 'test') => worker.fetch(new Request('https://test.invalid/api/feedback', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token },
    body: JSON.stringify({ id, kind: 'bug', description: 'private fixture', ...patch }),
  }), env, ctx);
  assert.equal((await send({}, 'invalid')).status, 401);
  for (const patch of [{ kind: 'other' }, { description: ' ' }, { description: 'x'.repeat(2001) }, { screen: '/private' }])
    assert.equal((await send(patch)).status, 400);
  assert.deepEqual(await (await send()).json(), { id });
  assert.deepEqual(await (await send()).json(), { id });
  assert.equal((await send({ description: 'different' })).status, 409);
  await Promise.all(pending);
  assert.equal(alerts.length, 1);
  assert.ok(!alerts[0].includes('private fixture'));
  assert.equal(db.prepare('SELECT count(*) AS n FROM feedback').get()?.n, 1);
  assert.equal(db.prepare('SELECT description FROM feedback').get()?.description, 'private fixture');
  assert.equal(db.prepare('SELECT receipt FROM feedback').get()?.receipt, null);
  db.exec('UPDATE feedback SET next_attempt=0');
  await worker.scheduled({} as ScheduledEvent, env);
  await worker.scheduled({} as ScheduledEvent, env);
  assert.equal(alerts.length, 2);
  assert.equal(db.prepare('SELECT receipt FROM feedback').get()?.receipt, 'received');
  assert.equal(db.prepare('SELECT updated_at FROM instructor_data').get()?.updated_at, 'original');
  db.exec('PRAGMA query_only=ON');
  assert.equal((await send({ id: crypto.randomUUID() })).status, 500);
});
