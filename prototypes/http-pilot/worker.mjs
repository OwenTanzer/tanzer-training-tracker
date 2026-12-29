import { WorkerEntrypoint } from 'cloudflare:workers'
import { OAuthAuthorizationServer, OAuthResourceServer } from '@cloudflare/workers-oauth-provider'
import { serve } from './reader.mjs'

const issuer = 'https://pilot.invalid'
const resource = issuer + '/mcp'
const callback = 'https://client.invalid/callback'
const scope = 'training.logs:read'
const auth = new OAuthAuthorizationServer({
  issuer, resources: [resource], scopesSupported: [scope],
  onError: () => {}, // Never log caller-controlled OAuth error descriptions.
  accessTokenTTL: 300, refreshTokenTTL: 900,
  clientIdMetadataDocumentEnabled: false, allowTokenExchangeGrant: false,
})
const deny = (status = 403) => new Response(null, { status })
const now = () => Math.floor(Date.now() / 1000)

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

// Only bind this named entrypoint to a trusted operator service.
export class PilotOperator extends WorkerEntrypoint {
  async register() {
    const client = await auth.getOAuthApi(this.env).createClient({
      redirectUris: [callback], tokenEndpointAuthMethod: 'none', clientName: 'Pilot client',
    })
    return client.clientId
  }

  async issue(client, tenant, challenge) {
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
    await this.env.PILOT_GRANTS.prepare(
      'UPDATE grants SET revoked=?, invitation=NULL WHERE id=? AND revoked IS NULL'
    ).bind(now(), id).run()
  }
}

async function authorize(request, env) {
  const api = auth.getOAuthApi(env)
  const url = new URL(request.url)
  if ([...url.searchParams.keys()].some(k => url.searchParams.getAll(k).length !== 1)) return deny()
  const grant = await api.parseAuthRequest(new Request(request.url))
  if (grant.redirectUri !== callback || grant.responseType !== 'code' || !grant.state
    || grant.scope.length !== 1 || grant.scope[0] !== scope || grant.resource !== resource
    || grant.codeChallengeMethod !== 'S256' || !grant.codeChallenge) return deny()
  if (request.method === 'GET') {
    return new Response(`<!doctype html><title>Training pilot</title>
      <h1>Allow read-only access to fictional December 2026 sessions?</h1>
      <p>Only continue with your own operator invitation for client.invalid. Access ends within 15 minutes.</p>
      <form method="post"><label>One-use invitation <input name="invite" type="password" autocomplete="off" required></label>
      <button>Allow fictional log access</button></form>`, {
      headers: { 'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" },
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
    headers.set('Referrer-Policy', 'no-referrer')
    return new Response(response.body, { status: response.status, headers })
  },
}
