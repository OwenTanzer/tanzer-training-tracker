// Single fixed public client per isolated process. Never fetch caller metadata.
const scope = 'training.logs:read'
const codeOnly = ['authorization_code']
const withRefresh = ['authorization_code','refresh_token']
const keys = new Set(['redirect_uris','token_endpoint_auth_method','client_name',
  'response_types','grant_types','scope','resource'])
const single = (list,value) => Array.isArray(list) && list.length===1 && list[0]===value
const error = (status,error) => Response.json({error},{status})

function validate(body,callback,resource) {
  const text = new TextDecoder('utf-8',{fatal:true}).decode(body)
  const data = JSON.parse(text)
  if (!data || typeof data!=='object' || Array.isArray(data)) return false
  // Only flat metadata and scalar arrays are accepted. Count JSON member
  // names before parsing can hide duplicate (including escaped) keys.
  const names = Object.keys(data)
  if (names.some(k=>!keys.has(k)) || text.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length!==names.length) return false
  const types = data.grant_types
  const grants = types===undefined || single(types,'authorization_code') ? codeOnly :
    Array.isArray(types) && types.length===2 && withRefresh.every(g=>types.includes(g)) ? withRefresh : null
  return single(data.redirect_uris,callback) && data.token_endpoint_auth_method==='none'
    && (!('scope' in data) || data.scope===scope)
    && (!('resource' in data) || data.resource===resource)
    && (!('response_types' in data) || single(data.response_types,'code'))
    && (!('client_name' in data) || (typeof data.client_name==='string' && data.client_name.length<=80))
    && grants
}

export function registrationWindow({issuer,callback,clock,deadline,create}) {
  const until = Math.min(deadline-900,clock()+180)
  let attempts = 16
  let selected, result
  let failed = false
  const open = ()=>!failed && clock()<until
  async function register(req) {
    if (!open()) return new Response(null,{status:404})
    if (--attempts<0) return error(429,'temporarily_unavailable')
    if (req.method!=='POST') return new Response(null,{status:405})
    if (req.headers.authorization!==undefined || req.headers.cookie!==undefined ||
        !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']))
      return error(400,'invalid_client_metadata')
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      if ((bytes+=chunk.length)>4096) return error(413,'invalid_client_metadata')
      chunks.push(chunk)
    }
    let grants
    try {
      grants = validate(Buffer.concat(chunks),callback,issuer+'/mcp')
      if (!grants || (selected && selected!==grants)) return error(400,'invalid_client_metadata')
    } catch { return error(400,'invalid_client_metadata') }
    if (!open()) return new Response(null,{status:404})
    // Pin the canonical policy and reserve creation before yielding.
    // A retry can never upgrade or replace this process's sole client.
    selected = grants
    result ??= Promise.resolve().then(()=>create(grants)).then(client_id=>({
      client_id, client_id_issued_at:clock(), redirect_uris:[callback],
      token_endpoint_auth_method:'none', response_types:['code'], grant_types:grants, scope,
    }))
    try {
      const metadata = await result
      if (!open()) return new Response(null,{status:404})
      return Response.json(metadata,{status:201})
    } catch {
      failed = true
      return error(503,'temporarily_unavailable')
    }
  }
  return {open:()=>open() && attempts>0,register}
}
