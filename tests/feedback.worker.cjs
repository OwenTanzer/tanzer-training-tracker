// Run from the repository root after installing the Worker dependencies.
// Use the runtime and bundler bundled with the locked Wrangler version.
const { Miniflare, Response } = require('../worker/node_modules/miniflare');
const { buildSync } = require('../worker/node_modules/esbuild');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { test } = require('node:test');

test('Worker saves to local D1 and delivers once across a restart', async () => {
  const script = buildSync({
    entryPoints: ['worker/src/index.ts'], format: 'esm', bundle: true, write: false,
  }).outputFiles[0].text;
  const d1Persist = fs.mkdtempSync(path.join(tmpdir(), 'tracker-d1-'));
  const alerts = [];
  const create = () => new Miniflare({
    modules: true, compatibilityDate: '2026-07-01', script, d1Databases: ['DB'], d1Persist,
    bindings: { ALLOWED_ORIGINS: '*', FEEDBACK_WEBHOOK: 'https://discord.com/api/webhooks/synthetic' },
    outboundService: async req => {
      alerts.push(await req.json());
      return Response.json({ id: 'local-receipt' });
    },
  });
  let mf = create();
  try {
    let db = await mf.getD1Database('DB');
    const schema = fs.readFileSync('worker/schema.sql', 'utf8').replace(/--.*/g, '');
    for (const sql of schema.split(';').filter(s => s.trim())) await db.prepare(sql).run();
    await db.prepare("INSERT INTO instructors VALUES ('a','tester','x','x',NULL,'2026-01-01')").run();
    await db.prepare("INSERT INTO sessions VALUES ('test','a','2026-01-01','2099-01-01')").run();
    const id = crypto.randomUUID();
    const send = () => mf.dispatchFetch('https://local.invalid/api/feedback', {
      method: 'POST', headers: { Authorization: 'Bearer test' },
      body: JSON.stringify({ id, kind: 'feedback', description: 'private fixture' }),
    });
    assert.equal((await send()).status, 200);
    const read = () => db.prepare('SELECT receipt, description FROM feedback WHERE id=?').bind(id).first();
    for (let n = 0; n < 100 && !(await read()).receipt; n++)
      await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal((await read()).receipt, 'local-receipt');
    await mf.dispose();
    mf = create();
    db = await mf.getD1Database('DB');
    assert.equal((await send()).status, 200);
    assert.equal((await read()).description, 'private fixture');
    assert.equal((await read()).receipt, 'local-receipt');
    assert.equal(alerts.length, 1);
    assert.ok(!alerts[0].content.includes('private fixture'));
  } finally {
    await mf.dispose();
    fs.rmSync(d1Persist, { recursive: true, force: true });
  }
});
