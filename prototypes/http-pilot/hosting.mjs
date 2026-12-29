import { mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export function plan({ subdomain, callback, kv, database, namespace, account }, now = Date.now()) {
  const name = 'tt-fictional-oauth'
  const url = new URL(callback)
  if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(subdomain ?? '') ||
      !/^[0-9a-f]{32}$/.test(kv) || !/^[0-9a-f]{32}$/.test(account) ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(database) ||
      !/^[1-9][0-9]{0,8}$/.test(namespace) ||
      url.protocol !== 'https:' || url.href !== callback || url.username || url.password ||
      url.search || url.hash || !url.hostname.includes('.') || url.port) throw Error('Invalid trial inputs')
  const issuer = 'https://' + name + '.' + subdomain + '.workers.dev'
  const trial = { issuer, callback, until: Math.floor(now / 1000) + 1800 }
  const shared = { account_id:account, compatibility_date:'2026-07-01', preview_urls:false,
    observability:{enabled:false}, send_metrics:false }
  const worker = { ...shared, name, main:'../worker.mjs', workers_dev:true,
    compatibility_flags:['nodejs_compat','global_fetch_strictly_public'],
    define:{ __FICTIONAL_TRIAL__:JSON.stringify(trial) },
    kv_namespaces:[{binding:'OAUTH_KV',id:kv}],
    d1_databases:[{binding:'PILOT_GRANTS',database_name:name,database_id:database}],
    ratelimits:[{name:'TRIAL_LIMIT',namespace_id:namespace,simple:{limit:60,period:60}}] }
  const operator = { ...shared, name:name+'-local', workers_dev:false,
    services:[{binding:'ADMIN',service:name,entrypoint:'PilotOperator',remote:true}] }
  return { worker, operator, trial }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [subdomain,callback,kv,database,namespace,account] = process.argv.slice(2)
  const {worker,operator,trial} = plan({subdomain,callback,kv,database,namespace,account})
  await mkdir('.trial',{mode:0o700})
  for (const [name,config] of Object.entries({worker,operator})) {
    await writeFile('.trial/'+name+'.json',JSON.stringify(config,null,2),{flag:'wx',mode:0o600})
  }
  console.log(trial.issuer+'/mcp', 'Expires',new Date(trial.until*1000).toISOString())
}
