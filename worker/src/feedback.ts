import type { Env } from './types';

export async function saveFeedback(request: Request, env: Env, author: string) {
  if (Number(request.headers.get('Content-Length')) > 16384) return { status: 413 };
  const input = await request.json<Record<string, unknown>>().catch(() => null);
  const { id, kind, description, screen = null } = input ?? {};
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
    || (kind !== 'bug' && kind !== 'feedback')
    || typeof description !== 'string' || !description.trim() || description.length > 2000
    || (screen !== null && screen !== 'tracker' && screen !== 'recovery')) return { status: 400 };

  const result = await env.DB.prepare(`
    INSERT INTO feedback(id, instructor_id, kind, description, screen)
    SELECT ?, ?, ?, ?, ? WHERE
      (SELECT count(*) FROM feedback WHERE instructor_id = ? AND created_at > unixepoch()-3600) < 10
    ON CONFLICT(id) DO NOTHING
  `).bind(id, author, kind, description.trim(), screen, author).run();
  if (!result.success) throw new Error('Feedback store unavailable');
  if (!result.meta.changes) {
    const prior = await env.DB.prepare(
      'SELECT instructor_id, kind, description, screen FROM feedback WHERE id = ?'
    ).bind(id).first();
    if (!prior) return { status: 429 };
    if (prior.instructor_id !== author || prior.kind !== kind ||
      prior.description !== description.trim() || prior.screen !== screen) return { status: 409 };
  }
  return { status: 200, id };
}

// Only the fixed slot names below enter SQL. Never select report text or author.
async function deliver(db: D1Database, email: SendEmail, from: string, to: string,
  slot: 'owner' | 'reviewer', target?: string) {
  const row = await db.prepare(`
    UPDATE feedback SET ${slot}_next = unixepoch()+600, ${slot}_attempts = ${slot}_attempts+1
    WHERE id = (SELECT id FROM feedback WHERE ${slot}_next <= unixepoch()
      AND (? IS NULL OR id = ?) ORDER BY ${slot}_next, created_at LIMIT 1)
    RETURNING id, kind
  `).bind(target ?? null, target ?? null).first<{ id: string; kind: string }>();
  if (!row) return;
  const kind = row.kind === 'bug' ? 'Bug report' : 'Feedback';
  const receipt = await email.send({
    from, to,
    subject: 'Training Tracker · ' + kind + ' · ' + row.id,
    text: 'A new report is ready for review.\nReport ID ' + row.id,
  });
  if (!receipt?.messageId) return;
  await db.prepare(`UPDATE feedback SET ${slot}_receipt = ?, ${slot}_next = NULL WHERE id = ?`)
    .bind(receipt.messageId, row.id).run();
}

export async function notify(env: Env, target?: string) {
  const { DB, FEEDBACK_EMAIL: mail, FEEDBACK_FROM: from,
    FEEDBACK_OWNER: owner, FEEDBACK_REVIEWER: reviewer } = env;
  if (!mail || !from || !owner || !reviewer || owner === reviewer) return;
  const results = await Promise.allSettled([
    deliver(DB, mail, from, owner, 'owner', target),
    deliver(DB, mail, from, reviewer, 'reviewer', target),
  ]);
  if (results.some(result => result.status === 'rejected')) console.warn('Feedback email deferred');
}
