import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const issuer = 'https://pilot.invalid'
const resource = issuer + '/mcp'
const scope = 'training.logs:read'
const callback = 'https://client.invalid/callback'
const query = { dog: 'dog-1', from: '2026-12-01', through: '2026-12-31' }

test('isolated Worker', async t => {
  const bundle = await build({ entryPoints: ['worker.mjs'], bundle: true, write: false,
    format: 'esm', conditions: ['worker', 'workerd'], external: ['node:*','cloudflare:*'] })
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [
    { name: 'pilot', modules: true, script: bundle.outputFiles[0].text,
      compatibilityDate: '2026-07-01', compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
      outboundService: () => new Response(null, { status: 403 }),
      d1Databases: ['PILOT_GRANTS'], kvNamespaces: ['OAUTH_KV'] },
    { name: 'operator', modules: true, compatibilityDate: '2026-07-01',
      serviceBindings: { ADMIN: { name: 'pilot', entrypoint: 'PilotOperator' } },
      script: `import { WorkerEntrypoint } from 'cloudflare:workers'
        export default class extends WorkerEntrypoint {
          register() { return this.env.ADMIN.register() }
          issue(...args) { return this.env.ADMIN.issue(...args) }
          revoke(id) { return this.env.ADMIN.revoke(id) }
        }` },
  ] }))
  t.after(() => mf.dispose())
  const operator = await mf.getWorker('operator')
  const db = await mf.getD1Database('PILOT_GRANTS', 'pilot')
  await db.prepare(await readFile('schema.sql', 'utf8')).run()
  const get = (path, init) => mf.dispatchFetch(new URL(path, issuer).href, { redirect: 'manual', ...init })
  const post = (path, args) => get(path, { method: 'POST', headers: {
    Origin: issuer, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(args).toString() })
  const rpc = (token, method, params, headers) => get(resource, { method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    ...(token && { Authorization: 'Bearer ' + token }), ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const call = (token, args = query) => rpc(token, 'tools/call', { name: 'read_training_logs', arguments: args })
  const client = await operator.register()
  const other = await operator.register()
  const metadata = await (await get('/.well-known/oauth-authorization-server')).json()
  assert.equal(metadata.issuer, issuer)
  assert.equal(metadata.token_endpoint, issuer + '/oauth/token')
  assert.equal((await (await get('/.well-known/oauth-protected-resource/mcp')).json()).resource, resource)
  const denied = await call()
  assert.equal(denied.status, 401)
  assert.match(denied.headers.get('www-authenticate'), /resource_metadata=/)
  assert.equal((await get('/issue')).status, 404)
  assert.equal((await get('/mcp')).status, 405)
  assert.equal((await get('https://other.invalid/mcp')).status, 403)

  async function login(tenant, negative = false) {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const grant = await operator.issue(client, tenant, challenge)
    const form = { invite: grant.invitation }
    const path = (extra = {}) => '/authorize?' + new URLSearchParams({
      client_id: client, response_type: 'code', redirect_uri: callback, scope,
      state: 'test-state', resource, code_challenge: challenge, code_challenge_method: 'S256', ...extra })
    if (negative) {
      for (const extra of [{ client_id: other }, { resource: issuer + '/else' },
        { scope: 'write' }, { redirect_uri: 'https://else.invalid' }, { code_challenge: 'a'.repeat(43) }]) {
        assert.ok((await post(path(extra), form)).status >= 400)
      }
    }
    assert.equal((await get(path())).status, 200)
    const consent = await post(path(), form)
    assert.equal(consent.status, 303)
    assert.equal((await post(path(), form)).status, 403)
    const redirect = new URL(consent.headers.get('location'))
    assert.equal(redirect.searchParams.get('state'), 'test-state')
    const exchange = extra => post(metadata.token_endpoint, { client_id: client, resource,
      grant_type: 'authorization_code', code: redirect.searchParams.get('code'),
      code_verifier: verifier, redirect_uri: callback, ...extra })
    if (negative) {
      assert.ok((await exchange({ client_id: other })).status >= 400)
      assert.ok((await exchange({ resource: issuer + '/else' })).status >= 400)
      assert.ok((await exchange({ code_verifier: 'b'.repeat(43) })).status >= 400)
    }
    const res = await exchange()
    assert.equal(res.status, 200)
    const token = await res.json()
    assert.ok(token.access_token && token.expires_in <= 300)
    return { id: grant.id, token: token.access_token, refresh: token.refresh_token }
  }

  const a = await login('A', true)
  const b = await login('B')
  const sdk = new Client({ name: 'general-client', version: '1' })
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    fetch: (url, options) => get(url, options),
    requestInit: { headers: { Authorization: 'Bearer ' + a.token } },
  })
  await sdk.connect(transport)
  assert.equal((await sdk.listTools()).tools.length, 2)
  const dogs = await sdk.callTool({ name: 'list_training_dogs', arguments: {} })
  assert.deepEqual(dogs.structuredContent.dogs, ['dog-1'])
  await sdk.close()
  const init = await rpc(a.token, 'initialize', { protocolVersion: '2025-11-25',
    clientInfo: { name: 'test', version: '1' }, capabilities: {} })
  assert.equal(init.status, 200)
  assert.equal((await init.json()).result.protocolVersion, '2025-11-25')
  const tools = await rpc(a.token, 'tools/list', {})
  assert.deepEqual((await tools.json()).result.tools.map(tool => tool.name), ['list_training_dogs','read_training_logs'])
  const read = async (token, args) => {
    const response = await call(token, args)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return (await response.json()).result.structuredContent
  }
  assert.deepEqual((await read(a.token)).sessions.map(row => row.skillsWorkedOnCount), [2,4,3])
  assert.deepEqual((await read(b.token)).sessions.map(row => row.skillsWorkedOnCount), [9])
  assert.equal((await read(a.token, { ...query, limit: 1 })).truncated, true)
  assert.equal((await read(a.token, { ...query, from: '2026-12-28' })).sessions.length, 1)
  for (const args of [{tenant:'B'}, {dog:'dog-2'}, {limit:51}, {from:'2026-11-30'}]) {
    const reply = await (await call(a.token, { ...query, ...args })).json()
    assert.ok(reply.error || reply.result.isError)
  }
  assert.equal((await rpc(a.token,'tools/list',{}, { Origin:'https://other.invalid' })).status, 403)
  assert.equal((await get(resource, { method: 'POST', body: 'x'.repeat(16385) })).status, 413)
  const bind = async (column, value) => db.prepare('UPDATE grants SET ' + column + '=? WHERE id=?').bind(value,a.id).run()
  await bind('tenant', 'B')
  assert.equal((await call(a.token)).status, 401)
  await bind('tenant', 'A')
  await bind('client', other)
  assert.equal((await call(a.token)).status, 401)
  await bind('client', client)
  await bind('requests', 99)
  assert.equal((await call(a.token)).status, 200)
  assert.equal((await call(a.token)).status, 401)
  await bind('requests', 10)
  assert.equal((await call(a.token)).status, 200)
  await operator.revoke(a.id)
  assert.equal((await call(a.token)).status, 401)
  assert.ok(a.refresh)
  const refreshed = await post(metadata.token_endpoint, {
    grant_type: 'refresh_token', refresh_token: a.refresh, client_id: client, resource,
  })
  if (refreshed.ok) {
    const refreshedToken = (await refreshed.json()).access_token
    assert.ok(refreshedToken)
    assert.equal((await call(refreshedToken)).status, 401)
  } else assert.equal(refreshed.status, 400)
  assert.equal((await call(b.token)).status, 200)
  await db.prepare('UPDATE grants SET expires=0 WHERE id=?').bind(b.id).run()
  assert.equal((await call(b.token)).status, 401)
})
