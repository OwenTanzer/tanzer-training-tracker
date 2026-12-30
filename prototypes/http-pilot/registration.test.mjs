import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { listen } from './loopback.mjs'
import { registrationWindow } from './registration.mjs'

const issuer = 'https://fictional-local.trycloudflare.com'
const callback = 'https://agent.meta.ai/api/hatch/oauth/callback'
const resource = issuer+'/mcp'
const metadata = '/.well-known/oauth-authorization-server'
const endpoint = '/oauth/register'
const policy = {redirect_uris:[callback],token_endpoint_auth_method:'none',
  scope:'training.logs:read',grant_types:['authorization_code','refresh_token'],response_types:['code']}
const json = {'content-type':'application/json'}

async function fixture(t) {
  let now = Math.floor(Date.now()/1000)
  const trial = await listen(()=>now)
  t.after(()=>trial.close())
  trial.pin(issuer)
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
  const register = (data=policy,headers=json)=>local(endpoint,{method:'POST',headers,
    body:typeof data==='string'?data:JSON.stringify(data)})
  const discover = async()=> (await local(metadata)).json()
  return {local,trial,register,discover,advance:n=>{now+=n}}
}

test('discovery and static activation have no registration route',async t=>{
  const {trial,discover,register,local} = await fixture(t)
  await assert.rejects(trial.arm(callback))
  assert.equal((await discover()).registration_endpoint,undefined)
  assert.equal((await register()).status,404)
  assert.equal((await local('/arm-dcr')).status,404)
  assert.ok(await trial.activate('https://client.invalid/return'))
  await assert.rejects(trial.arm('muse'))
  assert.equal((await discover()).registration_endpoint,undefined)
  assert.equal((await register()).status,404)
})

test('one public client, same issuer, consent still required and only S256 with exact resource',async t=>{
  const {trial,local,discover,register,advance} = await fixture(t)
  await trial.arm('muse')
  await assert.rejects(trial.activate(callback))
  const doc = await discover()
  assert.equal(doc.issuer,issuer)
  assert.equal(doc.registration_endpoint,issuer+endpoint)
  assert.equal((await local('/authorize')).status,403)
  assert.equal((await register(policy,{...json,host:'wrong.invalid'})).status,403)
  assert.equal((await register(policy,{...json,origin:'https://wrong.invalid'})).status,403)
  for (const grant_types of [[],null,['refresh_token'],['authorization_code','authorization_code']])
    assert.equal((await register({...policy,grant_types})).status,400)
  assert.equal((await register({...policy,client_secret:'ignored'})).status,400)
  const replies = await Promise.all([register(),register({...policy,client_name:'ignored',resource}),
    register({redirect_uris:[callback],token_endpoint_auth_method:'none',grant_types:policy.grant_types})])
  for (const reply of replies) {
    assert.equal(reply.status,201)
    assert.equal(reply.headers.get('cache-control'),'no-store')
  }
  assert.equal((await register({...policy,grant_types:undefined})).status,400)
  assert.equal((await register({...policy,grant_types:['authorization_code']})).status,400)
  const result = await replies[0].json()
  const {client_id,client_id_issued_at} = result
  assert.ok(client_id && Number.isInteger(client_id_issued_at))
  assert.deepEqual(result,{...policy,client_id,client_id_issued_at})
  for (const reply of replies.slice(1)) assert.deepEqual(await reply.json(),result)
  assert.equal((await local('/mcp',{method:'POST',headers:json,body:'{}'})).status,401)
  const auth = overrides=>'/authorize?'+new URLSearchParams({client_id,resource,
    state:'fictional',response_type:'code',scope:policy.scope,redirect_uri:callback,
    code_challenge_method:'S256',code_challenge:'A'.repeat(43),...overrides})
  for (const changes of [{client_id:'other'},{resource:resource+'/'},{code_challenge_method:'plain'},
    {code_challenge:''},{scope:'write'},{redirect_uri:callback+'/'}]) {
    assert.ok((await local(auth(changes))).status>=400)
  }
  advance(180)
  assert.equal((await discover()).registration_endpoint,undefined)
  assert.equal((await register()).status,404)
  await assert.rejects(trial.arm('muse'))
  const page = await local(auth())
  assert.equal(page.status,200)
  assert.match(await page.text(),/Confirm this connection/)
  assert.equal((await local(auth(),{method:'POST',headers:{origin:issuer},body:'decision=allow'})).status,403)
  advance(1620)
  assert.equal((await local(auth())).status,410)
})

test('reject invalid or ambiguous metadata and bound the window',async t=>{
  const {trial,register,discover} = await fixture(t)
  await trial.arm('muse')
  for (const invalid of [{redirect_uris:[callback,callback]},{redirect_uris:[callback+'?x']},
    {redirect_uris:['https://*.meta.ai/api/hatch/oauth/callback']},{redirect_uris:[callback+'/']},
    {redirect_uris:['https://other.invalid/']},{token_endpoint_auth_method:'client_secret_basic'},
    {token_endpoint_auth_method:undefined},{scope:'training.logs:read write'},{resource:issuer},
    {grant_types:['client_credentials']},{response_types:['token']},{jwks_uri:issuer}]) {
    assert.equal((await register({...policy,...invalid})).status,400)
  }
  assert.equal((await register('{')).status,400)
  assert.equal((await register('{"scope":"write",'+JSON.stringify(policy).slice(1))).status,400)
  assert.equal((await register('x'.repeat(4097))).status,413)
  assert.equal((await register(policy,{...json,authorization:'invalid'})).status,400)
  assert.equal((await register()).status,429)
  assert.equal((await discover()).registration_endpoint,undefined)
})

test('ambiguous creation failure closes registration permanently',async()=>{
  let calls = 0
  const gate = registrationWindow({issuer,callback,clock:()=>1,deadline:1801,
    create:async()=>{ calls++; throw Error('private') }})
  const req = ()=>Object.assign([Buffer.from(JSON.stringify(policy))],{method:'POST',headers:json})
  const results = await Promise.all([gate.register(req()),gate.register(req())])
  assert.equal(calls,1)
  assert.equal(results[0].status,503)
  assert.equal(gate.open(),false)
  assert.equal((await gate.register(req())).status,404)
})

test('omission and explicit code-only share one ID and cannot upgrade',async t=>{
  const {trial,register} = await fixture(t)
  await trial.arm('muse')
  const code = ['authorization_code']
  const replies = await Promise.all([undefined,code].map(grant_types=>register({...policy,grant_types})))
  const [first,second] = await Promise.all(replies.map(r=>r.json()))
  assert.ok(first.client_id)
  assert.deepEqual(first.grant_types,code)
  assert.deepEqual(first,second)
  assert.equal((await register()).status,400)
})

test('racing conflicting policies cannot share or replace the winning registration',async()=>{
  for (const first of [undefined,policy.grant_types]) {
    const calls = []
    const gate = registrationWindow({issuer,callback,clock:()=>1,deadline:1801,
      create:async grants=>{ calls.push(grants); return 'fictional' }})
    const send = grant_types=>gate.register(Object.assign(
      [Buffer.from(JSON.stringify({...policy,grant_types}))],{method:'POST',headers:json}))
    const [accepted,conflict] = await Promise.all([send(first),send(first ? undefined : policy.grant_types)])
    assert.equal(accepted.status,201)
    assert.equal(conflict.status,400)
    const expected = first ?? ['authorization_code']
    assert.deepEqual((await accepted.json()).grant_types,expected)
    assert.deepEqual(calls,[expected])
  }
})
