import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { probe } from './registration-probe.mjs'

const host = 'fictional-local.trycloudflare.com'
const issuer = 'https://'+host
const metadata = '/.well-known/oauth-authorization-server'
const resource = '/.well-known/oauth-protected-resource/mcp'
const endpoint = '/oauth/register'
const policy = {redirect_uris:['https://agent.meta.ai/api/hatch/oauth/callback'],
  token_endpoint_auth_method:'none',client_name:'DO_NOT_RECORD'}
const json = {'content-type':'application/json','x-test':'DO_NOT_RECORD'}
async function fixture(t) {
  let now = 0
  const events = []
  const app = await probe(event=>events.push(event),()=>now)
  t.after(()=>app.close())
  function send(path,method='GET',body='',headers={}) {
    return new Promise((resolve,reject)=>{
      const req = request({host:'127.0.0.1',port:app.port,method,path,
        headers:{host,'x-forwarded-proto':'https',...headers}},res=>{
        let text = ''
        res.on('data',c=>{text+=c})
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}))
      })
      req.on('error',reject)
      req.end(body)
    })
  }
  const register = (data=policy,headers=json)=>send(endpoint,'POST',JSON.stringify(data),headers)
  const discover = async()=>JSON.parse((await send(metadata)).text)
  return {app,events,send,register,discover,advance:n=>{now+=n}}
}

test('pin, verification, readiness, invocation and terminal disarm',async t=>{
  const {app,send,register,discover,advance,events} = await fixture(t)
  assert.equal((await send(metadata)).status,503)
  assert.throws(()=>app.pin(issuer+'/'))
  app.pin(issuer)
  assert.throws(()=>app.pin(issuer))
  assert.throws(app.invoke)
  assert.equal((await discover()).registration_endpoint,undefined)
  assert.equal(JSON.parse((await send(resource)).text).resource,issuer+'/mcp')
  assert.equal((await register()).status,404)
  advance(10)
  app.arm()
  assert.equal((await register()).status,404)
  assert.equal((await discover()).registration_endpoint,undefined)
  advance(2)
  app.invoke()
  assert.equal((await discover()).registration_endpoint,issuer+endpoint)
  assert.throws(app.invoke)
  const first = await register()
  assert.equal(first.status,201)
  const data = JSON.parse(first.text)
  assert.match(data.client_id,/^[A-Za-z0-9_-]{16}$/)
  assert.ok(Math.abs(data.client_id_issued_at-Date.now()/1000)<5)
  assert.deepEqual(data.grant_types,['authorization_code'])
  assert.ok(!first.text.includes('DO_NOT_RECORD'))
  assert.equal((await register({...policy,grant_types:['authorization_code','refresh_token']})).status,400)
  assert.deepEqual(JSON.parse((await register({...policy,grant_types:['authorization_code']})).text),data)
  assert.equal((await send('/authorize?state=DO_NOT_RECORD')).status,404)
  assert.equal((await register(policy,{...json,cookie:'DO_NOT_RECORD'})).status,403)
  assert.equal((await send(endpoint,'POST','DO_NOT_RECORD',json)).status,400)
  assert.ok(events.some(e=>e.route==='issuer' && e.phase==='verification' && e.ms===0))
  assert.ok(events.some(e=>e.route==='issuer' && e.phase==='invocation' && e.ms===12000))
  assert.deepEqual(events.filter(e=>e.grants).map(e=>e.grants),['omitted','dual','code','malformed'])
  for (const value of ['DO_NOT_RECORD',host,'127.0.0.1',data.client_id,'https:', 'cookie','x-test'])
    assert.ok(!JSON.stringify(events).includes(value))
  app.disarm()
  assert.throws(app.arm)
  assert.equal((await register()).status,410)
  assert.equal((await send(metadata)).status,410)
})

