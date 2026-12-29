import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { createConsent } from './consent.mjs'
const { Miniflare } = createRequire(import.meta.url)('../../worker/node_modules/miniflare')
const config = { origin:'https://owner.invalid', client:'fiction', issuer:'https://issuer.invalid',
  resource:'https://resource.invalid/mcp', callback:'https://client.invalid/return' }
const { origin, ...registration } = config
const auth = { ...registration, challenge:'A'.repeat(43), method:'S256', state:crypto.randomUUID(),
  scope:'training.logs:read', responseType:'code' }
const selection = { dog:'same', from:'2026-12-01', through:'2026-12-31', fields:['sessionDate','skillsWorkedOnCount'] }
const req = (user='A', extra={}) => new Request(origin, { method:'POST', headers:{
  origin, authorization:'Bearer ' + user, 'content-type':'application/json', 'x-tracker-consent':'1', ...extra } })
const A = req(), B = req('B')
const report = { id:'same', dogId:'same', phase:'Phase 1', authorInstructorId:'A', redFlag:false,
  visibility:'shared', sessionDate:'2026-12-01', notes:'private', skillIds:['x','x','y'] }

test('local D1 consent lifecycle', async t => {
  const mf = new Miniflare({ modules:true, script:'export default {}', compatibilityDate:'2026-07-01', d1Databases:['DB'] })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  const run = async (sql,...args) => db.prepare(sql).bind(...args).run()
  for (const file of ['../../worker/schema.sql','candidate.sql']) {
    const schema = readFileSync(new URL(file,import.meta.url),'utf8').replace(/--.*/g,'')
    for (const sql of schema.split(/;(?!\s*END;)/).filter(s=>s.trim())) await db.prepare(sql).run()
  }
  for (const id of ['A','B']) {
    await run("INSERT INTO instructors(id,name,passcode_hash,passcode_salt,created_at) VALUES (?,?,'x','y','now')",id,id)
    await run("INSERT INTO sessions VALUES (?,?,'now',datetime('now','+1 hour'))",id,id)
    const reports = id==='A' ? [report,...[{authorInstructorId:'B'},{authorInstructorId:null},{visibility:'private'},
      {redFlag:true},{redFlag:0},{dogId:'other'},{sessionDate:'2027-01-01'},{sessionDate:'2026-12-09secret'}]
      .map(patch=>({...report,...patch}))] : [{...report,authorInstructorId:'B',skillIds:[]}]
    await run("INSERT INTO instructor_data VALUES (?,?,'v1')",id,JSON.stringify({
      dogs:[{id:'same',name:'secret'}], reports, sharedReports:[report] }))
  }
  const service = createConsent(db, config)
  const preview = (request=A,grant=auth,choice=selection) => service.preview(request,grant,choice)
  const approve = (id,request=A,grant=auth) => service.approve(request,id,grant,'allow')
  const claims = async id => ({ ...await service.redeem(id,auth), client:auth.client,
    issuer:auth.issuer, audience:auth.resource, scope:auth.scope, expiresAt:Math.floor(Date.now()/1000)+300 })
  const grant = async (request=A) => {
    const {id} = await preview(request)
    await approve(id,request)
    return { id, token:await claims(id) }
  }
  await t.test('session, CSRF, exact client, callback, scope and bounds',async()=>{
    for (const r of [req('bad'),req('A',{origin:'https://other.invalid'}),req('A',{'x-tracker-consent':''}),
      req('A',{'content-type':'text/plain'})]) await assert.rejects(preview(r))
    for (const change of [{client:'bad'},{issuer:'bad'},{callback:auth.callback+'/'},{method:'plain'},
      {scope:'write'},{resource:auth.resource+'/'},{state:''},{challenge:'short'}])
      await assert.rejects(preview(A,{...auth,...change}))
    for (const change of [{owner:'B'},{dog:'other'},{fields:['sessionDate','notes']},{from:'2026-11-30'}])
      await assert.rejects(preview(A,auth,{...selection,...change}))
  })
  await t.test('explicit consent and single-use approval and redemption',async()=>{
    const {id} = await preview()
    await assert.rejects(claims(id))
    await assert.rejects(service.approve(A,id,auth,'deny'))
    await assert.rejects(approve(id,B))
    await assert.rejects(approve(id,A,{...auth,state:crypto.randomUUID()}))
    const once = async fn => assert.equal((await Promise.allSettled([fn(id),fn(id)])).filter(x=>x.status==='fulfilled').length,1)
    await once(approve)
    await assert.rejects(service.redeem(id,{...auth,challenge:'B'.repeat(43)}))
    await once(claims)
  })
  await t.test('identical dog and report IDs, private overlays, minimal output, history and revocation',async()=>{
    const a = await grant(), b = await grant(B)
    for (const change of [{subject:'B'},{client:'bad'},{audience:'bad'},{expiresAt:0},{dog:'other'}])
      await assert.rejects(service.read({...a.token,...change}))
    const expected = count => ({sessions:[{sessionDate:'2026-12-01',skillsWorkedOnCount:count}],truncated:false})
    assert.deepEqual(await service.read(a.token),expected(2))
    assert.deepEqual(await service.read(b.token),expected(0))
    assert.equal(JSON.parse((await service.history(A)).find(row=>row.id===a.id).reads).length,1)
    assert.equal((await service.history(B)).some(row=>row.id===a.id),false)
    await assert.rejects(service.revoke(B,a.id))
    await service.revoke(A,a.id)
    await assert.rejects(service.read(a.token))
    assert.deepEqual(await service.read(b.token),expected(0))
  })
  await t.test('registration changes, pending timeout, privacy edit and revoke race',async()=>{
    const {id} = await preview()
    await run('UPDATE agent_consent SET pending_until=0 WHERE id=?',id)
    await assert.rejects(approve(id))
    const a = await grant()
    await assert.rejects(createConsent(db,{...config,callback:config.callback+'/new'}).read(a.token))
    await db.prepare("UPDATE instructor_data SET blob=json_set(blob,'$.reports[0].visibility','private') WHERE instructor_id='A'").run()
    await assert.rejects(service.read(a.token))
    const b = await grant(B)
    const [read, revoke] = await Promise.allSettled([service.read(b.token),service.revoke(B,b.id)])
    assert.equal(revoke.status,'fulfilled')
    await assert.rejects(service.read(b.token))
    const row = (await service.history(B)).find(item=>item.id===b.id)
    assert.equal(JSON.parse(row.reads).length,read.status==='fulfilled'?1:0)
  })
  await t.test('last request races, expired or modified consent and logout',async()=>{
    const a = await grant()
    await run(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<99)
      INSERT INTO agent_access SELECT x,?,unixepoch() FROM n`,a.id)
    const race = await Promise.allSettled([service.read(a.token),service.read(a.token)])
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
    for (const query of ["UPDATE agent_consent SET expires=0", "UPDATE instructor_data SET updated_at='v2'",
      "DELETE FROM sessions WHERE token='A'"]) {
      const {token} = await grant()
      await db.prepare(query).run()
      await assert.rejects(service.read(token))
    }
    await assert.rejects(service.history(A))
    const b = await grant(B)
    await db.prepare("UPDATE sessions SET expires_at='2000-01-01'").run()
    await assert.rejects(service.read(b.token))
    await db.prepare("UPDATE sessions SET expires_at=datetime('now','+1 hour')").run()
    const fresh = await grant(B)
    for (const statement of ["DELETE FROM sessions","DELETE FROM instructor_data","DELETE FROM instructors"]) {
      await db.prepare(statement).run()
    }
    await assert.rejects(service.read(fresh.token))
    assert.equal(await db.prepare('SELECT count(*) AS n FROM agent_consent').first('n'),0)
    assert.equal(await db.prepare('SELECT count(*) AS n FROM agent_access').first('n'),0)
  })
})
