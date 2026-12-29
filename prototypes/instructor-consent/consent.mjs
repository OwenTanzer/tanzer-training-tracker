import { isValidCalendarDate } from '../../shared/sessionDate.ts'

const scope = 'training.logs:read'
function requireValid(value) {
  if (!value) throw new Error('Access denied')
}
function exact(obj, names) {
  requireValid(obj && Object.keys(obj).sort().join('|') === names.split(' ').sort().join('|')
    && names.split(' ').every(name => Object.hasOwn(obj, name)))
}
function https(value) {
  const url = new URL(value)
  requireValid(url.protocol === 'https:' && !url.username && !url.password && !url.hash && (url.href === value || url.origin === value))
}
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

// This predicate is evaluated again inside the same D1 transaction as every read.
const live = `FROM agent_consent g
 JOIN sessions s ON s.rowid=g.session_row AND s.instructor_id=g.owner
 JOIN instructors i ON i.id=g.owner
 JOIN instructor_data d ON d.instructor_id=g.owner AND d.updated_at=g.revision
 WHERE g.revoked IS NULL AND unixepoch(s.expires_at)>unixepoch()
 AND (SELECT count(*) FROM json_each(d.blob,'$.dogs') dog
      WHERE dog.value->>'id'=g.dog)=1`
const usable = live + ' AND g.approved IS NOT NULL AND g.expires>unixepoch()'

