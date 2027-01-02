import { unhurried } from './util.js';
import { chatKey, emailKey, emailKeys, isCrowd, isRobot, phoneKey, plainName, sameName } from './keys.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const LIVE = 'p.deleted_at IS NULL AND p.merged_into IS NULL';
const NAME = 'coalesce(p.name, p.auto_name)';
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max) || null;
const KINDS = { message: 'messages', email: 'emails', call: 'calls', meeting: 'meetings', event: 'meetings' };

/** The usual gap between the dates of a repeating event, in words. */
function howOften(times) {
  if (!times || times.length < 2) return null;
  const gaps = times.slice(1).map((t, i) => Math.round((t - times[i]) / 86_400_000)).sort((a, b) => a - b), g = gaps[gaps.length >> 1];
  return g <= 1 ? 'Every day' : g === 7 ? 'Every week' : g === 14 ? 'Every two weeks' : g >= 28 && g <= 31 ? 'Every month' : g >= 364 && g <= 366 ? 'Every year' : 'Repeats';
}

export function makePeople(db, edits) {
  /* ---------- working out who is who ---------- */

  let running;
  /** Safe to repeat. Only fills gaps: it never moves an address the owner has placed, and never joins two people by itself. */
  function match() { running ||= doMatch().finally(() => { running = null; }); return running; }

  async function doMatch() {
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock(727003)');
      const q = (sql, v) => c.query(sql, v).then((r) => r.rows);
      const people = new Map((await q(`SELECT id, name, auto_name, birthday, auto_birthday, auto_company, is_me, merged_into, deleted_at FROM mine.people`)).map((p) => [p.id, p]));
      const owner = new Map((await q('SELECT key, person_id FROM mine.identities WHERE deleted_at IS NULL')).map((i) => [i.key, i.person_id]));
      const mineKeys = new Set((await q("SELECT DISTINCT key FROM life.links WHERE kind = 'email' AND mine AND sender")).map((r) => r.key));
      const nameOf = (id) => { const p = people.get(id); return p.name || p.auto_name; };

      const create = async (name) => {
        const [{ id }] = await q('INSERT INTO mine.people (auto_name) VALUES ($1) RETURNING id', [text(name)]);
        people.set(id, { id, name: null, auto_name: text(name), auto_birthday: null, auto_company: null });
        return id;
      };
      const claim = async (key, id) => { if (owner.has(key)) return; owner.set(key, id); await q('INSERT INTO mine.identities (key, person_id) VALUES ($1, $2)', [key, id]); };

      // 0. Take off anything an older version took for a person. Someone the owner has touched, or who is reached another way, stays.
      const junk = await q(`SELECT p.id, p.auto_name, array_agg(i.key) AS keys FROM mine.people p JOIN mine.identities i ON i.person_id = p.id AND i.deleted_at IS NULL WHERE p.deleted_at IS NULL AND p.name IS NULL AND NOT p.added_by_me AND NOT p.is_me
        AND NOT EXISTS (SELECT 1 FROM mine.history h WHERE h.people @> ARRAY[p.id] AND h.undone_at IS NULL) GROUP BY 1, 2 HAVING bool_and(NOT i.by_me)`).then((rows) => rows.filter((p) => p.keys.every((k) => isRobot(k) || (k.startsWith('chat:') && isCrowd(p.auto_name)))));
      if (junk.length) {
        const ids = junk.map((p) => p.id); for (const p of junk) { people.delete(p.id); for (const k of p.keys) owner.delete(k); }
        await q('UPDATE mine.identities SET deleted_at = now(), updated_at = now() WHERE person_id = ANY($1) AND deleted_at IS NULL', [ids]); await q('UPDATE mine.people SET deleted_at = now(), updated_at = now() WHERE id = ANY($1)', [ids]);
      }

      // 1. Address book cards. Two cards sharing an address are one person only if the names agree.
      const cards = await q(`SELECT r.source, r.account, r.ext_id, i.title AS name, i.meta FROM life.items i JOIN core.raw r ON r.id = i.raw_id WHERE i.kind = 'contact' AND i.title IS NOT NULL ORDER BY r.source, r.id`);
      const facts = new Map(), nameCount = new Map();
      for (const k of cards) if (k.source === 'contacts') nameCount.set(k.name.trim().toLowerCase(), (nameCount.get(k.name.trim().toLowerCase()) || 0) + 1);
      for (const k of cards) {
        const cardKey = `card:${k.source}:${k.account}:${k.ext_id}`;
        const keys = [...(k.meta.phones || []).map((x) => phoneKey(x)), ...(k.meta.emails || []).map(emailKey)].filter(Boolean);
        let id = owner.get(cardKey);
        if (id === null) continue;
        if (id === undefined) {
          id = keys.map((x) => owner.get(x)).find((x) => x && sameName(nameOf(x), k.name)) ?? await create(k.name);
          await claim(cardKey, id);
        }
        for (const x of keys) await claim(x, id);
        // Call logs give a name instead of a number, which is only safe when one card has that name.
        if (k.source === 'contacts' && nameCount.get(k.name.trim().toLowerCase()) === 1) await claim(`who:${k.name.trim().toLowerCase()}`, id);
        const f = facts.get(id) || { name: '' };
        if (k.name.length > f.name.length) f.name = k.name;
        f.birthday ||= /^\d{4}-\d{2}-\d{2}$/.test(k.meta.birthday || '') ? k.meta.birthday : null;
        f.company ||= k.meta.company !== k.name ? k.meta.company : null;
        facts.set(id, f);
        if (keys.some((x) => mineKeys.has(x)) && !people.get(id).is_me) { people.get(id).is_me = true; await q('UPDATE mine.people SET is_me = true WHERE id = $1', [id]); }
      }
      for (const [id, f] of facts) {
        const p = people.get(id);
        if (p.auto_name !== f.name || (p.auto_birthday || null) !== (f.birthday || null) || (p.auto_company || null) !== (f.company || null)) {
          await q('UPDATE mine.people SET auto_name = $2, auto_birthday = $3, auto_company = $4 WHERE id = $1', [id, f.name, f.birthday || null, f.company || null]);
          p.auto_name = f.name; p.auto_birthday = f.birthday || null;
        }
      }

      // 2. One-to-one chats the owner has written in.
      const chats = await q(`SELECT source, meta->>'chat_id' AS chat_id, (array_agg(title ORDER BY at DESC))[1] AS title FROM life.items WHERE kind = 'message' AND meta->>'chat_id' IS NOT NULL
        GROUP BY 1, 2 HAVING bool_or((meta->>'mine')::boolean) AND count(DISTINCT meta->>'from') FILTER (WHERE NOT (meta->>'mine')::boolean) <= 1`);
      for (const ch of chats) {
        const key = chatKey(ch.source, ch.chat_id, ch.title);
        if (key && !owner.has(key) && !isCrowd(ch.title)) await claim(key, await create(ch.title));
      }

      // 3. People the owner has emailed, apart from announcements and robots.
      const mailed = await q(`SELECT l.key, (SELECT x.name FROM life.links x WHERE x.key = l.key AND x.name IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS name FROM life.links l WHERE l.kind = 'email' AND l.mine AND l.few GROUP BY 1`);
      for (const m of mailed) if (!owner.has(m.key) && !mineKeys.has(m.key) && !isRobot(m.key)) await claim(m.key, await create(m.name || m.key.slice(6)));

      await stats(q);

      // 4. The same full name is a hint, not proof, so the owner decides.
      const active = new Map((await q('SELECT person_id, messages + emails + calls + meetings AS n FROM life.person_stats')).map((r) => [r.person_id, r.n]));
      const groups = new Map();
      for (const p of people.values()) {
        const name = plainName(p.name || p.auto_name);
        if (!p.merged_into && !p.deleted_at && !p.is_me && name.includes(' ')) groups.set(name, [...(groups.get(name) || []), p.id]);
      }
      for (const ids of groups.values()) {
        const [first, ...rest] = ids.sort((a, b) => (active.get(b) || 0) - (active.get(a) || 0) || a - b);
        for (const other of rest) await q("INSERT INTO mine.matches (a, b, reason) VALUES (least($1::bigint, $2), greatest($1::bigint, $2), 'Same name') ON CONFLICT DO NOTHING", [first, other]);
      }
      // Weaker hints: "Kyle B" and the only Kyle with a surname in B, or the same birthday and a shared first name.
      const alive = [...people.values()].filter((p) => !p.merged_into && !p.deleted_at && !p.is_me).map((p) => ({ id: p.id, words: plainName(p.name || p.auto_name).split(' ').filter(Boolean), born: String(p.birthday || p.auto_birthday || '').slice(-5) })).filter((p) => p.words.length), byFirst = new Map();
      for (const p of alive) byFirst.set(p.words[0], [...(byFirst.get(p.words[0]) || []), p]);
      const hint = (x, y, why) => q('INSERT INTO mine.matches (a, b, reason) VALUES (least($1::bigint, $2), greatest($1::bigint, $2), $3) ON CONFLICT DO NOTHING', [x, y, why]);
      for (const same of byFirst.values()) {
        for (const p of same.filter((x) => x.words.length === 2 && x.words[1].length === 1)) { const full = same.filter((x) => x.words.length > 1 && x.words.at(-1).length > 1 && x.words.at(-1).startsWith(p.words[1])); if (full.length === 1) await hint(p.id, full[0].id, 'Same first name and initial'); }
        const days = new Map(); for (const p of same) if (/^\d\d-\d\d$/.test(p.born)) days.set(p.born, [...(days.get(p.born) || []), p]);
        for (const [first, ...rest] of days.values()) for (const p of rest) await hint(first.id, p.id, 'Same first name and birthday');
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }

  async function stats(q, ids = null) {
    await q('DELETE FROM life.person_stats WHERE $1::bigint[] IS NULL OR person_id = ANY($1)', [ids]);
    // An area counts when it is more than a stray record: three or more, and at least one in fifty.
    await q(`WITH part AS (SELECT p.person_id, r.area, count(*) AS n FROM life.person_items p JOIN core.raw r ON r.id = p.raw_id WHERE p.at <= now() AND ($1::bigint[] IS NULL OR p.person_id = ANY($1)) GROUP BY 1, 2),
        area AS (SELECT person_id, array_agg(area ORDER BY n DESC) AS areas FROM (SELECT *, sum(n) OVER (PARTITION BY person_id) AS total, max(n) OVER (PARTITION BY person_id) AS most FROM part) x WHERE n = most OR (n >= 3 AND n * 50 >= total) GROUP BY 1)
      INSERT INTO life.person_stats (person_id, last_at, last_source, messages, emails, calls, meetings, recent, areas)
      SELECT person_id, max(at) FILTER (WHERE kind <> 'event'), (array_agg(source ORDER BY at DESC) FILTER (WHERE kind <> 'event'))[1], count(*) FILTER (WHERE kind = 'message'), count(*) FILTER (WHERE kind = 'email'), count(*) FILTER (WHERE kind = 'call'),
        count(*) FILTER (WHERE kind IN ('meeting','event')), count(*) FILTER (WHERE at > now() - interval '90 days' AND kind <> 'event'), coalesce((SELECT areas FROM area a WHERE a.person_id = i.person_id), '{}')
      FROM life.person_items i WHERE at <= now() AND ($1::bigint[] IS NULL OR person_id = ANY($1)) GROUP BY 1`, [ids]);
  }
  /** An edit that moves addresses changes the counts for everyone it touched. */
  async function edit(label, fn) {
    const done = await edits.edit(label, fn);
    const [{ people }] = await db.q('SELECT people FROM mine.history WHERE id = $1', [done.id]);
    await stats(db.q, people);
    return done;
  }

  /* ---------- reading ---------- */

  const SORT = { last: 's.last_at DESC NULLS LAST, name', name: 'lower(name)', most: 'coalesce(s.recent, 0) DESC, s.last_at DESC NULLS LAST', added: 'p.created_at DESC' };
  const parts = unhurried(async () => (await db.q('SELECT area FROM core.raw WHERE area IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC')).map((r) => r.area));
  /** What to call each part of life. The names are the owner's, from settings, such as {"work": "The Shop"}. */
  async function areaNames() {
    const [ids, [row]] = await Promise.all([parts(), db.q("SELECT (SELECT value FROM core.settings WHERE key = 'area_names') AS names")]);
    return [...new Set([...ids, ...Object.keys(row.names || {})])].map((id) => ({ id, name: row.names?.[id] || id.replace(/^./, (c) => c.toUpperCase()) }));
  }

  async function list({ q, sort = 'last', tag, area, company, show = 'talked' } = {}) {
    const [rows, companies, tags, names, waiting] = await Promise.all([db.q(`SELECT * FROM (SELECT p.id, ${NAME} AS name, coalesce(p.company, p.auto_company) AS company, coalesce(p.birthday, life.birthday(p.auto_birthday)) AS birthday, p.tags, p.favourite, p.created_at, p.areas AS chosen,
          (SELECT substr(min(key), 7) FROM mine.identities i WHERE i.person_id = p.id AND i.deleted_at IS NULL AND key LIKE 'email:%') AS email, (SELECT substr(min(key), 7) FROM mine.identities i WHERE i.person_id = p.id AND i.deleted_at IS NULL AND key LIKE 'phone:%') AS phone FROM mine.people p
        WHERE ${LIVE} AND (p.hidden OR p.is_me) = ($3 = 'hidden')) p LEFT JOIN life.person_stats s ON s.person_id = p.id
      WHERE ($1::text IS NULL OR strpos(lower(p.name), lower($1)) > 0 OR strpos(lower(coalesce(p.company, '')), lower($1)) > 0 OR EXISTS (SELECT 1 FROM mine.identities i WHERE i.person_id = p.id AND i.deleted_at IS NULL AND i.key ~ '^(email|phone):' AND strpos(i.key, lower($1)) > 0))
        AND ($2::text IS NULL OR $2 = ANY(p.tags)) AND ($4::text IS NULL OR $4 = ANY(coalesce(p.chosen, s.areas))) AND ($5::text IS NULL OR lower(p.company) = lower($5)) AND ($3 <> 'favourites' OR p.favourite)
        AND ($3 <> 'talked' OR $1::text IS NOT NULL OR ((s.last_at IS NOT NULL OR EXISTS (SELECT 1 FROM mine.history h WHERE h.people @> ARRAY[p.id] AND h.undone_at IS NULL)) AND (p.favourite OR NOT EXISTS (SELECT 1 FROM mine.about ab WHERE ab.person_id = p.id AND (ab.verdict IN ('bot', 'group') OR (ab.verdict = 'business' AND (ab.by_me OR (coalesce(s.calls, 0) = 0 AND coalesce(s.messages, 0) < 10))))))))
        AND ($3 <> 'other' OR EXISTS (SELECT 1 FROM mine.about ab WHERE ab.person_id = p.id AND (ab.verdict IN ('bot', 'group') OR (ab.verdict = 'business' AND (ab.by_me OR (coalesce(s.calls, 0) = 0 AND coalesce(s.messages, 0) < 10))))))
      ORDER BY ${SORT[sort] || SORT.last} LIMIT 3000`, [text(q), text(tag), show, text(area), text(company)]),
      db.q(`SELECT min(company) AS company, count(*) AS n FROM (SELECT coalesce(p.company, p.auto_company) AS company FROM mine.people p WHERE ${LIVE} AND NOT p.hidden) x WHERE company IS NOT NULL GROUP BY lower(company) HAVING count(*) > 1 ORDER BY 2 DESC, 1 LIMIT 60`),
      db.q(`SELECT tag, count(*) AS n FROM mine.people p, unnest(p.tags) tag WHERE ${LIVE} GROUP BY 1 ORDER BY 1`),
      areaNames(), self.matches()]);
    return { people: rows.map(({ person_id, chosen, areas, ...r }) => ({ ...r, areas: chosen || areas || [], guessed: !chosen })), tags, companies, areas: names, waiting: waiting.length };
  }

  async function get(id) {
    const [p] = await db.q(`SELECT p.id, ${NAME} AS name, p.auto_name, coalesce(p.birthday, life.birthday(p.auto_birthday)) AS birthday, coalesce(p.company, p.auto_company) AS company, p.met, p.tags, p.favourite, p.hidden, p.is_me, p.merged_into, coalesce(p.areas, s.areas, '{}') AS areas, p.areas IS NULL AS guessed, s.last_at, s.last_source,
        coalesce(s.messages, 0) AS messages, coalesce(s.emails, 0) AS emails, coalesce(s.calls, 0) AS calls, coalesce(s.meetings, 0) AS meetings, coalesce(s.recent, 0) AS recent
      FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.id = $1 AND p.deleted_at IS NULL`, [id]);
    if (!p) throw bad('Nobody with that id.', 404);
    if (p.merged_into) return get(p.merged_into);
    const [identities, notes, fields, relationships, history, [about], learnt] = await Promise.all([
      db.q("SELECT id, key, by_me FROM mine.identities WHERE person_id = $1 AND deleted_at IS NULL AND key !~ '^(card|who):' ORDER BY key", [id]),
      db.q('SELECT id, body, created_at, updated_at FROM mine.notes WHERE person_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC', [id]),
      db.q('SELECT id, label, value FROM mine.fields WHERE person_id = $1 AND deleted_at IS NULL ORDER BY id', [id]),
      db.q(`SELECT r.id, r.type, p.id AS other_id, ${NAME} AS name FROM mine.relationships r JOIN mine.people p ON p.id = CASE WHEN r.person_id = $1 THEN r.other_id ELSE r.person_id END
        WHERE $1 IN (r.person_id, r.other_id) AND r.deleted_at IS NULL AND ${LIVE} ORDER BY r.id`, [id]),
      edits.history({ person: id, limit: 20 }),
      // Someone the owner texts or calls is never left out for sounding like a business.
      db.q("SELECT a.summary, a.verdict, a.reason, a.by_me, a.verdict IN ('bot', 'group') OR (a.verdict = 'business' AND (a.by_me OR (coalesce(s.calls, 0) = 0 AND coalesce(s.messages, 0) < 10))) AS out FROM mine.about a LEFT JOIN life.person_stats s ON s.person_id = a.person_id WHERE a.person_id = $1", [id]),
      db.q('SELECT id, kind, text, day::text AS day, raw_id AS ref, kept FROM mine.learned WHERE person_id = $1 AND deleted_at IS NULL ORDER BY kept DESC, id DESC LIMIT 60', [id]),
    ]);
    const labels = await db.q("SELECT DISTINCT ON (key) key, name FROM life.links WHERE key = ANY($1) AND name IS NOT NULL ORDER BY key, at DESC", [identities.map((i) => i.key)]);
    return { ...p, identities: identities.map((i) => ({ ...i, name: labels.find((l) => l.key === i.key)?.name || null })), notes, fields, relationships, history, about: about || null, learned: learnt };
  }

  /**
   * Newest first. Emails and calls stand alone. A day of messages in one app is one entry, and so is a repeating event,
   * whose id is the series followed by the date. The same event seen from two calendars is one event.
   */
  async function timeline(id, { kind, offset = 0, limit = 40 } = {}) {
    const n = Math.min(Math.max(1, Number(limit) || 40), 300), from = Math.max(0, Number(offset) || 0);
    if (kind && !KINDS[kind]) throw bad('Unknown kind.');
    const kinds = kind ? Object.keys(KINDS).filter((k) => KINDS[k] === KINDS[kind]) : Object.keys(KINDS);
    const hit = `WITH hit AS (SELECT p.raw_id, p.kind, p.source, p.at, CASE p.kind WHEN 'message' THEN p.source || life.local_day(p.at)
        WHEN 'event' THEN life.series(r.source, r.ext_id) ELSE p.raw_id::text END AS bunch
      FROM life.person_items p JOIN core.raw r ON r.id = p.raw_id WHERE p.person_id = $1 AND p.kind = ANY($2) AND p.at IS NOT NULL)`;
    const full = `SELECT page.*, i.title, i.url, left(i.body, 240) AS snippet, i.area, i.end_at, coalesce((i.meta->>'sent')::boolean, (i.meta->>'mine')::boolean, (i.meta->>'outgoing')::boolean, false) AS mine, coalesce(i.meta->'labels' ? 'UNREAD', false) AS unread
      FROM page JOIN LATERAL (SELECT * FROM life.items x WHERE x.raw_id = page.ref AND x.kind = page.kind LIMIT 1) i ON true`;
    const TIMES = "CASE WHEN kind = 'event' THEN array_agg(DISTINCT at ORDER BY at) END AS times";
    const [rows, coming] = await Promise.all([
      db.q(`${hit}, page AS (SELECT kind, max(at) FILTER (WHERE at <= now()) AS at, CASE WHEN kind = 'message' THEN count(*) ELSE count(DISTINCT at) FILTER (WHERE at <= now()) END AS count, min(source) AS source,
          (array_agg(raw_id ORDER BY at DESC, raw_id DESC) FILTER (WHERE at <= now()))[1] AS ref, ${TIMES} FROM hit GROUP BY kind, bunch HAVING min(at) <= now() ORDER BY 2 DESC, bunch LIMIT $3 OFFSET $4)
        ${full} ORDER BY page.at DESC, page.ref DESC`, [id, kinds, n + 1, from]),
      from || !kinds.includes('event') ? [] : db.q(`${hit}, page AS (SELECT kind, min(at) FILTER (WHERE at > now()) AS at, min(source) AS source, (array_agg(raw_id ORDER BY at) FILTER (WHERE at > now()))[1] AS ref, ${TIMES}
          FROM hit WHERE kind = 'event' GROUP BY kind, bunch HAVING min(at) FILTER (WHERE at > now()) < now() + interval '60 days' ORDER BY 2 LIMIT 5) ${full} ORDER BY page.at`, [id, kinds]),
    ]);
    const tidy = ({ times, ...e }) => ({ ...e, repeats: howOften(times) });
    return { entries: rows.slice(0, n).map(tidy), coming: coming.map(tidy), next: rows.length > n ? from + n : null };
  }

  /** The whole email conversation that one email belongs to, oldest first. */
  const thread = (ref) => db.q(`SELECT i.raw_id AS ref, i.account, i.at, i.title, i.body, i.url, i.meta->>'from' AS "from", i.meta->>'to' AS "to", (i.meta->>'sent')::boolean AS mine, i.meta->'attachments' AS attachments
    FROM life.items me JOIN life.items i ON i.kind = 'email' AND i.source = me.source AND i.account = me.account AND i.meta->>'thread' = me.meta->>'thread' WHERE me.raw_id = $1 AND me.kind = 'email' ORDER BY i.at LIMIT 200`, [ref])
    .then((rows) => { if (!rows.length) throw bad('That email is no longer there.', 404); return rows; });

  /** Messages in the same chat, up to the end of that day. Pass before to go further back. */
  async function chat(ref, { before, limit = 100 } = {}) {
    const n = Math.min(Math.max(1, Number(limit) || 100), 300);
    const rows = await db.q(`SELECT i.raw_id AS ref, i.at, i.body, i.title, i.source, i.meta->>'from' AS "from", (i.meta->>'mine')::boolean AS mine FROM life.items me JOIN life.items i ON i.kind = 'message' AND i.source = me.source AND i.meta->>'chat_id' = me.meta->>'chat_id'
      WHERE me.raw_id = $1 AND me.kind = 'message' AND CASE WHEN $2::timestamptz IS NULL THEN life.local_day(i.at) <= life.local_day(me.at) ELSE i.at < $2 END ORDER BY i.at DESC, i.raw_id DESC LIMIT $3`, [ref, before || null, n + 1]);
    const messages = rows.slice(0, n).reverse();
    return { messages, older: rows.length > n ? messages[0].at : null };
  }

  const matches = () => db.q(`SELECT m.id, m.reason, a.id AS a_id, a.name AS a_name, b.id AS b_id, b.name AS b_name, a.n + b.n AS n,
      (SELECT array_agg(key ORDER BY key) FROM mine.identities WHERE person_id = a.id AND deleted_at IS NULL AND key !~ '^(card|who):') AS a_keys, (SELECT array_agg(key ORDER BY key) FROM mine.identities WHERE person_id = b.id AND deleted_at IS NULL AND key !~ '^(card|who):') AS b_keys
    FROM mine.matches m, LATERAL (SELECT p.id, ${NAME} AS name, coalesce(s.messages + s.emails + s.calls + s.meetings, 0) AS n FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.id = m.a AND ${LIVE} AND NOT p.is_me) a,
      LATERAL (SELECT p.id, ${NAME} AS name, coalesce(s.messages + s.emails + s.calls + s.meetings, 0) AS n FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.id = m.b AND ${LIVE} AND NOT p.is_me) b
    WHERE m.same IS NULL AND m.deleted_at IS NULL ORDER BY n DESC, m.id`);

  /* ---------- changing ---------- */

  const areaList = (v) => (v === null ? null : [...new Set((Array.isArray(v) ? v : []).map((x) => text(x, 40)?.toLowerCase()).filter(Boolean))]);
  const RULES = {
    areas: areaList,
    name: (v) => text(v), company: (v) => text(v), met: (v) => text(v, 2000), favourite: Boolean, hidden: Boolean, is_me: Boolean,
    birthday: (v) => { const s = text(v); if (s && !/^(\d{4}|-)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s)) throw bad('Write the birthday as year-month-day, or --month-day without a year.'); return s; },
    tags: (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map((x) => text(x, 40)).filter(Boolean))],
  };
  async function change(id, patch) {
    const values = Object.fromEntries(Object.entries(patch).map(([k, v]) => { if (!Object.hasOwn(RULES, k)) throw bad(`Unknown field ${k}.`); return [k, RULES[k](v)]; }));
    if (!Object.keys(values).length) throw bad('Nothing to change.');
    return edit(`Changed ${Object.keys(values).join(', ')}`, async (w) => { w.about(id); await w.update('people', id, values); });
  }
  /** The same tag or part of life, put on or taken off several people as one change. */
  async function group(ids, { tag, area, on = true }) {
    // "sailing" and "Sailing" are one group. The spelling already in use wins.
    const typed = text(tag, 40), t = typed && ((await db.q('SELECT tag FROM mine.people p, unnest(p.tags) tag WHERE p.deleted_at IS NULL AND lower(tag) = lower($1) GROUP BY 1 ORDER BY count(*) DESC LIMIT 1', [typed]))[0]?.tag || typed), a = text(area, 40)?.toLowerCase(), all = [...new Set(ids)];
    if (!all.length || all.length > 1000) throw bad('Choose some people.'); if (!t === !a) throw bad('Choose a group.');
    return edit(`${on ? 'Added' : 'Took'} ${all.length === 1 ? 'someone' : `${all.length} people`} ${on ? 'to' : 'out of'} ${t || a}`, async (w) => {
      const rows = await w.q(`SELECT p.id, p.tags, coalesce(p.areas, s.areas, '{}') AS areas FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.id = ANY($1) AND ${LIVE}`, [all]); if (rows.length !== all.length) throw bad('Nobody with that id.', 404);
      for (const p of rows) { const had = t ? p.tags : p.areas, x = t || a, now = on ? [...new Set([...had, x])] : had.filter((y) => y !== x); if (now.length !== had.length || a) { w.about(p.id); await w.update('people', p.id, t ? { tags: now } : { areas: now }); } }
    });
  }
  /** The owner's word on whether these are people. It beats the small model's, for good. */
  async function real(ids, yes) {
    const was = await db.q('SELECT person_id, verdict, by_me FROM mine.about WHERE person_id = ANY($1)', [ids]);
    for (const id of ids) await db.q("INSERT INTO mine.about (person_id, verdict, by_me) VALUES ($1, $2, true) ON CONFLICT (person_id) DO UPDATE SET verdict = $2, by_me = true, updated_at = now()", [id, yes ? 'person' : 'business']);
    return { id: null, was };
  }
  const learned = (id, keep) => edit(keep ? 'Kept something from messages' : 'Binned something from messages', async (w) => { const l = await owned(w, 'learned', id); w.about(l.person_id); return keep ? w.update('learned', id, { kept: true }) : w.remove('learned', id); });
  const add = async (name) => {
    if (!text(name)) throw bad('A name is needed.');
    return (await edit('Added', async (w) => { const id = await w.insert('people', { name: text(name), added_by_me: true, tags: [], favourite: false, hidden: false, is_me: false }); w.about(id); return id; })).result;
  };
  const owned = async (w, t, id) => { const [r] = await w.q(`SELECT * FROM mine.${t} WHERE id = $1 AND deleted_at IS NULL`, [id]); if (!r) throw bad('That is no longer there.', 404); return r; };

  const addNote = async (id, body) => {
    if (!text(body, 50_000)) throw bad('The note is empty.');
    return (await edit('Added a note', (w) => { w.about(id); return w.insert('notes', { person_id: id, body: text(body, 50_000) }); })).result;
  };
  const changeNote = (id, body) => edit(text(body, 50_000) ? 'Changed a note' : 'Removed a note', async (w) => { const n = await owned(w, 'notes', id); w.about(n.person_id); return text(body, 50_000) ? w.update('notes', id, { body: text(body, 50_000) }) : w.remove('notes', id); });

  const setField = async (person, id, label, value) => {
    const [l, v] = [text(label, 60), text(value, 2000)];
    if (!id && (!l || !v)) throw bad('Give it a name and a value.');
    return (await edit(id && !v ? `Removed ${l || 'a detail'}` : `Set ${l}`, async (w) => {
      w.about(person);
      if (!id) return w.insert('fields', { person_id: person, label: l, value: v });
      if ((await owned(w, 'fields', id)).person_id !== Number(person)) throw bad('That detail belongs to someone else.');
      await (v ? w.update('fields', id, { ...(l && { label: l }), value: v }) : w.remove('fields', id)); return id;
    })).result;
  };

  const relate = async (a, b, type) => {
    if (Number(a) === Number(b)) throw bad('Choose someone else.');
    if (!text(type, 60)) throw bad('Say how they are connected.');
    return (await edit('Added a relationship', (w) => { w.about(a, b); return w.insert('relationships', { person_id: a, other_id: b, type: text(type, 60) }); })).result;
  };
  const unrelate = (id) => edit('Removed a relationship', async (w) => { const r = await owned(w, 'relationships', id); w.about(r.person_id, r.other_id); await w.remove('relationships', id); });

  const toKey = (v) => emailKey(v) || phoneKey(v);
  async function addIdentity(person, value) {
    const key = toKey(value);
    if (!key) throw bad('That is not an email address or phone number.');
    return edit('Added an address', async (w) => {
      w.about(person);
      const [have] = await w.q('SELECT id, person_id FROM mine.identities WHERE key = $1 AND deleted_at IS NULL', [key]);
      if (have?.person_id && have.person_id !== Number(person)) { const [o] = await w.q(`SELECT ${NAME} AS name FROM mine.people p WHERE id = $1`, [have.person_id]); throw bad(`${o.name} already has that. Merge them, or take it off ${o.name} first.`, 409); }
      return have ? w.update('identities', have.id, { person_id: person, by_me: true }) : w.insert('identities', { key, person_id: person, by_me: true });
    });
  }
  /** To another person, to a new one (to = 'new'), or to nobody (to = null). It is marked as the owner's choice, so matching leaves it there. */
  const moveIdentity = (id, to) => edit(to ? 'Moved an address' : 'Took off an address', async (w) => {
    const i = await owned(w, 'identities', id);
    if (i.person_id) w.about(i.person_id);
    if (to === 'new') { const [l] = await w.q('SELECT name FROM life.links WHERE key = $1 AND name IS NOT NULL ORDER BY at DESC LIMIT 1', [i.key]); to = await w.insert('people', { name: l?.name || i.key.replace(/^\w+:/, ''), tags: [], favourite: false, hidden: false, is_me: false, added_by_me: true }); }
    if (to) w.about(to);
    await w.update('identities', id, { person_id: to || null, by_me: true });
    return to || null;
  });

  async function join(w, keep, other) {
    if (Number(keep) === Number(other)) throw bad('Choose two different people.');
    const load = async (id) => { const [p] = await w.q(`SELECT p.*, ${NAME} AS shown FROM mine.people p WHERE p.id = $1 AND ${LIVE}`, [id]); if (!p) throw bad('Nobody with that id.', 404); return p; };
    const a = await load(keep), b = await load(other);
    w.about(keep, other);
    for (const t of ['identities', 'notes', 'fields', 'guests', 'learned', 'insights', 'face_links']) for (const r of await w.q(`SELECT id FROM mine.${t} WHERE person_id = $1 AND deleted_at IS NULL`, [other])) await w.update(t, r.id, { person_id: keep });
    const rhythms = await w.q('SELECT id, person_id FROM mine.rhythms WHERE person_id IN ($1, $2) AND deleted_at IS NULL', [keep, other]), theirs = rhythms.find((r) => r.person_id === Number(other));
    if (theirs) await (rhythms.length > 1 ? w.remove('rhythms', theirs.id) : w.update('rhythms', theirs.id, { person_id: keep }));
    const pictures = await w.q('SELECT id, person_id FROM mine.face_photos WHERE person_id IN ($1, $2) AND deleted_at IS NULL', [keep, other]), kept = pictures.some((f) => f.person_id === Number(keep));
    for (const f of pictures) if (f.person_id === Number(other)) await (kept ? w.remove('face_photos', f.id) : w.update('face_photos', f.id, { person_id: keep }));
    for (const r of await w.q('SELECT id, person_id, other_id FROM mine.relationships WHERE $1 IN (person_id, other_id) AND deleted_at IS NULL', [other])) {
      const [x, y] = [r.person_id, r.other_id].map((p) => (p === Number(other) ? Number(keep) : p));
      await (x === y ? w.remove('relationships', r.id) : w.update('relationships', r.id, { person_id: x, other_id: y }));
    }
    await w.update('people', keep, { name: a.shown, birthday: a.birthday ?? b.birthday, company: a.company ?? b.company, met: [a.met, b.met].filter(Boolean).join('\n') || null, tags: [...new Set([...a.tags, ...b.tags])], favourite: a.favourite || b.favourite, ...((a.areas || b.areas) && { areas: [...new Set([...(a.areas || []), ...(b.areas || [])])] }) });
    await w.update('people', other, { merged_into: keep });
  }
  /** One change however many there are, so one undo takes it all back. */
  const merge = (keep, others) => {
    const rest = [...new Set([others].flat().map(Number))]; if (!rest.length || rest.length > 10) throw bad('Choose up to ten people to merge.');
    return edit(rest.length > 1 ? `Merged ${rest.length + 1} people` : 'Merged two people', async (w) => { for (const other of rest) await join(w, keep, other); });
  };

  const decide = (id, same) => edit(same ? 'Merged two people' : 'Marked as different people', async (w) => {
    const m = await owned(w, 'matches', id);
    if (m.same !== null) throw bad('That one is already decided.', 409);
    w.about(m.a, m.b);
    await w.update('matches', id, { same: !!same });
    if (!same) return;
    const [k] = await w.q('SELECT p.id FROM mine.people p LEFT JOIN life.person_stats s ON s.person_id = p.id WHERE p.id IN ($1, $2) ORDER BY (p.name IS NOT NULL) DESC, coalesce(s.messages + s.emails + s.calls + s.meetings, 0) DESC, p.id LIMIT 1', [m.a, m.b]);
    await join(w, k.id, k.id === m.a ? m.b : m.a);
  });

  async function undo(id) { const r = await edits.undo(id); await stats(db.q, r.people); return r; }

  const self = { match, areaNames, group, real, learned, list, get, timeline, thread, chat, matches, change, add, addNote, changeNote, setField, relate, unrelate, addIdentity, moveIdentity, merge, decide, undo };
  return self;
}