test('no authorization, data, operator or ambiguous routes even after registration',async t=>{
  const {app,send,register} = await fixture(t)
  app.pin(issuer)
  app.arm()
  app.invoke()
  assert.equal((await register()).status,201)
  for (const method of ['GET','POST']) {
    for (const path of ['/authorize','/oauth/token']) assert.equal((await send(path,method)).status,403)
    for (const path of ['/','/data','/revoke','/issue','/operator','/activate','/approve','/register',
      '/oauth/revoke','/oauth/register?','/oauth/register/','/oauth%2fregister','/mcp?token=x',
      '/.well-known/../mcp','//mcp','/%6dcp','/mcp#x','/mcp;','https://'+host+'/mcp'])
      assert.equal((await send(path,method)).status,404,path)
    const res = await send('/mcp',method,method==='POST'?'DO_NOT_RECORD':'')
    assert.equal(res.status,401)
    assert.equal(res.text,'')
    assert.equal(res.headers['www-authenticate'],'Bearer resource_metadata="'+issuer+resource+'"')
  }
  for (const headers of [{host:'wrong.invalid'},{origin:'https://other.invalid'},
    {authorization:'Bearer DO_NOT_RECORD'},{'x-forwarded-proto':'http'}])
    assert.equal((await send(metadata,'GET','',headers)).status,403)
  assert.equal((await send(metadata,'GET','x',{'content-length':1})).status,400)
  assert.equal((await send(resource,'POST')).status,405)
  assert.equal((await send(endpoint)).status,405)
  assert.equal((await send('/mcp','OPTIONS')).status,405)
})

test('strict metadata and one bounded client with no grants',async t=>{
  const {app,register,discover} = await fixture(t)
  app.pin(issuer)
  app.arm()
  app.invoke()
  for (const data of [{scope:'write'},{redirect_uris:['https://other.invalid/']},
    {token_endpoint_auth_method:'client_secret_post'},{client_secret:'DO_NOT_RECORD'}])
    assert.equal((await register({...policy,...data})).status,400)
  assert.equal((await register('x'.repeat(4096))).status,413)
  const dual = {...policy,grant_types:['authorization_code','refresh_token']}
  const replies = await Promise.all(Array.from({length:11},()=>register(dual)))
  assert.ok(replies.every(r=>r.status===201 && r.text===replies[0].text))
  assert.deepEqual(Object.keys(JSON.parse(replies[0].text)).sort(),['client_id','client_id_issued_at',
    'grant_types','redirect_uris','response_types','scope','token_endpoint_auth_method'])
  assert.equal((await register(dual)).status,429)
  assert.equal((await discover()).registration_endpoint,undefined)
})

test('expiry starts at arm, never extends, and late arming fails',async t=>{
  const {app,advance,register} = await fixture(t)
  app.pin(issuer)
  app.arm()
  advance(179)
  app.invoke()
  assert.equal((await register()).status,201)
  advance(1)
  assert.equal((await register()).status,410)
  assert.throws(app.arm)
  const late = await fixture(t)
  late.app.pin(issuer)
  late.advance(601)
  assert.throws(late.app.arm)
  late.advance(1079)
  assert.equal((await late.send(metadata)).status,410)
})

test('private stdin lifecycle terminates listener and emits no input values', {timeout:5000},async t=>{
  const child = spawn(process.execPath,['registration-probe.mjs'],{stdio:'pipe'})
  t.after(()=>{ if (child.exitCode===null) child.kill() })
  const done = once(child,'close')
  let errors = ''
  child.stderr.on('data',c=>{errors+=c})
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
  const first = (await lines.next()).value
  assert.match(first,/^Loopback only [0-9]+$/)
  const port = Number(first.split(' ').at(-1))
  child.stdin.write(issuer+'\narm\ninvoke\n')
  for (const phase of ['verification','armed','invocation']) {
    const event = JSON.parse((await lines.next()).value)
    assert.deepEqual(event,{ms:event.ms,phase})
  }
  function check() {
    return new Promise((resolve,reject)=>{
      const req = request({host:'127.0.0.1',port,path:metadata,headers:{host,'x-forwarded-proto':'https'}},
        res=>{res.resume();resolve(res.statusCode)})
      req.on('error',reject)
      req.end()
    })
  }
  assert.equal(await check(),200)
  assert.equal(JSON.parse((await lines.next()).value).route,'issuer')
  child.stdin.write('disarm\n')
  assert.equal(JSON.parse((await lines.next()).value).phase,'closed')
  assert.deepEqual(await done,[0,null])
  assert.equal(errors,'')
  await assert.rejects(check(),{code:'ECONNREFUSED'})
})

