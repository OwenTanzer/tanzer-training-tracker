import { WorkerEntrypoint } from 'cloudflare:workers'
import { authorizationServer, scope } from './oauth.mjs'
import { OAuthResourceServer } from '@cloudflare/workers-oauth-provider'
import { serve } from './reader.mjs'

const trial = typeof __FICTIONAL_TRIAL__ === 'undefined' ? null : __FICTIONAL_TRIAL__
const issuer = trial ? trial.issuer : 'https://pilot.invalid'
const resource = issuer + '/mcp'
const callback = trial ? trial.callback : 'https://client.invalid/callback'
const auth = authorizationServer(issuer, resource, 300, trial?.dynamic)
const deny = (status = 403) => new Response(null, { status })
const now = () => Math.floor(Date.now() / 1000)

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

// Only bind this named entrypoint to a trusted operator service.
export class PilotOperator extends WorkerEntrypoint {
  // Only the named service binding receives these requests.
  async fetch(request) {
    if (request.method !== 'POST' || request.url !== 'https://operator.invalid/') return deny()
    const { action, client, challenge } = await request.json()
    if (action === 'register') return Response.json({ client:await this.register() })
    if (action === 'issue') return Response.json(await this.issue(client,'A',challenge))
    if (action === 'revoke' && client) {
      await this.revoke(client)
      return Response.json({ revoked:true })
    }
    return deny()
  }

  async register(grantTypes) {
    if (trial && !(now() < trial.until)) throw Error('Trial closed')
    if (trial?.dynamic && !(grantTypes?.length === 1 && grantTypes[0] === 'authorization_code' ||
        grantTypes?.length === 2 && grantTypes[0] === 'authorization_code' && grantTypes[1] === 'refresh_token'))
      throw Error('Invalid registration policy')
    const client = await auth.getOAuthApi(this.env).createClient({
      ...(trial?.dynamic ? {grantTypes} : {}),
      redirectUris: [callback], tokenEndpointAuthMethod: 'none', clientName: 'Pilot client',
    })
    return client.clientId
  }

  async issue(client, tenant, challenge) {
    if (trial && !(now() + 900 <= trial.until)) throw Error('Too late to issue')
    if (!['A', 'B'].includes(tenant) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)
      || !(await auth.getOAuthApi(this.env).lookupClient(client))) throw new Error('Invalid grant')
    await this.env.PILOT_GRANTS.prepare('DELETE FROM grants WHERE expires<=?').bind(now()).run()
    const id = crypto.randomUUID()
    const invitation = crypto.randomUUID()
    const expires = now() + 900
    await this.env.PILOT_GRANTS.prepare(
      'INSERT INTO grants (id,client,tenant,challenge,invitation,expires) VALUES (?,?,?,?,?,?)'
    ).bind(id, client, tenant, challenge, await digest(invitation), expires).run()
    return { id, invitation, expires }
  }

  async revoke(id) {
    const row = await this.env.PILOT_GRANTS.prepare(
      'UPDATE grants SET revoked=?, invitation=NULL WHERE id=? AND revoked IS NULL RETURNING id'
    ).bind(now(), id).first()
    if (!row) throw Error('No unrevoked grant')
  }
}

