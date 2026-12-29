// Miniflare only. No Wrangler entry, external bindings, or deployable client defaults.
import { WorkerEntrypoint } from 'cloudflare:workers'
import { OAuthResourceServer } from '@cloudflare/workers-oauth-provider'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { createConsent } from '../instructor-consent/consent.mjs'
import { authorizationServer, scope } from './oauth.mjs'
import { respond, result } from './reader.mjs'

const deny = () => new Response(null, { status: 403 })

export default class Integration extends WorkerEntrypoint {
  // RPC from the local harness only. No registration over HTTP.
  async register() {
    const { issuer, resource, callback } = this.env
    const api = authorizationServer(issuer, resource, 60).getOAuthApi(this.env)
    const { clientId } = await api.createClient({ redirectUris: [callback],
      tokenEndpointAuthMethod: 'none', clientName: 'Synthetic client' })
    await this.env.DB.prepare('INSERT OR IGNORE INTO registration VALUES (1,?)').bind(clientId).run()
    return clientId
  }

  async fetch(request) {
    try {
      const response = await this.route(request)
      const headers = new Headers(response.headers)
      headers.set('Cache-Control', 'no-store')
      headers.set('Referrer-Policy', 'no-referrer')
      headers.set('Content-Security-Policy', "frame-ancestors 'none'")
      return new Response(response.body, { status: response.status, headers })
    } catch { return deny() }
  }

  async route(request) {
    const env = this.env
    const { issuer, resource, callback, DB } = env
    const url = new URL(request.url)
    if (!url.hostname.endsWith('.invalid') || url.origin !== issuer ||
      (request.headers.has('Origin') && request.headers.get('Origin') !== issuer)) return deny()
    const auth = authorizationServer(issuer, resource, 60)
    const api = auth.getOAuthApi(env)
    const client = await DB.prepare('SELECT client FROM registration WHERE id=1').first('client')
    const service = createConsent(DB, { origin: issuer, issuer, callback, client, resource })
    if (url.pathname === "/account" && request.method === "GET") return new Response('<meta name="viewport" content="width=device-width"><main></main>', {headers:{"Content-Type":"text/html"}})
    if (url.pathname === '/authorize' && request.method === 'GET') {
      for (const key of url.searchParams.keys()) if (url.searchParams.getAll(key).length !== 1) return deny()
      const parsed = await api.parseAuthRequest(request)
      if (parsed.clientId !== client || parsed.redirectUri !== callback || parsed.resource !== resource ||
        parsed.scope.length !== 1 || parsed.scope[0] !== scope || parsed.codeChallengeMethod !== 'S256' ||
        parsed.responseType !== 'code' || !parsed.state) return deny()
      const nonce = crypto.randomUUID()
      await DB.prepare('INSERT INTO pending VALUES (?,?,unixepoch()+300,NULL)').bind(nonce,request.url).run()
      return new Response('<meta name="viewport" content="width=device-width"><main></main>', {
        headers: { 'Content-Type': 'text/html', 'Set-Cookie':
          '__Host-transaction=' + nonce + '; Max-Age=300; Secure; HttpOnly; SameSite=Strict; Path=/' },
      })
    }
    if (url.pathname === '/owner' && request.method === 'POST') {
      const { action, selection, id, decision } = await request.json()
      if (action === 'history') return Response.json(await service.history(request))
      if (action === 'revoke') return Response.json(await service.revoke(request,id))
      const nonce = request.headers.get('Cookie')?.match(/(?:^|; )__Host-transaction=([a-f0-9-]+)/)?.[1]
      if (!nonce) return deny()
      const pending = await DB.prepare('SELECT url,preview FROM pending WHERE nonce=? AND expires>unixepoch()')
        .bind(nonce).first()
      if (!pending) return deny()
      const parsed = await api.parseAuthRequest(new Request(pending.url))
      const binding = { issuer, resource: parsed.resource, client: parsed.clientId, callback: parsed.redirectUri,
        state: parsed.state, challenge: parsed.codeChallenge, method: parsed.codeChallengeMethod,
        scope: parsed.scope[0], responseType: parsed.responseType }
      if (action === 'preview') {
        const preview = await service.preview(request,binding,selection)
        const saved = await DB.prepare('UPDATE pending SET preview=? WHERE nonce=? AND preview IS NULL RETURNING preview')
          .bind(preview.id,nonce).first()
        return saved ? Response.json(preview) : deny()
      }
      if (action !== 'approve' || !id || id !== pending.preview) return deny()
      await service.approve(request,id,binding,decision)
      const grant = await service.redeem(id,binding)
      await DB.prepare('DELETE FROM pending WHERE nonce=?').bind(nonce).run()
      const { redirectTo } = await api.completeAuthorization({ request: parsed, userId: grant.subject,
        metadata: {}, props: { handle: grant.grant }, scope: [scope], revokeExistingGrants: false })
      return Response.json({ redirectTo })
    }
    if (url.pathname === '/oauth/token' || url.pathname === '/.well-known/oauth-authorization-server')
      return auth.fetch(request,env,this.ctx)
    if (url.href !== resource && url.pathname !== '/.well-known/oauth-protected-resource/mcp') return deny()
    const rs = new OAuthResourceServer({
      resourceMetadata: { resource, authorization_servers: [issuer] }, requiredScopes: [scope],
      validateToken: env => async (target,token) => {
        if (target !== resource) return null
        const data = await auth.validateToken(target,token,env)
        if (!data || data.clientId !== client || data.audience !== resource ||
          data.scope.length !== 1 || data.scope[0] !== scope) return null
        return data
      },
      handler: { async fetch(request, env, ctx) {
        const server = new McpServer({ name: 'scoped-training', version:'0.1' })
        server.registerTool('read_training_logs', { inputSchema:z.strictObject({}),
          annotations:{ readOnlyHint:true, openWorldHint:false } }, async () => {
          try {
            const data = await service.read({ subject:ctx.auth.userId, grant:ctx.props.handle,
              client:ctx.auth.clientId, audience:ctx.auth.audience, scope:ctx.auth.scope[0],
              issuer, expiresAt:ctx.auth.expiresAt })
            return result(data)
          } catch {
            return { isError:true, content:[{ type:'text', text:'Access denied' }] }
          }
        })
        return respond(request,server)
      } },
    })
    return rs.fetch(request,env,this.ctx)
  }
}