test('stable mode isolates one fixed HTTPS origin and loopback port',async t=>{
  const stable = 'tracker-dcr-lab.tanzer.systems'
  const origin = 'https://'+stable
  const app = await probe(()=>{},()=>0,'stable')
  t.after(()=>app.close())
  assert.equal(app.port,18931)
  for (const other of [issuer,origin+'/',origin+':443',origin+'.invalid','https://tanzer.systems',
    'http://'+stable,origin+'?x','https://evil@'+stable]) assert.throws(()=>app.pin(other))
  app.pin(origin)
  assert.throws(()=>app.pin(origin))
  const quick = await fixture(t)
  assert.throws(()=>quick.app.pin(origin))
  function get(hostname,path=metadata) {
    return new Promise((resolve,reject)=>{
      const req = request({host:'127.0.0.1',port:app.port,path,
        headers:{host:hostname,'x-forwarded-proto':'https'}},res=>{
        let body = ''
        res.on('data',chunk=>{body+=chunk})
        res.on('end',()=>resolve({status:res.statusCode,body}))
      })
      req.on('error',reject)
      req.end()
    })
  }
  assert.equal((await get(host)).status,403)
  const before = JSON.parse((await get(stable)).body)
  assert.equal(before.issuer,origin)
  assert.equal(before.registration_endpoint,undefined)
  app.arm()
  app.invoke()
  assert.equal(JSON.parse((await get(stable)).body).registration_endpoint,origin+endpoint)
  assert.equal((await get(stable,'/authorize')).status,403)
  assert.equal((await get(stable,'/oauth/token')).status,403)
  assert.equal((await get(stable,'/data')).status,404)
  app.disarm()
  assert.equal((await get(stable)).status,410)
})

test('connector receipt retains only fixed stages, relative times and process outcome',async()=>{
  const { observe } = await import('./connector-receipt.mjs')
  const child = spawn(process.execPath,['-e',[
    'console.error("lookup PRIVATE on 127.0.0.1")',
    'console.error("tls handshake PRIVATE")',
    'console.error("tls handshake PRIVATE")',
    'console.log("Registered tunnel connection PRIVATE")',
    'process.exitCode=19',
  ].join(';')],{stdio:'pipe'})
  const events = []
  observe(child,event=>events.push(event),()=>1)
  await once(child,'close')
  assert.deepEqual(events.map(e=>e.stage).sort(),['dns-error','edge-connected','exit','starting','tls-error'])
  assert.deepEqual(events.at(-1),{ms:0,stage:'exit',code:19,signal:null,connected:true})
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE|127\.0\.0\.1/)
})

async function guarded(teardown,verifyRemoved=()=>true) {
  const { guard } = await import('./connector-receipt.mjs')
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  const child = Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()})
  const events = [], timers = new Map()
  let now = 0
  const stop = guard(child,event=>events.push(event),teardown,{
    clock:()=>now,verifyRemoved,
    schedule:(fn,ms)=>{timers.set(ms,fn);return ms},
    cancel:id=>timers.delete(id),
  })
  function fire(ms) {
    assert.ok(timers.has(ms))
    now+=ms
    timers.get(ms)()
  }
  return {child,events,timers,stop,fire}
}
const tick = ()=>new Promise(resolve=>setImmediate(resolve))