// Construct inside the trusted service. No fetch handler or public database binding.
export function createConsent(db, config) {
  const { origin, client, resource, callback, issuer } = config
  for (const value of [callback, resource, issuer]) https(value)
  requireValid(new URL(origin).origin === origin && origin.startsWith('https://') && client)
  const registration = digest([origin,client,resource,callback,issuer,scope])
  const sql = (text, ...args) => db.prepare(text).bind(...args)

  async function binding(auth) {
    exact(auth, 'client resource callback issuer state challenge method scope responseType')
    requireValid(auth.client === client && auth.resource === resource && auth.callback === callback
      && auth.issuer === issuer && auth.scope === scope && auth.method === 'S256'
      && auth.responseType === 'code' && typeof auth.state === 'string' && auth.state.length >= 16
      && auth.state.length <= 512 && typeof auth.challenge === 'string'
      && /^[A-Za-z0-9_-]{43}$/.test(auth.challenge))
    return digest([client, resource, callback, issuer, auth.state, auth.challenge, scope])
  }

  async function ownerSession(request) {
    requireValid(request.method === 'POST' && request.headers.get('origin') === origin
      && request.headers.get('content-type') === 'application/json'
      && request.headers.get('x-tracker-consent') === '1')
    const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/)?.[1]
    requireValid(token)
    const row = await sql(`SELECT s.rowid AS sid,i.id AS owner FROM sessions s
      JOIN instructors i ON i.id=s.instructor_id WHERE s.token=? AND unixepoch(s.expires_at)>unixepoch()`, token).first()
    requireValid(row)
    return { ...row, token }
  }

  async function preview(request, auth, selection) {
    const { token, owner } = await ownerSession(request)
    const key = await binding(auth)
    exact(selection, 'dog from through fields')
    const { dog, from, through, fields } = selection
    requireValid(typeof dog === 'string' && dog.length && dog.length <= 128
      && typeof from === 'string' && typeof through === 'string'
      && isValidCalendarDate(from) && isValidCalendarDate(through) && through >= from
      && Date.parse(through) - Date.parse(from) <= 30 * 86400000
      && Array.isArray(fields) && fields.includes('sessionDate') && new Set(fields).size === fields.length
      && fields.every(f => ['sessionDate','phase','skillsWorkedOnCount'].includes(f)))
    const id = crypto.randomUUID()
    const row = await sql(`INSERT INTO agent_consent
      (id,owner,session_row,revision,registration,binding,client,dog,first_day,last_day,fields,pending_until)
      SELECT ?,s.instructor_id,s.rowid,d.updated_at,?,?,?,?,?,?,?,unixepoch()+300
      FROM sessions s JOIN instructor_data d ON d.instructor_id=s.instructor_id
      WHERE s.token=? AND s.instructor_id=? AND unixepoch(s.expires_at)>unixepoch()
      AND (SELECT count(*) FROM json_each(d.blob,'$.dogs') dog WHERE dog.value->>'id'=?)=1
      RETURNING pending_until`, id,await registration,key,client,dog,from,through,JSON.stringify(fields),token,owner,dog).first()
    requireValid(row)
    return { id, client, resource, callback, dog, from, through, fields, until: row.pending_until }
  }

  async function approve(request, id, auth, decision) {
    requireValid(decision === 'allow')
    const { token } = await ownerSession(request)
    const row = await sql(`UPDATE agent_consent SET approved=unixepoch(), expires=unixepoch()+900
      WHERE id IN (SELECT g.id ${live} AND s.token=? AND g.id=? AND g.binding=?
        AND (SELECT count(*) FROM agent_consent c WHERE c.owner=g.owner AND c.expires>unixepoch() AND c.revoked IS NULL)<50 AND g.approved IS NULL AND g.pending_until>unixepoch()) RETURNING expires`,
      token,id,await binding(auth)).first()
    requireValid(row)
    return row
  }

  // Private authorization server only. Put the random handle in encrypted grant props.
  async function redeem(id, auth) {
    const row = await sql(`UPDATE agent_consent SET redeemed=unixepoch(), handle=?
      WHERE id IN (SELECT g.id ${usable} AND g.id=? AND g.binding=? AND g.redeemed IS NULL
      AND g.pending_until>unixepoch()) RETURNING owner,handle`, crypto.randomUUID(),id,await binding(auth)).first()
    requireValid(row)
    return { subject: row.owner, grant: row.handle }
  }

  async function revoke(request, id) {
    const { token } = await ownerSession(request)
    const row = await sql(`UPDATE agent_consent SET revoked=unixepoch() WHERE id=?
      AND owner=(SELECT instructor_id FROM sessions WHERE token=? AND unixepoch(expires_at)>unixepoch())
      RETURNING revoked`,id,token).first()
    requireValid(row)
    return row
  }

  async function history(request) {
    const { token } = await ownerSession(request)
    return (await sql(`SELECT id,client,dog,first_day,last_day,fields,approved,expires,revoked,
      id IN (SELECT g.id ${usable} AND g.redeemed IS NOT NULL AND g.registration=?
        AND (SELECT count(*) FROM agent_access WHERE consent=g.id)<100) AS active,
      (SELECT json_group_array(accessed) FROM agent_access WHERE consent=agent_consent.id) AS reads
      FROM agent_consent WHERE owner=(SELECT instructor_id FROM sessions WHERE token=?
        AND unixepoch(expires_at)>unixepoch()) AND approved IS NOT NULL ORDER BY revoked IS NULL DESC,expires DESC,approved DESC LIMIT 100`,await registration,token).all()).results
  }

  // Claims come exclusively from the trusted OAuth resource server after token validation.
  async function read(claims) {
    exact(claims, 'grant subject client audience issuer scope expiresAt')
    requireValid(claims.client === client && claims.audience === resource && claims.issuer === issuer
      && claims.scope === scope && Number.isSafeInteger(claims.expiresAt))
    const event = crypto.randomUUID()
    const [audit, rows] = await db.batch([
      sql(`INSERT INTO agent_access SELECT ?,g.id,unixepoch() ${usable}
        AND g.registration=? AND g.handle=? AND g.owner=? AND g.client=? AND g.redeemed IS NOT NULL AND ?>unixepoch()
        AND (SELECT count(*) FROM agent_access WHERE consent=g.id)<100 RETURNING id`,
        event,await registration,claims.grant,claims.subject,client,claims.expiresAt),
      sql(`SELECT r.value->>'sessionDate' AS sessionDate,
        CASE WHEN instr(g.fields,'"phase"') AND r.value->>'phase' IN ('Phase 1','Phase 2','Phase 3','Phase 4')
          THEN r.value->>'phase' END AS phase,
        CASE WHEN instr(g.fields,'"skillsWorkedOnCount"') AND json_type(r.value,'$.skillIds')='array'
          THEN (SELECT count(DISTINCT value) FROM json_each(r.value,'$.skillIds') WHERE type='text' AND value!='')
          END AS skillsWorkedOnCount
        FROM agent_access a JOIN agent_consent g ON g.id=a.consent
        JOIN instructor_data d ON d.instructor_id=g.owner, json_each(d.blob,'$.reports') r
        WHERE a.id=? AND r.value->>'dogId'=g.dog AND r.value->>'authorInstructorId'=g.owner
          AND r.value->>'visibility'='shared' AND json_type(r.value,'$.redFlag')='false'
          AND r.value->>'sessionDate' BETWEEN g.first_day AND g.last_day
          AND length(r.value->>'sessionDate')=10 AND date(r.value->>'sessionDate','+0 days')=r.value->>'sessionDate'
        ORDER BY sessionDate,r.key LIMIT 51`,event),
    ])
    requireValid(audit.results.length === 1)
    return { sessions: rows.results.slice(0,50).map(row =>
      Object.fromEntries(Object.entries(row).filter(([,value]) => value !== null))),
      truncated: rows.results.length > 50 }
  }
  return { preview, approve, revoke, history, redeem, read }
}
