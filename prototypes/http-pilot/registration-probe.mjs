// Disposable discovery + registration only. No upstream, Worker, credentials or data.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { registrationWindow } from './registration.mjs'
import { verifiedCallback } from './registration-profiles.mjs'

const stableOrigin = 'https://tracker-dcr-lab.tanzer.systems'
const callback = verifiedCallback('muse')
const scope = 'training.logs:read'
const routes = new Map([
  ['/.well-known/oauth-authorization-server','issuer'],
  ['/.well-known/oauth-protected-resource/mcp','resource'],
  ['/mcp','challenge'], ['/oauth/register','registration'],
])
const deny = status=>new Response(null,{status})
const monotonic = ()=>performance.now()/1000

// Closed vocabulary only, even when registration fails.
function summary(body) {
  try {
    const data = JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(body))
    const grants = data.grant_types
    return {
      grants:grants===undefined ? 'omitted' :
        Array.isArray(grants) && grants.length===1 && grants[0]==='authorization_code' ? 'code' :
        Array.isArray(grants) && grants.length===2 && grants.includes('authorization_code') &&
          grants.includes('refresh_token') ? 'dual' : 'other',
      redirect:Array.isArray(data.redirect_uris) && data.redirect_uris.length===1 &&
        data.redirect_uris[0]===callback,
      publicAuth:data.token_endpoint_auth_method==='none',
    }
  } catch { return {grants:'malformed'} }
}

