// One local operator command per invocation. Never expose an admin listener.
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
const { getPlatformProxy } = createRequire(import.meta.url)('../../worker/node_modules/wrangler')
const [action, client, challenge] = process.argv.slice(2)
if (!['register','issue','revoke'].includes(action)) throw Error('Unknown operation')
const proxy = await getPlatformProxy({configPath:'.trial/operator.json',persist:false,envFiles:[]})
try {
  const response = await proxy.env.ADMIN.fetch('https://operator.invalid/', {
    method:'POST',body:JSON.stringify({action,client,challenge}),
  })
  if (!response.ok) throw Error('Operator request failed')
  const data = await response.json()
  if (action === 'issue') {
    await writeFile('.trial/invitation.json',JSON.stringify(data),{flag:'wx',mode:0o600})
    console.log('Private invitation file ready')
  } else if (action === 'register') console.log(data.client)
  else console.log('Revoked')
} finally { await proxy.dispose() }
