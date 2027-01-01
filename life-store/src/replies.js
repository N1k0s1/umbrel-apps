import { isRobot } from './keys.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const DAYS = 60;
const TITLE = (c) => `regexp_replace(lower(coalesce(${c}, '')), '^((re|fw|fwd)\\s*:\\s*)+', '')`;

/** Mail a machine wrote, even when it carries a person's address. An invitation still needs an answer, so it is not here. */
const AUTOMATIC = [
  /^(accepted|declined|tentative|tentatively accepted|cancell?ed( event)?|appointment (booked|confirmed|cancell?ed)): /i,
  /^(automatic reply|auto-?reply|auto(matic)? response|out of (the )?office)( ?:| ?-|$)/i,
  /\b(verification|security|log-?in|sign-?in|one-time|\d-digit) code\b|\bcode to (finish )?(log|sign)/i,
  /\bverify(ing)? your (email|account)\b/i,
  /\b(order|booking|purchase|payment) confirmation\b|\bthank(s| you) for your (recent )?(order|purchase|payment)\b/i,
];
export const isAutomatic = (title) => !/^(re|fwd?):/i.test(title || '') && AUTOMATIC.some((re) => re.test(title || ''));

/**
 * Email conversations where someone the owner knows wrote last. Known means they have a page, or the owner has written to them.
 * Marking one done or snoozed only lasts until they write again.
 */
export function makeReplies(db, edits) {
  async function list({ person, area } = {}) {
    const rows = await db.q(`WITH e AS (SELECT raw_id, source, account, area, at, title, left(body, 240) AS snippet, url, meta->>'thread' AS thread, coalesce((meta->>'sent')::boolean, false) AS sent, coalesce(meta->'labels', '[]') AS labels, meta->>'to' AS sent_to
        FROM life.items WHERE kind = 'email' AND at > now() - make_interval(days => ${DAYS}) AND at <= now() AND meta->>'thread' IS NOT NULL AND NOT coalesce(meta->'labels', '[]') ?| ARRAY['TRASH','SPAM']),
      last AS (SELECT DISTINCT ON (source, account, thread) * FROM e ORDER BY source, account, thread, at DESC, raw_id DESC)
      SELECT last.raw_id AS ref, last.source, last.account, last.area, last.at, last.title, last.snippet, last.url, last.labels ? 'UNREAD' AS unread, l.key, l.name AS written_name, p.id AS person, p.name, n.needs, n.ask, n.weight, n.by::text AS by
      FROM last JOIN life.links l ON l.raw_id = last.raw_id AND l.sender AND NOT l.mine
        LEFT JOIN mine.identities i ON i.key = l.key AND i.deleted_at IS NULL LEFT JOIN mine.people mp ON mp.id = i.person_id LEFT JOIN life.people p ON p.id = i.person_id
        LEFT JOIN mine.mail_notes n ON n.raw_id = last.raw_id
      WHERE NOT last.sent AND NOT last.labels ?| ARRAY['CATEGORY_PROMOTIONS','CATEGORY_SOCIAL','CATEGORY_FORUMS']
        AND length(coalesce(last.sent_to, '')) - length(replace(coalesce(last.sent_to, ''), '@', '')) <= 10
        AND NOT coalesce(mp.is_me OR mp.hidden, false)
        AND (p.id IS NOT NULL OR EXISTS (SELECT 1 FROM life.links x WHERE x.key = l.key AND x.kind = 'email' AND x.mine))
        AND NOT EXISTS (SELECT 1 FROM mine.senders s WHERE s.key = l.key AND s.deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM mine.threads d WHERE d.key = last.source || '|' || last.account || '|' || last.thread AND d.deleted_at IS NULL AND d.seen_at >= last.at AND (d.status = 'done' OR d.until > now()))
        AND NOT EXISTS (SELECT 1 FROM life.links a JOIN life.items ai ON ai.raw_id = a.raw_id AND ai.kind = 'email' WHERE a.key = l.key AND a.kind = 'email' AND a.mine AND NOT a.sender AND a.at > last.at AND ${TITLE('ai.title')} = ${TITLE('last.title')})
      ORDER BY last.at DESC`);
    const seen = new Set();
    // The same email can arrive in two accounts.
    const all = rows.filter((r) => { const id = `${r.key}|${r.title}|${+r.at}`; return !isRobot(r.key) && !isAutomatic(r.title) && !seen.has(id) && seen.add(id); });
    const threads = all.filter((r) => (!person || r.person === Number(person)) && (!area || r.area === area)).map(({ key, written_name, ...r }) => ({ ...r, name: r.name || written_name || key.slice(6) }));
    return { threads, areas: [...new Set(all.map((r) => r.area))].sort() };
  }

  const find = async (w, ref) => {
    const rows = await w.q(`SELECT o.source || '|' || o.account || '|' || (o.meta->>'thread') AS key, o.title, l.key AS sender, l.name, i.person_id, (SELECT max(at) FROM life.items x WHERE x.kind = 'email' AND x.source = o.source AND x.account = o.account AND x.meta->>'thread' = o.meta->>'thread') AS newest
      FROM life.items me JOIN life.links l ON l.raw_id = me.raw_id AND l.sender JOIN life.links ol ON ol.key = l.key AND ol.sender AND ol.at = me.at JOIN life.items o ON o.raw_id = ol.raw_id AND o.kind = 'email' AND o.title IS NOT DISTINCT FROM me.title
        LEFT JOIN mine.identities i ON i.key = l.key AND i.deleted_at IS NULL WHERE me.raw_id = $1 AND me.kind = 'email'`, [ref]);
    if (!rows.length) throw bad('That email is no longer there.', 404);
    if (rows[0].person_id) w.about(rows[0].person_id);
    return rows;
  };

  async function mark(ref, what, until = null) {
    if (!['done', 'snooze'].includes(what)) throw bad('what must be done or snooze.');
    if (what === 'snooze' && !(Date.parse(until) > Date.now())) throw bad('Snooze until a time later than now.');
    return edits.edit(what === 'done' ? 'Marked an email as done' : 'Snoozed an email', async (w) => {
      for (const r of await find(w, ref)) {
        const values = { status: what, until: what === 'snooze' ? new Date(until).toISOString() : null, seen_at: r.newest };
        const [have] = await w.q('SELECT id FROM mine.threads WHERE key = $1 AND deleted_at IS NULL', [r.key]);
        await (have ? w.update('threads', have.id, values) : w.insert('threads', { key: r.key, ...values }));
      }
    });
  }

  const never = (ref) => edits.edit('Stopped showing a sender in Needs reply', async (w) => {
    const [r] = await find(w, ref);
    if (!(await w.q('SELECT 1 FROM mine.senders WHERE key = $1 AND deleted_at IS NULL', [r.sender])).length) await w.insert('senders', { key: r.sender });
  });

  return { list, mark, never };
}
