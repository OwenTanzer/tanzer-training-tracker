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

// Leases prevent concurrent delivery on retries. No author or free text leaves D1.
export async function notify(env: Env, target?: string) {
  if (!env.FEEDBACK_WEBHOOK) return;
  const url = new URL(env.FEEDBACK_WEBHOOK);
  if (url.origin !== 'https://discord.com' || !url.pathname.startsWith('/api/webhooks/')) return;
  url.searchParams.set('wait', 'true');
  const row = await env.DB.prepare(`
    UPDATE feedback SET next_attempt = unixepoch()+600, attempts = attempts+1
    WHERE id = (SELECT id FROM feedback WHERE next_attempt <= unixepoch()
      AND (? IS NULL OR id = ?) ORDER BY next_attempt, created_at LIMIT 1)
    RETURNING id, kind
  `).bind(target ?? null, target ?? null).first<{ id: string; kind: string }>();
  if (!row) return;
  const response = await fetch(url, {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: 'Training Tracker · ' + (row.kind === 'bug' ? 'Bug report' : 'Feedback') + ' · ' + row.id,
      allowed_mentions: { parse: [] },
    }),
  });
  if (!response.ok) return;
  const receipt = await response.json<{ id?: string }>();
  if (typeof receipt.id !== 'string' || !receipt.id) return;
  await env.DB.prepare('UPDATE feedback SET receipt = ?, next_attempt = NULL WHERE id = ?')
    .bind(receipt.id, row.id).run();
}
