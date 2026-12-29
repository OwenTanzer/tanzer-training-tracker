import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
const scope = 'training.logs:read'

const { webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const issuer = 'https://issuer.invalid'
const resource = issuer + '/mcp'
const callback = 'https://client.invalid/return'

test('WebKit instructor consent through MCP read, expiry, refresh and owner revocation', async t => {
  const bundle = await build({ entryPoints:['flow.fixture.mjs'], bundle:true, write:false,
    format:'esm', conditions:['worker','workerd'], external:['node:*','cloudflare:*'] })
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:true, script:bundle.outputFiles[0].text, compatibilityDate:'2026-07-01',
    compatibilityFlags:['nodejs_compat','global_fetch_strictly_public'],
    outboundService:()=>new Response(null,{status:403}), bindings:{issuer,resource,callback},
    d1Databases:['DB'], kvNamespaces:['OAUTH_KV'],
  }))
  t.after(()=>mf.dispose())
  const db = await mf.getD1Database('DB')
  for (const file of ['../../worker/schema.sql','../instructor-consent/candidate.sql']) {
    const schema = (await readFile(file,'utf8')).replace(/--.*/g,'')
    for (const sql of schema.split(/;(?!\s*END;)/).filter(s=>s.trim())) await db.prepare(sql).run()
  }
  await db.prepare('CREATE TABLE registration(id INTEGER PRIMARY KEY,client TEXT)').run()
  await db.prepare('CREATE TABLE pending(nonce TEXT PRIMARY KEY,url TEXT,expires INTEGER,preview TEXT)').run()
  for (const id of ['A','B']) {
    await db.prepare("INSERT INTO instructors(id,name,passcode_hash,passcode_salt,created_at) VALUES (?,?,'x','y','now')").bind(id,id).run()
    await db.prepare("INSERT INTO sessions VALUES (?,?,'now',datetime('now','+1 hour'))").bind('session-'+id,id).run()
    const report = { id:'same', dogId:'same', authorInstructorId:id, sessionDate:'2026-12-03',
      visibility:'shared', redFlag:false, notes:'secret', phase:'Phase 2', skillIds:id==='A'?['x','y']:[] }
    const reports = [report,{...report,visibility:'private'},{...report,authorInstructorId:'other'},
      {...report,redFlag:true},{...report,sessionDate:'2026-12-04'}]
    await db.prepare("INSERT INTO instructor_data VALUES (?,?,'v1')").bind(id,
      JSON.stringify({ dogs:[{id:'same',name:'Synthetic'}], reports, sharedReports:[report] })).run()
  }
  const worker = await mf.getWorker()
  const client = await worker.register()
  const other = await worker.register()
  const dispatch = (url,options) => mf.dispatchFetch(new URL(url,issuer).href,{...options,redirect:'manual'})
  const metadata = await (await dispatch('/.well-known/oauth-authorization-server')).json()
  assert.equal(metadata.issuer,issuer)
  const protectedResource = await (await dispatch('/.well-known/oauth-protected-resource/mcp')).json()
  assert.equal(protectedResource.resource,resource)
  assert.deepEqual(protectedResource.authorization_servers,[issuer])
  const browser = await webkit.launch()
  t.after(()=>browser.close())
  const page = await browser.newPage({ hasTouch:true, isMobile:true, viewport:{width:375,height:812} })
  page.setDefaultTimeout(5000)
  let returned
  await page.route('**/*',async route=>{
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin+url.pathname === callback) {
      returned = url.searchParams
      return route.fulfill({body:'Client received authorization code',contentType:'text/plain'})
    }
    if (url.origin !== issuer) return route.abort()
    const headers = await req.allHeaders()
    const cookies = await page.context().cookies(req.url())
    if (cookies.length) headers.cookie = cookies.map(c=>c.name+"="+c.value).join("; ")
    const response = await dispatch(url,{ method:req.method(),headers,body:req.postData() })
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()})
  })
  const verifier = randomBytes(32).toString('base64url')
  const state = crypto.randomUUID()
  const authorize = changes => metadata.authorization_endpoint+'?'+new URLSearchParams({
    client_id:client, response_type:'code', scope, state, redirect_uri:callback, resource,
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),...changes })
  for (const changes of [{client_id:other},{resource:issuer+'/other'},{redirect_uri:callback+'/'},{scope:'write'}])
    assert.equal((await dispatch(authorize(changes))).status,403)
  await page.goto(authorize())
  const panel = (await readFile('../instructor-consent/panel.mjs','utf8')).replace('export async','async')
  const mount = async preview => {
    await page.addScriptTag({content:panel})
    await page.evaluate(async preview=>{
      const send = async (action,params={},user='A')=>{
        const response = await fetch('/owner',{method:'POST', headers:{'Content-Type':'application/json',
          'X-Tracker-Consent':'1',Authorization:'Bearer session-'+user},body:JSON.stringify({action,...params})})
        if (!response.ok) throw Error('Owner denied')
        return response.json()
      }
      const selection = { dog:'same',from:'2026-12-03',through:'2026-12-03',fields:['sessionDate','skillsWorkedOnCount'] }
      const choice = preview ? await send('preview',{selection}) : null
      if (choice) {
        const refused = await send('approve',{id:choice.id,decision:'allow'},'B').then(()=>false,()=>true)
        if (!refused) throw Error('Other instructor approved')
      }
      await window.showConsent(document.querySelector('main'),choice,{
        dogLabel:()=> 'Synthetic', history:()=>send('history'), revoke:id=>send('revoke',{id}),
        approve:async(id,decision)=>{ const {redirectTo} = await send('approve',{id,decision}); location.assign(redirectTo) },
      })
    },preview)
  }
  await mount(true)
  await Promise.all([page.waitForURL(callback+'?*'),page.getByText('Allow read access').tap()])
  assert.equal(returned.get('state'),state)
  assert.ok(returned.get('code'))
  const exchange = changes=>dispatch(metadata.token_endpoint,{method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:client,resource,grant_type:'authorization_code',
      redirect_uri:callback,code:returned.get('code'),code_verifier:verifier,...changes}).toString()})
  for (const change of [{client_id:other},{resource:issuer+'/other'},{code_verifier:'B'.repeat(43)}])
    assert.ok((await exchange(change)).status>=400)
  const tokens = await (await exchange()).json()
  assert.ok(tokens.access_token && tokens.refresh_token && tokens.expires_in===60)
  assert.equal(tokens.scope,scope)
  let bearer = tokens.access_token
  let lastStatus
  const sdk = new Client({name:'fictional-client',version:'1'})
  t.after(()=>sdk.close())
  await sdk.connect(new StreamableHTTPClientTransport(new URL(resource),{
    fetch:async (url,options)=>{
      const headers = new Headers(options.headers)
      headers.set('Authorization','Bearer '+bearer)
      const response = await dispatch(url,{...options,headers})
      lastStatus = response.status
      return response
    },
  }))
  const call = (args={})=>sdk.callTool({ name:'read_training_logs', arguments:args })
  const expected = {sessions:[{sessionDate:'2026-12-03',skillsWorkedOnCount:2}],truncated:false}
  assert.deepEqual((await call()).structuredContent,expected)
  assert.ok((await call({subject:'B'})).isError)
  t.diagnostic('Projected A only. Waiting for provider expiry.')
  await sleep(61000)
  await assert.rejects(call())
  assert.equal(lastStatus,401)
  const refresh = (token,changes={})=>dispatch(metadata.token_endpoint,{method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:client,resource,grant_type:'refresh_token',refresh_token:token,...changes}).toString()})
  assert.ok((await refresh(tokens.refresh_token,{client_id:other})).status>=400)
  const renewed = await (await refresh(tokens.refresh_token)).json()
  assert.ok(renewed.access_token && renewed.access_token!==bearer)
  bearer = renewed.access_token
  assert.deepEqual((await call()).structuredContent,expected)
  await page.goto(issuer+"/account")
  await mount(false)
  await page.getByText('2 reads').waitFor()
  await page.getByText('Revoke access').tap()
  await page.getByText('Access revoked.').waitFor()
  await page.locator('article').getByText(/Revoked/).waitFor()
  const denied = await call()
  assert.ok(denied.isError && !denied.structuredContent)
  assert.equal(await db.prepare('SELECT count(*) FROM agent_access').first('count(*)'),2)
})
