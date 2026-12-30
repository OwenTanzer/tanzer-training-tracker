// For the external supervisor. Attach directly to the connector child's
// private pipes. Never forward raw output, command line, or error objects.
import { createInterface } from 'node:readline'

const stages = [
  [/Registered tunnel connection/i,'edge-connected'],
  [/failed to resolve|no such host|lookup .* on |dns resolution/i,'dns-error'],
  [/x509:|tls handshake|certificate verify/i,'tls-error'],
  [/invalid tunnel token|unauthorized|authentication failed/i,'authentication-error'],
  [/failed to dial a quic|quic handshake/i,'quic-error'],
  [/dial tcp|connection refused|network is unreachable/i,'tcp-error'],
  [/unable to reach the origin/i,'origin-error'],
  [/switching to fallback/i,'fallback'],
  [/timeout|timed out/i,'timeout'],
]

export function observe(child,emit,clock=()=>performance.now()) {
  const start = clock()
  const seen = new Set()
  const record = (stage,extra={})=>emit({ms:Math.floor(clock()-start),stage,...extra})
  function once(stage) {
    if (seen.has(stage)) return
    seen.add(stage)
    record(stage)
  }
  once('starting')
  for (const stream of [child.stdout,child.stderr]) {
    const input = createInterface({input:stream,terminal:false})
    input.on('error',()=>once('pipe-error'))
    input.on('line',line=>{
      const stage = stages.find(([pattern])=>pattern.test(line))?.[1]
      if (stage) once(stage)
      else if (/ERR|fatal/i.test(line)) once('other-error')
    })
  }
  child.once('error',()=>once('process-error'))
  child.once('close',(code,signal)=>record('exit',{
    code:Number.isInteger(code) ? code : null,
    signal:['SIGINT','SIGTERM','SIGKILL','SIGHUP'].includes(signal) ? signal : null,
    connected:seen.has('edge-connected'),
  }))
}

// Run outside both disposable containers. The caller supplies teardown for
// this run's two exact container IDs. No names, credentials or routes here.
export function guard(child,emit,teardown,{clock=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout}={}) {
  const start = clock()
  let closed = false
  const stop = reason=>{
    if (closed) return
    closed = true
    cancel(timer)
    try { teardown() }
    finally { emit({stage:reason,ms:Math.floor(clock()-start)}) }
  }
  const timer = schedule(()=>stop('deadline'),1620000)
  child.once('close',()=>stop('connector-ended'))
  child.once('error',()=>stop('connector-failed'))
  observe(child,emit,clock)
  return ()=>stop('operator-stop')
}
