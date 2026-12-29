const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const DAY = 86_400_000;
/** How often, in days, and what to call it. */
export const RHYTHMS = [[7, 'Every week'], [14, 'Every two weeks'], [30, 'Every month'], [90, 'Every three months'], [180, 'Twice a year'], [365, 'Every year']];
const NEVER = 0; // kept as a row, so the person is not suggested again

/**
 * Keep in touch. The owner chooses a rhythm for a person. Who is due comes from real messages, calls, emails and meetings,
 * so there is nothing to record.
 */
export function makeTouch(db, edits) {
  /**
   * People without a rhythm who might want one. Only chats and calls that went both ways count: going by email as well
   * fills this with companies. A favourite is always here.
   */
  const suggest = (now) => db.q(`WITH d AS (SELECT i.person_id, life.local_day(l.at) AS day, bool_or(l.mine) AS mine, bool_or(NOT l.mine) AS theirs
        FROM mine.identities i JOIN life.links l USING (key) WHERE i.deleted_at IS NULL AND i.person_id IS NOT NULL AND l.kind IN ('message','call') AND l.at BETWEEN $1::timestamptz - interval '365 days' AND $1 GROUP BY 1, 2),
      s AS (SELECT person_id, count(*) AS days, (max(day) - min(day))::float8 / greatest(count(*) - 1, 1) AS gap FROM d GROUP BY 1 HAVING count(*) >= 8 AND count(*) FILTER (WHERE mine) >= 3 AND count(*) FILTER (WHERE theirs) >= 3)
    SELECT p.id, p.name, p.favourite, p.last_at, p.last_source, s.days, s.gap FROM life.people p LEFT JOIN s ON s.person_id = p.id
    WHERE (s.days IS NOT NULL OR p.favourite) AND p.name ~ '[[:alpha:]]' AND p.name !~ '[@#]' AND NOT EXISTS (SELECT 1 FROM mine.rhythms r WHERE r.person_id = p.id AND r.deleted_at IS NULL)
    ORDER BY s.days DESC NULLS LAST, p.id`, [now]).then((rows) => {
    const all = rows.map(({ favourite, gap, ...p }) => {
      const quiet = p.last_at ? (now - p.last_at) / DAY : Infinity;
      return { ...p, why: favourite ? 'favourite' : quiet > Math.max(14, gap * 3) ? 'quiet' : 'often', every: p.days ? (RHYTHMS.find(([n]) => n >= gap * 2) || RHYTHMS.at(-1))[0] : 90 };
    });
    const of = (why, n) => all.filter((p) => p.why === why).slice(0, n);
    return [...of('favourite', 10), ...of('quiet', 10), ...of('often', 10)].slice(0, 20);
  });

  /** Who to suggest hardly changes, and is the slow part, so it is worked out at most every ten minutes. */
  let last;
  const suggested = (now) => { if (Math.abs(now - Date.now()) > 60_000) return suggest(now); if (!last || last.at !== edits.changes() || Date.now() - last.since > 600_000) { last = { at: edits.changes(), since: Date.now(), rows: suggest(now) }; last.rows.catch(() => { last = null; }); } return last.rows; };

  async function list({ person, now = new Date() } = {}) {
    const rows = await db.q(`SELECT p.id, p.name, p.favourite, p.last_at, p.last_source, r.every_days AS every, r.snoozed_until, r.created_at FROM mine.rhythms r JOIN life.people p ON p.id = r.person_id
      WHERE r.deleted_at IS NULL AND r.every_days > 0 AND ($1::bigint IS NULL OR p.id = $1)`, [person ?? null]);
    const people = rows.map(({ created_at, ...p }) => {
      const due_at = new Date(+(p.last_at || created_at) + p.every * DAY);
      return { ...p, due_at, due: due_at <= now && !(p.snoozed_until > now) };
    }).sort((a, b) => b.due - a.due || a.due_at - b.due_at);
    return { people, suggestions: person ? [] : await suggested(now), rhythms: RHYTHMS.map(([days, name]) => ({ days, name })) };
  }

  const check = async (id) => { const [p] = await db.q('SELECT name FROM life.people WHERE id = $1', [id]); if (!p) throw bad('Nobody with that id.', 404); return p.name || 'someone'; };
  const current = (w, id) => w.q('SELECT id FROM mine.rhythms WHERE person_id = $1 AND deleted_at IS NULL', [id]).then((r) => r[0]);

  /** A number of days, 'never' to stop suggesting them, or null to go back to undecided. */
  async function set(id, every) {
    if (every !== null && every !== 'never' && !RHYTHMS.some(([n]) => n === every)) throw bad('Choose how often from the list.');
    const name = await check(id);
    return edits.edit(every === null ? `Stopped keeping in touch with ${name}` : every === 'never' ? `Stopped suggesting ${name}` : `Keep in touch with ${name}`, async (w) => {
      w.about(id);
      const have = await current(w, id);
      if (every === null) { if (!have) throw bad('Nothing to change.'); return w.remove('rhythms', have.id); }
      const values = { every_days: every === 'never' ? NEVER : every, snoozed_until: null };
      return have ? w.update('rhythms', have.id, values) : w.insert('rhythms', { person_id: id, ...values });
    });
  }

  async function snooze(id, until) {
    if (!(Date.parse(until) > Date.now())) throw bad('Snooze until a time later than now.');
    const name = await check(id);
    return edits.edit(`Snoozed ${name}`, async (w) => {
      w.about(id);
      const have = await current(w, id);
      if (!have) throw bad('Choose how often to keep in touch first.');
      await w.update('rhythms', have.id, { snoozed_until: new Date(until).toISOString() });
    });
  }

  return { list, set, snooze };
}
