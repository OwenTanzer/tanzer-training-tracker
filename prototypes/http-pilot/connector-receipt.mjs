// For the external supervisor. Attach directly to the connector child's
// private pipes. Never forward raw output, command line, or error objects.
import { createInterface } from 'node:readline'
import { execFile } from 'node:child_process'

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

export function observe(child,emit,clock=()=>performance.now(),lost=()=>{}) {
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
    const fail = ()=>{ lost(); once('pipe-error') }
    if (!stream) { fail(); continue }
    stream.on('error',fail)
    stream.once('end',lost)
    stream.once('close',lost)
    if (stream.destroyed || stream.readableEnded) { fail(); continue }
    const input = createInterface({input:stream,terminal:false})
    input.on('error',fail)
    input.on('line',line=>{
      const stage = stages.find(([pattern])=>pattern.test(line))?.[1]
      if (stage) once(stage)
      else if (/ERR|fatal/i.test(line)) once('other-error')
    })
  }
  child.on('error',()=>once('process-error'))
  child.once('close',(code,signal)=>record('exit',{
    code:Number.isInteger(code) ? code : null,
    signal:['SIGINT','SIGTERM','SIGKILL','SIGHUP'].includes(signal) ? signal : null,
    connected:seen.has('edge-connected'),
  }))
}

// Keep rejection handlers attached even if the operation settles after timeout.
async function bounded(operation,ms,schedule,cancel) {
  const controller = new AbortController()
  let timer
  const limit = new Promise(resolve=>{
    timer = schedule(()=>{
      resolve('timeout')
      controller.abort()
    },ms)
  })
  const result = Promise.resolve().then(()=>operation(controller.signal))
    .then(value=>value===true ? 'confirmed' : 'returned',()=>'failed')
  try { return await Promise.race([limit,result]) }
  finally { cancel(timer) }
}

// Runs outside both disposable containers. Teardown and independent absence
// checks must use the captured IDs. The Podman hard cutoffs remain independent.
export function guard(child,emit,teardown,{
  verifyRemoved,clock=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout,
}={}) {
  const start = clock()
  let completion
  const elapsed = ()=>Math.floor(clock()-start)
  function report(event) {
    try { Promise.resolve(emit(event)).catch(()=>stop('receipt-failed')) }
    catch { stop('receipt-failed') }
  }
  async function shutdown(reason) {
    report({stage:reason,ms:elapsed()})
    const result = await bounded(teardown,10000,schedule,cancel)
    if (result==='failed' || result==='timeout')
      report({stage:'teardown-'+result,ms:elapsed()})
    const check = await bounded(verifyRemoved,5000,schedule,cancel)
    const removed = check==='confirmed'
    report({stage:removed ? 'removal-verified' : 'removal-unverified',ms:elapsed()})
    cancel(timer)
    return {removed,teardown:result==='confirmed' ? 'returned' : result,check}
  }
  function stop(reason) {
    // Reserve completion before invoking callbacks that can synchronously reenter.
    completion ??= Promise.resolve().then(()=>shutdown(reason))
    return completion
  }
  const timer = schedule(()=>stop('deadline'),1620000)
  child.once('close',()=>stop('connector-ended'))
  child.once('error',()=>stop('connector-failed'))
  observe(child,report,clock,()=>stop('diagnostics-lost'))
  return ()=>stop('operator-stop')
}

// Podman container exists returns 1 for absent, 0 for present, 125 on error.
// Never infer removal from an attached client's exit or a successful stop.
export function containerCheck(probeId,connectorId,run=execFile) {
  const ids = [probeId,connectorId]
  if (probeId===connectorId || !ids.every(id=>typeof id==='string' && /^[0-9a-f]{64}$/.test(id)))
    throw Error('Expected two distinct full container IDs')
  return async signal=>{
    const absent = await Promise.all(ids.map(id=>new Promise(resolve=>{
      run('podman',['container','exists',id],{signal,timeout:4000},error=>{
        resolve(error?.code===1 && !error.signal && !error.killed && !signal.aborted)
      })
    })))
    return absent.every(Boolean)
  }
}