async function authorize(request, env) {
  const api = auth.getOAuthApi(env)
  const url = new URL(request.url)
  if ([...url.searchParams.keys()].some(k => url.searchParams.getAll(k).length !== 1)) return deny()
  const grant = await api.parseAuthRequest(new Request(request.url))
  if (grant.redirectUri !== callback || grant.responseType !== 'code' || !grant.state
    || grant.scope.length !== 1 || grant.scope[0] !== scope || grant.resource !== resource
    || grant.codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(grant.codeChallenge)) return deny()
  if (request.method === 'GET') {
    return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Training pilot</title>
      <style>body{max-width:32rem;margin:8vh auto;padding:1rem;font:1rem/1.5 system-ui;color:#173745;overflow-wrap:anywhere}h1{font-size:1.45rem}input,button{box-sizing:border-box;width:100%;min-height:48px;padding:.6rem;font:inherit;margin:.4rem 0;border:1px solid #21675c;border-radius:.5rem}button{background:#21675c;color:white}</style>
      <h1>Allow read-only access to fictional December 2026 sessions?</h1>
      ${trial?.pairing ? `<p>Confirm this connection to ${new URL(callback).hostname} with the operator.
      Share only the public reference <strong>PAIRING_REFERENCE</strong>. Wait for confirmation before continuing.</p>
      <form method="post"><input type="hidden" name="decision" value="allow">` : `
      <p>Only continue with your own operator invitation for ${new URL(callback).hostname}. Access ends within 15 minutes.</p>
      <p>Give the operator only this public challenge from the connection you started. Keep the page address private.</p>
      <code>${grant.codeChallenge}</code>
      <form method="post"><label>One-use invitation <input name="invite" type="password" autocomplete="off" required></label>`}
      <button>Allow fictional log access</button></form>`, {
      headers: { 'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" },
    })
  }
  if (request.method !== 'POST' || request.headers.get('Origin') !== issuer) return deny()
  const invite = new URLSearchParams(await request.text()).get('invite')
  if (!invite) return deny()
  const row = await env.PILOT_GRANTS.prepare(
    'UPDATE grants SET invitation=NULL WHERE invitation=? AND client=? AND challenge=? AND expires>? RETURNING id,tenant'
  ).bind(await digest(invite), grant.clientId, grant.codeChallenge, now() + 600).first()
  if (!row) return deny()
  const { redirectTo } = await api.completeAuthorization({
    request: grant, userId: row.tenant, metadata: {}, props: { id: row.id },
    scope: [scope], revokeExistingGrants: false,
  })
  return Response.redirect(redirectTo, 303)
}

const mcp = new OAuthResourceServer({
  resourceMetadata: { resource, authorization_servers: [issuer] },
  requiredScopes: [scope],
  validateToken: env => async (target, token) => {
    if (target !== resource) return null
    const data = await auth.validateToken(resource, token, env)
    if (!data || data.audience !== resource || data.scope.length !== 1 || data.scope[0] !== scope) return null
    const active = await env.PILOT_GRANTS.prepare(
      'UPDATE grants SET requests=requests+1, last_used=? WHERE id=? AND client=? AND tenant=? AND invitation IS NULL AND revoked IS NULL AND expires>? AND requests<100 RETURNING id'
    ).bind(now(), data.props.id, data.clientId, data.userId, now()).first()
    return active ? data : null
  },
  handler: { fetch: (request, env, ctx) => serve(request, ctx.auth.userId) },
})

async function route(request, env, ctx) {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  if (url.origin !== issuer || (origin !== null && origin !== issuer)) return deny()
  if (trial) {
    if (!(now() < trial.until)) return deny(410)
    if (url.href.length > 4096) return deny(414)
    if (!env.TRIAL_LIMIT || !(await env.TRIAL_LIMIT.limit({ key:'trial' })).success) return deny(429)
  }
  if (url.pathname !== '/authorize' && url.search) return deny(400)
  if (request.method === 'POST') {
    const reader = request.body?.getReader()
    if (!reader) return deny(400)
    const body = new Uint8Array(16384)
    let offset = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (offset + value.length > body.length) return deny(413)
      body.set(value, offset)
      offset += value.length
    }
    request = new Request(request.url, { method: 'POST', headers: request.headers, body: body.slice(0, offset) })
  } else if (request.method !== 'GET') return deny(405)
  switch (url.pathname) {
    case '/authorize': return authorize(request, env)
    case '/mcp':
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
      return mcp.fetch(request, env, ctx)
    case '/.well-known/oauth-protected-resource/mcp': return mcp.fetch(request, env, ctx)
    case '/.well-known/oauth-authorization-server':
    case '/oauth/token':
      return auth.fetch(request, env, ctx)
    default: return deny(404)
  }
}

export default {
  async fetch(request, env, ctx) {
    let response
    try { response = await route(request, env, ctx) } catch { response = deny(400) }
    const headers = new Headers(response.headers)
    headers.set('Cache-Control', 'no-store')
    headers.set('Referrer-Policy', 'same-origin')
    return new Response(response.body, { status: response.status, headers })
  },
}
