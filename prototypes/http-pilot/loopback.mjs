// Local compatibility trial only. This process never starts a tunnel.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { registrationWindow } from './registration.mjs'
import { verifiedCallback } from './registration-profiles.mjs'

const paths = new Map([
  ['/.well-known/oauth-protected-resource/mcp',['GET']],
  ['/.well-known/oauth-authorization-server',['GET']],
  ['/authorize',['GET','POST']], ['/oauth/token',['POST']], ['/mcp',['GET','POST']],
])
const reject = status => new Response(null,{status})
const seconds = () => Math.floor(Date.now()/1000)

export async function listen(clock=seconds) {
  let registration, mf, operator, issuer, client, grant, activating = false, active = false
  const pending = new Map()
  const deadline = clock()+1800
  let budget = 300

  function pin(origin) {
    if (issuer || !/^https:\/\/[a-z0-9-]{3,63}\.trycloudflare\.com$/.test(origin))
      throw Error('Invalid or already pinned issuer')
    issuer = origin
  }

  const activate = callback => initialise(callback,false)
  const arm = async profile => initialise(verifiedCallback(profile),true)
  async function initialise(callback,dynamic) {
    if (dynamic && clock()+900>=deadline) throw Error('Registration unavailable')
    if (!issuer || activating || mf || clock()+900>deadline) throw Error('Activation unavailable')
    const target = new URL(callback)
    if (target.protocol!=='https:' || target.href!==callback || target.username || target.password ||
        callback.includes('*') || /[?#]/.test(callback) || target.port || target.search || target.hash || !target.hostname.includes('.') ||
        target.hostname.endsWith('.trycloudflare.com')) throw Error('Check callback')
    activating = true // reserve this activation before the first await
    const bundle = await build({entryPoints:['worker.mjs'],bundle:true,write:false,
      format:'esm',conditions:['worker','workerd'],external:['node:*','cloudflare:*'],
      define:{__FICTIONAL_TRIAL__:JSON.stringify({issuer,callback,dynamic,until:deadline,pairing:true})}})
    const isolated = {modules:true,compatibilityDate:'2026-07-01',
      outboundService:()=>new Response(null,{status:403})}
    mf = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',cf:false,workers:[
      {...isolated,name:'pilot',script:bundle.outputFiles[0].text,
        compatibilityFlags:['nodejs_compat','global_fetch_strictly_public'],
        kvNamespaces:['OAUTH_KV'],d1Databases:['PILOT_GRANTS'],
        ratelimits:{TRIAL_LIMIT:{namespace_id:'1',simple:{limit:60,period:60}}}},
      {...isolated,name:'private',serviceBindings:{ADMIN:{name:'pilot',entrypoint:'PilotOperator'}},
        script:`import { WorkerEntrypoint } from 'cloudflare:workers'
          export default class extends WorkerEntrypoint {
            register(grants){return this.env.ADMIN.register(grants)}
            issue(client,challenge){return this.env.ADMIN.issue(client,'A',challenge)}
            revoke(id){return this.env.ADMIN.revoke(id)}
          }`},
    ]}))
    const db = await mf.getD1Database('PILOT_GRANTS','pilot')
    await db.prepare(await readFile('schema.sql','utf8')).run()
    operator = await mf.getWorker('private')
    if (dynamic) {
      registration = registrationWindow({issuer,callback,clock,deadline,
        create:async grants=>{ client = await operator.register(grants); return client }})
    } else client = await operator.register()
    active = true
    return client
  }

  async function approve(code) {
    const item = pending.get(code)
    if (!active || grant || !item || item.until<=clock() || clock()+900>deadline) throw Error('Denied')
    grant = {code}
    const {invitation,id} = await operator.issue(client,item.challenge)
    grant = {code,id,invitation}
  }

  async function revoke() {
    if (!grant?.id) throw Error('No grant')
    await operator.revoke(grant.id)
    grant = {revoked:true}
    pending.clear()
  }

  async function route(req) {
    if (clock()>=deadline) return reject(410)
    if (!issuer) return reject(503)
    if (--budget<0) return reject(429)
    if (req.headers.host!==new URL(issuer).host || req.headers['x-forwarded-proto']!=='https' ||
        req.headers.upgrade || (req.headers.origin && req.headers.origin!==issuer)) return reject(403)
    const path = req.url.split('?')[0]
    if (active && registration && req.url==='/oauth/register') return registration.register(req)
    if (!paths.has(path) || (path!=='/authorize' && path!==req.url)) return reject(404)
    if (!paths.get(path).includes(req.method)) return reject(405)
    if (req.url.length>4096) return reject(414)
    if (!active) {
      const scope = ['training.logs:read']
      if (path==='/.well-known/oauth-authorization-server') return Response.json({
        issuer, authorization_endpoint:issuer+'/authorize', token_endpoint:issuer+'/oauth/token',
        response_types_supported:['code'], grant_types_supported:['authorization_code','refresh_token'],
        scopes_supported:scope, code_challenge_methods_supported:['S256'],
        token_endpoint_auth_methods_supported:['none'],
      })
      if (path==='/.well-known/oauth-protected-resource/mcp') return Response.json({
        resource:issuer+'/mcp', authorization_servers:[issuer], scopes_supported:scope,
      })
      if (path==='/mcp') return new Response(null,{status:401,headers:{
        'WWW-Authenticate':'Bearer resource_metadata="'+issuer+'/.well-known/oauth-protected-resource/mcp"',
      }})
      return reject(403)
    }
    if (registration && !client && (path==='/authorize' || path==='/oauth/token')) return reject(403)
    const url = new URL(issuer+req.url)
    const headers = new Headers()
    for (const key of ['accept','content-type','origin','authorization','mcp-protocol-version']) {
      if (req.headers[key]) headers.set(key,req.headers[key])
    }
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      if ((size+=chunk.length)>16384) return reject(413)
      chunks.push(chunk)
    }
    let body = req.method==='POST' ? Buffer.concat(chunks) : undefined
    if (path==='/authorize') {
      if (registration && (url.searchParams.get('resource')!==issuer+'/mcp' ||
          url.searchParams.get('scope')!=='training.logs:read')) return reject(403)
      if (url.searchParams.get('client_id')!==client) return reject(403)
      if (req.method==='POST') {
        const item = pending.get(grant?.code)
        if (!item || !grant.invitation || item.until<=clock() || item.path!==req.url ||
            req.headers.origin!==issuer || body.toString()!=='decision=allow' ||
            req.headers.cookie?.split(/; */).includes('__Host-flow='+item.nonce)!==true) return reject(403)
        body = new URLSearchParams({invite:grant.invitation}).toString()
        pending.clear()
        delete grant.invitation
      }
    }
    const response = await mf.dispatchFetch(url.href,{method:req.method,headers,body,redirect:'manual'})
    if (path==='/.well-known/oauth-authorization-server' && response.ok && registration?.open()) {
      return Response.json({...await response.json(),registration_endpoint:issuer+'/oauth/register'})
    }
    if (path!=='/authorize' || req.method!=='GET' || !response.ok) return response
    for (const [key,item] of pending) if (item.until<=clock()) pending.delete(key)
    if (pending.size>=12 || grant) return reject(429)
    const nonce = randomUUID()
    const code = randomUUID().slice(0,8)
    pending.set(code,{nonce,path:req.url,challenge:url.searchParams.get('code_challenge'),until:clock()+300})
    const output = new Headers(response.headers)
    output.delete('content-length')
    output.set('Set-Cookie','__Host-flow='+nonce+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=300')
    return new Response((await response.text()).replace('PAIRING_REFERENCE',code),{headers:output})
  }

  const server = createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
    try {
      const response = await route(req)
      const body = Buffer.from(await response.arrayBuffer())
      const headers = {'cache-control':'no-store','x-content-type-options':'nosniff'}
      for (const name of ['content-type','content-security-policy','referrer-policy','location','set-cookie',
        'www-authenticate','allow','mcp-protocol-version']) {
        if (response.headers.has(name)) headers[name] = response.headers.get(name)
      }
      res.writeHead(response.status,headers).end(body)
    } catch { res.writeHead(400).end() }
  })
  server.maxConnections = 12
  server.setTimeout(12000,socket=>socket.destroy())
  server.on('upgrade',(_,socket)=>socket.destroy())
  server.on('connect',(_,socket)=>socket.destroy())
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  async function close() {
    active = false
    server.close()
    server.closeAllConnections()
    pending.clear()
    await mf?.dispose()
  }
  return {port:server.address().port,pin,activate,arm,approve,revoke,close}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const trial = await listen()
  const input = createInterface({input:process.stdin})
  console.log('Loopback only',trial.port)
  const timer = setTimeout(()=>input.close(),1800000)
  try {
    for await (const line of input) {
      if (line==='stop') break
      if (line==='revoke') { await trial.revoke(); console.log('Revoked') }
      else if (/^approve [a-f0-9]{8}$/.test(line)) {
        await trial.approve(line.slice(8))
        console.log('Approved for one submission')
      } else if (line.startsWith('arm-dcr ')) {
        await trial.arm(line.slice(8))
        console.log('Restricted registration armed')
      } else if (line.startsWith('activate ')) {
        console.log('Public client ID',await trial.activate(line.slice(9)))
      } else {
        trial.pin(line)
        console.log('Discovery only')
      }
    }
  } finally { clearTimeout(timer); await trial.close() }
}