export async function probe(receipt,clock=monotonic,mode='quick') {
  if (!['quick','stable'].includes(mode)) throw Error('Unknown probe mode')
  const stable = mode==='stable'
  const start = clock()
  const deadline = start+1680
  let issuedAt
  let phase = 'verification', issuer, gate, until
  let attempts = 0, budget = 300
  const elapsed = ()=>Math.floor((clock()-start)*1000)
  function mark(next) {
    phase = next
    receipt({ms:elapsed(),phase})
  }
  function pin(origin) {
    const allowed = stable ? origin===stableOrigin : /^https:\/\/[a-z0-9-]{3,63}\.trycloudflare\.com$/.test(origin)
    if (issuer || !allowed || new URL(origin).origin!==origin) throw Error('Invalid origin')
    issuer = origin
    mark('verification')
  }
  function arm() {
    if (!issuer || phase!=='verification' || clock()+180>deadline-900) throw Error('Unavailable')
    until = clock()+180
    gate = registrationWindow({issuer,callback,deadline,
      clock:()=>phase==='closed' ? deadline : clock(),
      // Match the locked provider's 16-character public ID shape only.
      create:()=>{
        issuedAt = Math.floor(Date.now()/1000)
        return randomBytes(12).toString('base64url')
      }})
    mark('armed')
  }
  function invoke() {
    if (phase!=='armed' || !gate.open()) throw Error('Unavailable')
    mark('invocation')
  }
  function disarm() {
    if (phase!=='closed') mark('closed')
  }
  function expired() {
    if (clock()>=deadline || (gate && clock()>=until)) disarm()
    return phase==='closed'
  }
  async function route(req,event) {
    if (expired()) return deny(410)
    if (!issuer) return deny(503)
    if (event.route==='registration' && phase==='invocation' && ++attempts>16) return deny(429)
    const h = req.headers
    if (h.host!==issuer.slice(8) || h['x-forwarded-proto']!=='https' ||
        req.headersDistinct.host?.length!==1 || h.upgrade || h.authorization!==undefined ||
        h.cookie!==undefined || h['proxy-authorization']!==undefined ||
        (h.origin!==undefined && h.origin!==issuer)) return deny(403)
    // Match raw targets before any URL parsing or normalization.
    if (event.route==='denied')
      return deny(req.url==='/authorize' || req.url==='/oauth/token' ? 403 : 404)
    if (event.route==='registration') {
      if (phase!=='invocation') return deny(404)
      if (req.method!=='POST') return deny(405)
      if (h['content-encoding'] || h.trailer || req.headersDistinct['content-type']?.length!==1 ||
          !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type'])) return deny(400)
      const chunks = []
      let bytes = 0
      for await (const chunk of req) {
        if ((bytes+=chunk.length)>4096) return deny(413)
        chunks.push(chunk)
      }
      if (expired()) return deny(410)
      const body = Buffer.concat(chunks)
      Object.assign(event,summary(body))
      const response = await gate.register(Object.assign([body],{method:'POST',
        headers:{'content-type':'application/json'}}))
      if (expired()) return deny(410)
      if (response.status!==201) return response
      const data = await response.json()
      if (!/^[a-zA-Z0-9_-]{16}$/.test(data.client_id) || expired()) return deny(410)
      event.idShape = 'base64url16'
      // Window uses monotonic time. RFC 7591 requires an epoch timestamp.
      return Response.json({...data,client_id_issued_at:issuedAt},{status:201})
    }
    if (event.route==='challenge') {
      if (!['GET','POST'].includes(req.method)) return deny(405)
      // Never consume, proxy or reflect an MCP payload.
      return new Response(null,{status:401,headers:{
        'WWW-Authenticate':'Bearer resource_metadata="'+issuer+'/.well-known/oauth-protected-resource/mcp"'}})
    }
    if (req.method!=='GET') return deny(405)
    if (h['transfer-encoding'] || Number(h['content-length'] || 0)!==0) return deny(400)
    if (event.route==='resource') return Response.json({
      resource:issuer+'/mcp',authorization_servers:[issuer],scopes_supported:[scope]})
    return Response.json({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/oauth/token',
      response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],
      scopes_supported:[scope],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],
      ...(phase==='invocation' && attempts<16 && gate.open() ? {registration_endpoint:issuer+'/oauth/register'} : {})})
  }

  const server = createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
    if (--budget<0) return res.writeHead(429,{connection:'close'}).end()
    const method = ['GET','POST'].includes(req.method) ? req.method : 'other'
    const event = {ms:elapsed(),phase,method,route:routes.get(req.url) || 'denied'}
    try {
      const response = await route(req,event)
      const bytes = Buffer.from(await response.arrayBuffer())
      const headers = {'cache-control':'no-store',connection:'close','x-content-type-options':'nosniff'}
      for (const name of ['content-type','www-authenticate'])
        if (response.headers.has(name)) headers[name] = response.headers.get(name)
      res.writeHead(response.status,headers).end(bytes)
    } catch { res.writeHead(400,{connection:'close'}).end() }
    receipt({...event,status:res.statusCode})
  })
  server.maxConnections = 12
  server.setTimeout(12000,socket=>socket.destroy())
  server.on('upgrade',(_,socket)=>socket.destroy())
  server.on('connect',(_,socket)=>socket.destroy())
  server.on('checkContinue',(_,res)=>res.writeHead(417,{connection:'close'}).end())
  server.on('clientError',(_,socket)=>socket.destroy())
  await new Promise((resolve,reject)=>server.once('error',reject).listen(stable ? 18931 : 0,'127.0.0.1',resolve))
  function close() {
    disarm()
    server.close()
    server.closeAllConnections()
  }
  return {port:server.address().port,pin,arm,invoke,disarm,close}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args.length && (args.length!==1 || args[0]!=='--stable')) process.exit(2)
  const app = await probe(event=>console.log(JSON.stringify(event)),monotonic,args.length?'stable':'quick')
  if (args.length) app.pin(stableOrigin)
  console.log('Loopback only',app.port)
  const input = createInterface({input:process.stdin,terminal:false})
  const stop = setTimeout(()=>input.close(),1680000)
  let cutoff
  try {
    for await (const line of input) {
      if (line==='stop' || line==='disarm') break
      if (line==='arm') {
        app.arm()
        cutoff = setTimeout(()=>input.close(),180000)
      } else if (line==='invoke') app.invoke()
      else app.pin(line)
    }
  } catch { process.exitCode = 1 }
  finally {
    clearTimeout(stop)
    clearTimeout(cutoff)
    app.close()
    process.stdin.pause()
  }
}
