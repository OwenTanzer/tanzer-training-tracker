import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await webkit.launch()
try {
  const page = await browser.newPage({ viewport:{width:375,height:812}, hasTouch:true, isMobile:true })
  await page.setContent('<meta name="viewport" content="width=device-width"><main></main>')
  await page.addScriptTag({ content:readFileSync(new URL('panel.mjs',import.meta.url),'utf8').replace('export async','async') })
  await page.evaluate(async () => {
    const rows = []
    const preview = { client:'test', resource:'https://resource.invalid/mcp', callback:'https://client.invalid/cb',
      dog:'alias', from:'2026-12-01', through:'2026-12-31', fields:['sessionDate'], id:'one' }
    const actions = {
      history:async()=>rows, dogLabel:()=>'<img src=x> fictional',
      approve:async(id,choice)=>{
        if (id !== 'one' || choice !== 'allow') throw Error()
        const now = Date.now()/1000
        rows.push({ ...preview, first_day:preview.from, last_day:preview.through, approved:now,
          expires:now+30, fields:JSON.stringify(preview.fields), active:true, reads:JSON.stringify([now]) })
      },
      revoke:async id=>{ rows.find(row=>row.id===id).revoked=true },
    }
    const serverNow = Date.now.bind(Date)
    window.skew = (seconds, active) => {
      Date.now = () => serverNow() + seconds * 1000
      rows[0].active = active
    }
    window.mount = () => window.showConsent(document.querySelector('main'),preview,actions)
    await window.mount()
  })
  await page.getByText('Cancel').tap()
  assert.equal(await page.locator('article').count(),0)
  await page.evaluate(()=>window.mount())
  await page.getByText('Allow read access').tap()
  await page.getByText('1 read').tap()
  for (const [seconds, active] of [[901,false],[60,true]]) {
    await page.evaluate(([offset,state])=>window.skew(offset,state),[seconds,active])
    await page.getByText('Refresh access history').tap()
    await page.locator('article').getByText(active ? /Active/ : /awaiting connection/).waitFor()
    assert.equal(await page.getByText('Revoke access').count(),1)
  }
  await page.getByText('Revoke access').tap()
  await page.getByText('Access revoked.').waitFor()
  await page.locator('article').getByText(/Revoked/).waitFor()
  assert.equal(await page.getByText('Revoke access').count(),0)
  assert.equal(await page.locator('img').count(),0)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  console.log('WebKit touch passed')
} finally { await browser.close() }
