import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { plan } from './hosting.mjs'

const require = createRequire(import.meta.url)
const { webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
// Windows cannot exec the extensionless POSIX shim. Run the locked CLI with Node.
const wrangler = require.resolve('../../worker/node_modules/wrangler/bin/wrangler.js')
const input = { subdomain:'sandbox',callback:'https://test-client.invalid/oauth/return',
  account:'2'.repeat(32),kv:'1'.repeat(32),database:'11111111-1111-1111-1111-111111111111',namespace:'12345' }

test('Wrangler build through browser approval, MCP and shutdown',async t=>{
  for (const callback of ['http://test.invalid/','https://user@test.invalid/','https://test.invalid/#x'])
    assert.throws(()=>plan({...input,callback}))
  const {worker,trial,operator} = plan(input)
  const folder = await mkdtemp('.host-check-')
  t.after(()=>rm(folder,{recursive:true,force:true}))
  await writeFile(folder+'/worker.json',JSON.stringify(worker))
  execFileSync(process.execPath,
    [wrangler,'deploy','--dry-run','--config','worker.json','--outdir','build'],{
      cwd:folder,env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:'pipe' })
  const script = await readFile(folder+'/build/worker.js','utf8')
  const {issuer,callback} = trial
  const resource = issuer+'/mcp'
  const limit = worker.ratelimits[0]
  const mf = new Miniflare(convertV4MiniflareOptions({workers:[
    { name:worker.name,script,modules:true,compatibilityDate:worker.compatibility_date,
      compatibilityFlags:worker.compatibility_flags,kvNamespaces:['OAUTH_KV'],d1Databases:['PILOT_GRANTS'],
      ratelimits:{TRIAL_LIMIT:{namespace_id:limit.namespace_id,simple:limit.simple}},
      outboundService:()=>new Response(null,{status:403}) },
    { name:'private',modules:true,compatibilityDate:worker.compatibility_date,
      serviceBindings:{ADMIN:{name:operator.services[0].service,entrypoint:operator.services[0].entrypoint}},
      script:'export default { fetch(request,env){return env.ADMIN.fetch(request)} }' },
  ]}))
  t.after(()=>mf.dispose())
  const db = await mf.getD1Database('PILOT_GRANTS',worker.name)
  await db.prepare(await readFile('schema.sql','utf8')).run()
  const op = await mf.getWorker('private')
  const admin = async (action,client,challenge)=>{
    const res = await op.fetch('https://operator.invalid/',{method:'POST',body:JSON.stringify({action,client,challenge})})
    assert.equal(res.status,200)
    return res.json()
  }
  const fetchLocal = (url,init)=>mf.dispatchFetch(String(url),{...init,redirect:'manual'})
  const {client} = await admin('register')
  const init = {method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})}
  const unauth = await fetchLocal(resource,init)
  assert.equal(unauth.status,401)
  const metadataURL = unauth.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1]
  assert.equal(metadataURL,issuer+'/.well-known/oauth-protected-resource/mcp')
  const metadata = await (await fetchLocal(metadataURL)).json()
  assert.equal(metadata.resource,resource)
  assert.deepEqual(metadata.authorization_servers,[issuer])
  const as = await (await fetchLocal(metadata.authorization_servers[0]+'/.well-known/oauth-authorization-server')).json()
  assert.equal(as.issuer,issuer)
  assert.equal(as.registration_endpoint,undefined)
  assert.ok(as.code_challenge_methods_supported.includes('S256'))
  for (const path of ['/register','/issue','/revoke','/oauth/register','/owner'])
    assert.equal((await fetchLocal(issuer+path,init)).status,404)
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = crypto.randomUUID()
  const browser = await webkit.launch()
  t.after(()=>browser.close())
  const page = await browser.newPage({hasTouch:true,isMobile:true,viewport:{width:375,height:812}})
  page.setDefaultTimeout(4000)
  let returned
  await page.route('**/*',async route=>{
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin!==issuer) return route.abort()
    const response = await fetchLocal(url,{method:req.method(),headers:await req.allHeaders(),body:req.postData()})
    // WebKit interception cannot fulfill 303. The harness owns the callback.
    if (response.status===303) {
      const redirect = new URL(response.headers.get('location'))
      assert.equal(redirect.origin+redirect.pathname,callback)
      returned = redirect.searchParams
      return route.fulfill({body:'Callback received',contentType:'text/plain'})
    }
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()})
  })
  await page.goto(as.authorization_endpoint+'?'+new URLSearchParams({client_id:client,redirect_uri:callback,
    response_type:'code',state,resource,scope:'training.logs:read',code_challenge_method:'S256',code_challenge:challenge}))
  await page.getByText(/test-client.invalid/).waitFor()
  assert.equal(await page.locator('code').textContent(),challenge)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const invitation = await admin('issue',client,challenge)
  await page.getByLabel('One-use invitation').fill(invitation.invitation)
  await page.getByRole('button').tap()
  await page.getByText('Callback received').waitFor()
  assert.equal(returned.get('state'),state)
  const token = await fetchLocal(as.token_endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:client,code:returned.get('code'),code_verifier:verifier,
      redirect_uri:callback,resource,grant_type:'authorization_code'}).toString()})
  assert.equal(token.status,200)
  const {access_token} = await token.json()
  const sdk = new Client({name:'synthetic-connector',version:'1'})
  await sdk.connect(new StreamableHTTPClientTransport(new URL(resource),{
    fetch:fetchLocal,requestInit:{headers:{Authorization:'Bearer '+access_token}},
  }))
  assert.deepEqual((await sdk.listTools()).tools.map(tool=>tool.name),['list_training_dogs','read_training_logs'])
  const reply = await sdk.callTool({name:'read_training_logs',arguments:{dog:'dog-1',from:'2026-12-01',through:'2026-12-31'}})
  assert.deepEqual(reply.structuredContent.sessions.map(row=>row.skillsWorkedOnCount),[2,4,3])
  await admin('revoke',invitation.id)
  assert.equal((await fetchLocal(resource,{...init,headers:{...init.headers,Authorization:'Bearer '+access_token}})).status,401)
  await sdk.close()
  let status
  for (let i=0;i<65 && status!==429;i++) status=(await fetchLocal(metadataURL)).status
  assert.equal(status,429)

  // Rebuild the generated configuration with a window that already ended.
  const expired = plan(input,Date.now()-1900000)
  await writeFile(folder+'/worker.json',JSON.stringify(expired.worker))
  execFileSync(process.execPath,
    [wrangler,'deploy','--dry-run','--config','worker.json','--outdir','closed'],{
      cwd:folder,env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:'pipe' })
  const closed = new Miniflare(convertV4MiniflareOptions({
    modules:true,script:await readFile(folder+'/closed/worker.js','utf8'),
    compatibilityDate:worker.compatibility_date,compatibilityFlags:worker.compatibility_flags,
    outboundService:()=>new Response(null,{status:403}),
  }))
  t.after(()=>closed.dispose())
  assert.equal((await closed.dispatchFetch(resource,init)).status,410)
  assert.equal((await closed.dispatchFetch(as.token_endpoint,init)).status,410)
})
