import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { createHash,randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { listen } from './loopback.mjs'

for (const mode of ['static','omitted','code','refresh'])
test(mode+' client, operator pairing, grant enforcement, JSON-only MCP and shutdown', async t=>{
  let now = Math.floor(Date.now()/1000)
  const issuer = 'https://fictional-local.trycloudflare.com'
  const dynamic = mode!=='static'
  const refresh = mode==='static' || mode==='refresh'
  const callback = dynamic ? 'https://agent.meta.ai/api/hatch/oauth/callback' : 'https://client.invalid/return'
  const resource = issuer+'/mcp'
  const trial = await listen(()=>now)
  t.after(()=>trial.close())
  function local(url,init={}) {
    const headers = Object.fromEntries(new Headers(init.headers))
    return new Promise((resolve,reject)=>{
      const req = request({host:'127.0.0.1',port:trial.port,method:init.method||'GET',
        path:String(url).replace(issuer,''),headers:{host:new URL(issuer).host,'x-forwarded-proto':'https',...headers}},
      res=>{
        const chunks = []
        res.on('data',c=>chunks.push(c))
        res.on('end',()=>resolve(new Response(chunks.length?Buffer.concat(chunks):null,
          {status:res.statusCode,headers:res.headers})))
      })
      req.on('error',reject)
      req.end(init.body)
    })
  }
  assert.equal((await local(resource)).status,503)
  assert.throws(()=>trial.pin('https://spoof.invalid'))
  trial.pin(issuer)
  assert.throws(()=>trial.pin(issuer))
  const discovery = await local(resource,{method:'POST',body:'{}'})
  assert.equal(discovery.status,401)
  const advertised = discovery.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1]
  const initial = await (await local(advertised)).json()
  assert.equal(initial.resource,resource)
  const authorization = issuer+'/.well-known/oauth-authorization-server'
  const before = await (await local(authorization)).json()
  assert.equal(before.issuer,issuer)
  assert.equal(before.registration_endpoint,undefined)
  for (const path of ['/activate','/register','/issue','/oauth/register','/approve','/operator'])
    assert.equal((await local(path,{method:'POST'})).status,404)
  assert.equal((await local(before.authorization_endpoint)).status,403)
  assert.equal((await local(before.token_endpoint,{method:'POST'})).status,403)
  await assert.rejects(trial.approve('12345678'))
  await assert.rejects(trial.activate('https://client.invalid/*'))
  let client
  if (dynamic) {
    await trial.arm('muse')
    const grant_types = mode==='omitted' ? undefined :
      refresh ? ['refresh_token','authorization_code'] : ['authorization_code']
    const registered = await local('/oauth/register',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({redirect_uris:[callback],token_endpoint_auth_method:'none',grant_types})})
    assert.equal(registered.status,201)
    client = (await registered.json()).client_id
  } else client = await trial.activate(callback)
  await assert.rejects(trial.activate(callback))
  if (!dynamic) assert.equal((await local('/oauth/register')).status,404)
  for (const path of ['/register','/issue','/revoke','/operator','/private','/cdn-cgi/handler/scheduled',
    '/authorize/../mcp','//other.invalid/','/mcp?url=anything','/'])
    assert.equal((await local(path)).status,404)
  for (const headers of [{host:'other.invalid'},{'x-forwarded-proto':'http'},{origin:'https://evil.invalid'}])
    assert.equal((await local(resource,{headers})).status,403)
  assert.equal((await local(resource)).status,405)
  assert.equal((await local(resource,{method:'POST',body:'x'.repeat(16385)})).status,413)
  const unauth = await local(resource,{method:'POST',body:'{}',headers:{'x-forwarded-host':'evil.invalid'}})
  assert.equal(unauth.status,401)
  const meta = unauth.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1]
  assert.equal(meta,issuer+'/.well-known/oauth-protected-resource/mcp')
  const info = await (await local(meta)).json()
  assert.equal(info.resource,resource)
  assert.deepEqual(info.authorization_servers,[issuer])
  const as = await (await local(issuer+'/.well-known/oauth-authorization-server')).json()
  for (const key of ['issuer','authorization_endpoint','token_endpoint'])
    assert.equal(as[key],before[key])
  assert.equal(as.issuer,issuer)
  assert.equal(as.registration_endpoint,dynamic ? issuer+'/oauth/register' : undefined)
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = crypto.randomUUID()
  const authorize = as.authorization_endpoint+'?'+new URLSearchParams({client_id:client,redirect_uri:callback,
    resource,state,response_type:'code',scope:'training.logs:read',code_challenge_method:'S256',code_challenge:challenge})
  const page = await local(authorize)
  const cookie = page.headers.get('set-cookie').split(';')[0]
  const html = await page.text()
  assert.ok(!html.includes('name="invite"'))
  const code = html.match(/<strong>([a-f0-9]{8})<\/strong>/)[1]
  const post = (url,body,session='')=>local(url,{method:'POST',headers:{
    'content-type':'application/x-www-form-urlencoded',origin:issuer,cookie:session},body})
  assert.equal((await post(authorize,'decision=allow',cookie)).status,403)
  await trial.approve(code)
  await assert.rejects(trial.approve(code))
  assert.equal((await post(authorize,'decision=allow')).status,403)
  assert.equal((await post(authorize+'&x=1','decision=allow',cookie)).status,403)
  const approval = await post(authorize,'decision=allow',cookie)
  assert.equal(approval.status,303)
  assert.equal((await post(authorize,'decision=allow',cookie)).status,403)
  const redirect = new URL(approval.headers.get('location'))
  assert.equal(redirect.origin+redirect.pathname,callback)
  assert.equal(redirect.searchParams.get('state'),state)
  const token = await post(as.token_endpoint,new URLSearchParams({code:redirect.searchParams.get('code'),
    grant_type:'authorization_code',code_verifier:verifier,client_id:client,resource,redirect_uri:callback}).toString())
  assert.equal(token.status,200)
  const tokens = await token.json()
  assert.ok(tokens.access_token)
  assert.equal('refresh_token' in tokens,refresh)
  const renewal = await post(as.token_endpoint,new URLSearchParams({client_id:client,resource,
    grant_type:'refresh_token',refresh_token:tokens.refresh_token || tokens.access_token}).toString())
  const renewed = await renewal.json()
  if (refresh) {
    assert.equal(renewal.status,200)
    assert.ok(renewed.access_token && renewed.refresh_token)
  } else {
    assert.equal(renewal.status,400)
    assert.equal(renewed.error,'invalid_grant')
    assert.ok(!renewed.access_token && !renewed.refresh_token)
  }
  const access_token = refresh ? renewed.access_token : tokens.access_token
  const sdk = new Client({name:'local',version:'1'})
  const responses = []
  await sdk.connect(new StreamableHTTPClientTransport(new URL(resource),{
    fetch:async (url,init)=>{
      const res = await local(url,init)
      responses.push([res.status,res.headers.get('content-type')])
      return res
    },requestInit:{headers:{authorization:'Bearer '+access_token}},
  }))
  assert.equal((await sdk.listTools()).tools.length,2)
  const result = await sdk.callTool({name:'read_training_logs',arguments:{
    dog:'dog-1',from:'2026-12-01',through:'2026-12-31'}})
  assert.deepEqual(result.structuredContent.sessions.map(r=>r.skillsWorkedOnCount),[2,4,3])
  assert.ok(responses.filter(([s])=>s===200).every(([,type])=>type.startsWith('application/json')))
  assert.ok(responses.every(([,type])=>!type?.includes('text/event-stream')))
  await trial.revoke()
  await assert.rejects(sdk.listTools())
  assert.equal(responses.at(-1)[0],401)
  await sdk.close()
  now+=1800
  assert.equal((await local(resource)).status,410)
})