test('deadline, exit, error and operator races share one verified completion',async()=>{
  for (const reason of ['deadline','connector-ended','connector-failed','operator-stop']) {
    let removals = 0, checks = 0
    const {child,events,timers,stop,fire} = await guarded(()=>removals++,()=>{checks++;return true})
    if (reason==='deadline') fire(1620000)
    if (reason==='connector-ended') child.emit('close',1,null)
    if (reason==='connector-failed') child.emit('error',new Error('PRIVATE'))
    const done = stop()
    child.stdout.destroy()
    assert.equal(stop(),done)
    assert.equal((await done).removed,true)
    assert.equal(removals,1)
    assert.equal(checks,1)
    assert.equal(timers.size,0)
    assert.ok(events.some(e=>e.stage===reason))
    assert.equal(events.filter(e=>e.stage==='removal-verified').length,1)
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE/)
  }
})

test('rejected and throwing teardown never leak or certify absence',async()=>{
  for (const remove of [async()=>{throw Error('PRIVATE')},()=>{throw Error('PRIVATE')}]) {
    const {stop,events} = await guarded(remove,async()=>{throw Error('PRIVATE')})
    assert.deepEqual(await stop(),{removed:false,teardown:'failed',check:'failed'})
    assert.deepEqual(events.map(e=>e.stage),['starting','operator-stop','teardown-failed','removal-unverified'])
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE/)
  }
  for (const value of [false,undefined,1,'true']) {
    const {stop} = await guarded(()=>true,()=>value)
    assert.equal((await stop()).removed,false)
  }
})

test('hung teardown and verification abort separately and late rejection stays handled',async()=>{
  let rejectLate, removalSignal, checkSignal
  const {stop,fire,timers,events} = await guarded(signal=>{
    removalSignal = signal
    return new Promise((_,reject)=>{rejectLate=reject})
  },signal=>{checkSignal=signal;return new Promise(()=>{})})
  const done = stop()
  await tick()
  assert.ok(timers.has(1620000))
  fire(10000)
  await tick()
  assert.ok(removalSignal.aborted && timers.has(1620000))
  fire(5000)
  assert.deepEqual(await done,{removed:false,teardown:'timeout',check:'timeout'})
  assert.ok(checkSignal.aborted)
  rejectLate(Error('PRIVATE'))
  await tick()
  assert.equal(timers.size,0)
  assert.equal(events.filter(e=>e.stage==='removal-unverified').length,1)
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE/)
})

test('loss of either private diagnostic pipe triggers shutdown without operator input',async()=>{
  for (const name of ['stdout','stderr']) for (const how of ['error','end','close']) {
    let count = 0
    const {child,events,stop} = await guarded(()=>count++)
    const stream = child[name]
    if (how==='error') stream.emit('error',Error('PRIVATE'))
    if (how==='end') stream.end()
    if (how==='close') stream.destroy()
    await tick()
    assert.equal(count,1)
    child.emit('close',1,null)
    await stop()
    assert.equal(count,1)
    assert.ok(events.some(e=>e.stage==='diagnostics-lost'))
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE/)
  }
})

test('independent absence check requires both exact IDs and two explicit absent results',async()=>{
  const { containerCheck } = await import('./connector-receipt.mjs')
  const a = 'a'.repeat(64), b = 'b'.repeat(64)
  assert.throws(()=>containerCheck(a,a))
  assert.throws(()=>containerCheck(a,'short'))
  for (const error of [null,{code:125},{code:'ENOENT'},{code:1,killed:true},{code:1}]) {
    const checked = []
    const verify = containerCheck(a,b,(program,args,options,cb)=>{
      assert.equal(program,'podman')
      assert.deepEqual(args.slice(0,2),['container','exists'])
      assert.equal(options.timeout,4000)
      checked.push(args[2])
      cb(args[2]===a ? {code:1} : error)
    })
    const {stop} = await guarded(()=>{},verify)
    assert.equal((await stop()).removed,error?.code===1 && !error.killed)
    assert.deepEqual(checked,[a,b])
  }
})
