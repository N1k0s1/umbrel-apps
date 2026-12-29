import crypto from 'node:crypto';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
export const realDay = (v) => { const d = new Date(`${v}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== v) throw bad('That day could not be read.'); return v; };
const LONGEST = 200_000, SITTING = "interval '10 minutes'";

/** Which words an editor started from. A save that started from something else would write over it. */
export const revOf = (...parts) => crypto.createHash('sha256').update(parts.map((p) => p ?? '').join('\u0000')).digest('hex').slice(0, 16);

/** Null bytes and broken characters, which Postgres refuses, come out. */
export function words(v, max = LONGEST) {
  const s = String(v ?? '').replaceAll('\u0000', '').toWellFormed();
  if (s.length > max) throw bad(`That is too long to save. The most is ${max.toLocaleString('en')} characters.`);
  return s;
}

/**
 * Saves a row that saves itself while the owner types. Saves within ten minutes join the first one, so history holds one change for each sitting
 * and undo goes back to before it. made says that sitting is also the one that made the row. check(row) runs on the locked row, and refuses by throwing.
 */
export async function sitting({ db, edits }, { table, id, label, values, about = [], check = () => {} }) {
  const c = await db.pool.connect(), row = async () => (await c.query(`SELECT to_jsonb(x) AS row FROM mine.${table} x WHERE id = $1 FOR UPDATE`, [id])).rows[0]?.row, keys = Object.keys(values);
  try {
    await c.query('BEGIN');
    const before = await row(); if (!before) throw bad('That is no longer there.', 404);
    check(before);
    // The last change to this row, if it was this same sitting and nothing else has happened to the row since.
    const { rows: [h] } = await c.query(`SELECT id, label, changes, at > now() - ${SITTING} AS now FROM (SELECT * FROM mine.history WHERE undone_at IS NULL ORDER BY id DESC LIMIT 100) h WHERE changes @> $1::jsonb ORDER BY id DESC LIMIT 1 FOR UPDATE OF h`, [JSON.stringify([{ table, id }])]);
    if (h?.now && h.label === label && h.changes.length === 1) {
      await c.query(`UPDATE mine.${table} x SET ${keys.map((k) => `${k} = n.${k}`).join(', ')}, updated_at = now() FROM jsonb_populate_record(NULL::mine.${table}, $2::jsonb) n WHERE x.id = $1`, [id, JSON.stringify(values)]);
      const after = await row(), [ch] = h.changes;
      for (const k of keys) if (ch.before) { if (!(k in ch.before)) ch.before[k] = before[k] ?? null; ch.after[k] = after[k] ?? null; }
      await c.query('UPDATE mine.history SET changes = $2, people = ARRAY(SELECT DISTINCT unnest(people || $3::bigint[])) WHERE id = $1', [h.id, JSON.stringify(h.changes), about]);
      await c.query('COMMIT'); return { id: h.id, made: !ch.before };
    }
    await c.query('ROLLBACK');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  return edits.edit(label, async (w) => { const [now] = await w.q(`SELECT to_jsonb(x) AS row FROM mine.${table} x WHERE id = $1 FOR UPDATE`, [id]); check(now?.row); w.about(...about); await w.update(table, id, values); });
}

/** The words someone typed, as a search: whole words, "exact phrases" and -exclusions, plus the start of a word. */
export const QUERY = "(websearch_to_tsquery('english', $1) || websearch_to_tsquery('simple', $1) || to_tsquery('simple', $2))";
export const queryFor = (q) => { const text = String(q || '').trim().slice(0, 300), found = text.match(/[\p{L}\p{N}]+/gu) || []; return found.length ? [text, /["-]/.test(text) ? '' : found.map((w) => w + ':*').join(' & ')] : null; };
/** Matches are marked with **, so any already there come out first. */
export const SNIPPET = (body) => `ts_headline('english', replace(left(${body}, 50000), '**', ''), q, 'MaxFragments=2, MaxWords=24, MinWords=8, StartSel=**, StopSel=**')`;

/** Entries with these words in them: [{day, snippet, people}]. people is their names as text. */
export async function search(db, text, limit = 20) {
  const q = queryFor(text); if (!q) return [];
  return (await db.reader.query(`SELECT day, ${SNIPPET('body')} AS snippet, people FROM life.journal, (SELECT ${QUERY} AS q) q WHERE to_tsvector('english', body) || to_tsvector('simple', concat_ws(' ', body, people)) @@ q ORDER BY day DESC LIMIT $3`, [...q, limit])).rows;
}

/** Entries that tag this person, newest first: [{day, body}]. */
export const forPerson = (db, id, limit = 50) => db.q("SELECT j.day, j.body FROM mine.journal j WHERE j.deleted_at IS NULL AND j.body ~ '\\S' AND EXISTS (SELECT 1 FROM mine.journal_people p WHERE p.entry_id = j.id AND p.person_id = $1) ORDER BY j.day DESC LIMIT $2", [id, limit]);

/** Only names still in the words count, so taking a name out takes the tag off. */
const stillThere = (body, as) => { for (let i = body.indexOf('@' + as); i >= 0; i = body.indexOf('@' + as, i + 1)) if (!/[\p{L}\p{N}]/u.test([...body.slice(i + as.length + 1, i + as.length + 3)][0] || '')) return true; return false; };
/** Shared calendars are full of when other people are free. */
const AVAILABILITY = "'^(free|busy|ooo|out of office|(un|not )?available)\\s*([-:(\\u2013\\u2014]|$)|[-:\\u2013\\u2014]\\s*(free|busy|ooo|out of office|(un|not )?available)\\s*$'";
/** Every day asked about, with when it starts and ends where the owner was. */
const SPAN = "SELECT d.day, d.day::timestamp AT TIME ZONE life.tz_at(d.day::timestamptz) AS lo, (d.day + 1)::timestamp AT TIME ZONE life.tz_at((d.day + 1)::timestamptz) AS hi FROM unnest($1::date[]) AS d(day)";
/** Messages, calls and email with each person on those days. Straight from the links, because life.person_items has to work out everything before it can pick a day. */
const TALK = "SELECT DISTINCT s.day, i.person_id, l.raw_id, l.kind FROM span s JOIN life.links l ON l.at >= s.lo AND l.at < s.hi AND l.kind IN ('message','call','email') JOIN mine.identities i ON i.key = l.key AND i.deleted_at IS NULL AND i.person_id IS NOT NULL";
/** Events and meetings on those days, once each, with an event's notes and its calendar entry counted as one. */
const EVENTS = `SELECT DISTINCT ON (s.day, lower(i.title), CASE WHEN all_day THEN s.day::text ELSE to_char(i.at, 'YYYYMMDDHH24') END) s.day, i.raw_id AS ref, i.kind, i.source, i.at, i.end_at, coalesce(i.title, 'No title') AS title, all_day
  FROM span s JOIN life.items i ON i.kind IN ('event','meeting') AND i.at < s.hi AND i.at > s.lo - interval '32 days' AND (i.at >= s.lo OR (i.kind = 'event' AND i.end_at > s.lo)), LATERAL (SELECT coalesce((i.meta->>'all_day')::boolean, false) AS all_day) a
  WHERE coalesce(i.title, '') !~* ${AVAILABILITY} AND coalesce(i.meta->>'rsvp', '') <> 'declined' ORDER BY s.day, lower(i.title), CASE WHEN all_day THEN s.day::text ELSE to_char(i.at, 'YYYYMMDDHH24') END, i.kind DESC, i.at`;
/** Places with a name. Photos only know their coordinates unless something named them. */
const PLACES = `SELECT day, place, min(at) AS at FROM (
    SELECT s.day, i.at, CASE i.kind WHEN 'photo' THEN i.body WHEN 'place' THEN CASE WHEN i.meta->>'state' IN ('not_home', 'unknown', 'unavailable') THEN NULL ELSE replace(initcap(i.meta->>'state'), '_', ' ') END ELSE i.meta->>'place' END AS place FROM span s JOIN life.items i ON i.kind IN ('photo','place','search','activity') AND i.at >= s.lo AND i.at < s.hi
    UNION ALL SELECT e.day, e.at, split_part(split_part(r.payload->>'location', E'\\n', 1), ',', 1) FROM events e JOIN core.raw r ON r.id = e.ref AND e.kind = 'event'
    UNION ALL SELECT s.day, s.hi, m.place FROM span s JOIN mine.moments m ON m.day = s.day AND m.deleted_at IS NULL) x WHERE place ~ '\\S' AND place !~* '^https?:' GROUP BY 1, 2`;

function make({ db, edits, moments, need, ask }) {
  const today = async () => (await db.q('SELECT life.local_day(now())::text AS day'))[0].day;
  const row = async (day) => (await db.q('SELECT id, body, people, updated_at FROM mine.journal WHERE day = $1 AND deleted_at IS NULL', [day]))[0];

  async function get(day) {
    const now = await today(), at = day ? realDay(day) : now, e = await row(at);
    const people = e ? await db.q('SELECT p.person_id AS id, p.written AS "as", o.name FROM mine.journal_people p LEFT JOIN life.people o ON o.id = p.person_id WHERE p.entry_id = $1 ORDER BY p.n', [e.id]) : [];
    return { today: now, day: at, body: e?.body || '', rev: revOf(e?.body), people, updated_at: e?.updated_at || null };
  }

  /** pen is one open editor. Its own saves never clash with each other, even when an answer got lost on the way. */
  async function save(b) {
    const day = realDay(b.day), body = words(b.body), pen = String(b.pen || '').slice(0, 40) || null;
    const [{ ok }] = await db.q('SELECT $1::date <= life.local_day(now()) + 1 AS ok', [day]); if (!ok) throw bad('That day has not happened yet.');
    const asked = (b.people || []).slice(0, 100).map((p) => ({ id: need(p.id, 'people'), as: String(p.as || '').slice(0, 200) })).filter((p, i, all) => p.as && stillThere(body, p.as) && all.findIndex((x) => x.id === p.id) === i);
    const real = asked.length ? new Set((await db.q('SELECT id FROM mine.people WHERE id = ANY($1) AND deleted_at IS NULL', [asked.map((p) => p.id)])).map((p) => p.id)) : new Set(), people = asked.filter((p) => real.has(p.id));
    const clash = {}, check = (e) => { const had = e && !e.deleted_at ? e.body : ''; if (had !== body && revOf(had) !== b.rev && !(pen && e?.pen === pen)) throw clash; };
    const values = { body, people, pen, deleted_at: null }, label = 'Wrote in the journal', about = people.map((p) => p.id);
    try {
      const [e] = await db.q('SELECT id, body, people, deleted_at FROM mine.journal WHERE day = $1', [day]);
      if (e ? !e.deleted_at && e.body === body && JSON.stringify(e.people.map((p) => [p.id, p.as])) === JSON.stringify(people.map((p) => [p.id, p.as])) : !body) return { id: null, rev: revOf(body) };
      const { id } = e ? await sitting({ db, edits }, { table: 'journal', id: e.id, label, values, about, check }) : await edits.edit(label, async (w) => {
        await w.q("SELECT pg_advisory_xact_lock(727010, $1::date - '2000-01-01'::date)", [day]);
        if ((await w.q('SELECT 1 FROM mine.journal WHERE day = $1', [day])).length) throw clash;
        w.about(...about); await w.insert('journal', { day, body, people, pen });
      });
      return { id, rev: revOf(body) };
    } catch (e) { if (e !== clash) throw e; const now = await get(day); return { clash: true, body: now.body, rev: now.rev, people: now.people }; }
  }

  async function facts(day) {
    const days = [realDay(day)], with_ = `WITH span AS (${SPAN})`;
    const [people, events, [d], spent, songs, code, [photos], places, own, [money]] = await Promise.all([
      db.q(`${with_} SELECT p.id, p.name, count(*) FILTER (WHERE x.kind = 'message')::int AS messages, count(*) FILTER (WHERE x.kind = 'call')::int AS calls, count(*) FILTER (WHERE x.kind = 'email')::int AS emails
        FROM (${TALK}) x JOIN life.people p ON p.id = x.person_id GROUP BY 1, 2 ORDER BY count(*) FILTER (WHERE x.kind = 'call') * 10 + count(*) DESC, 2 LIMIT 40`, [days]),
      db.q(`${with_} ${EVENTS}`, [days]),
      db.q('SELECT sleep_hours, sleep_start, sleep_end, steps, coding_minutes, screen_minutes, workout_minutes FROM life.days WHERE day = $1', [day]),
      db.q('SELECT min(who) AS who, round(-sum(amount), 2) AS amount, currency FROM life.spending WHERE day = $1 AND counts AND amount < 0 GROUP BY shop, currency ORDER BY 2 DESC', [day]),
      db.q(`${with_} SELECT coalesce(p.artist, p.track) AS who, count(*)::int AS n FROM span s JOIN life.plays p ON p.at >= s.lo AND p.at < s.hi GROUP BY 1 ORDER BY 2 DESC, 1`, [days]),
      db.q('SELECT project, sum(seconds) / 60 AS minutes FROM life.coding WHERE day = $1 GROUP BY 1 ORDER BY 2 DESC', [day]),
      db.q(`${with_} SELECT count(*)::int AS n FROM span s JOIN life.items i ON i.kind = 'photo' AND i.at >= s.lo AND i.at < s.hi`, [days]),
      db.q(`${with_}, events AS (${EVENTS}) SELECT place FROM (${PLACES}) p ORDER BY at, place LIMIT 12`, [days]),
      db.q(`SELECT m.id AS moment, m.title, m.day, m.place, m.body, coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('id', p.id, 'name', p.name)) FROM mine.guests g JOIN life.people p ON p.id = g.person_id WHERE g.moment_id = m.id AND g.deleted_at IS NULL), '[]') AS people FROM mine.moments m WHERE m.day = $1 AND m.deleted_at IS NULL ORDER BY m.id`, [day]),
      db.q("SELECT value FROM core.settings WHERE key = 'currency'"),
    ]);
    const there = await moments.present(events.map((e) => e.ref)), currency = money?.value || 'NZD', paid = spent.filter((s) => s.currency === currency), minutes = d?.coding_minutes || code.reduce((n, c) => n + c.minutes, 0);
    const all = [...events.map(({ day: _, ...e }) => ({ ...e, people: (there.get(e.ref) || []).map(({ id, name }) => ({ id, name })) })), ...own.map((m) => ({ ...m, kind: 'moment', all_day: true }))];
    return {
      day, people, events: all.sort((a, b) => b.all_day - a.all_day || (a.at ? +a.at : Infinity) - (b.at ? +b.at : Infinity)),
      sleep: d?.sleep_hours ? { hours: d.sleep_hours, start: d.sleep_start, end: d.sleep_end } : null, steps: d?.steps ? Math.round(d.steps) : null, screen: d?.screen_minutes || null, exercise: d?.workout_minutes || null,
      spent: paid.length ? { total: Math.round(paid.reduce((n, s) => n + s.amount, 0) * 100) / 100, currency, at: paid.slice(0, 6).map(({ who, amount }) => ({ who, amount })) } : null,
      songs: songs.length ? { count: songs.reduce((n, s) => n + s.n, 0), artists: songs.slice(0, 4).map((s) => s.who) } : null,
      coding: minutes >= 1 ? { minutes, projects: code.slice(0, 4).map((c) => c.project) } : null, photos: photos.n, places: places.map((p) => p.place),
    };
  }

  /** The same day in the ten years before it. Years with nothing in them are left out. */
  async function past(day) {
    realDay(day); const days = (await db.q("SELECT ($1::date - make_interval(years => n))::date AS day FROM generate_series(1, 10) n", [day])).map((x) => x.day);
    const rows = await db.q(`WITH span AS (${SPAN}), events AS (${EVENTS}), places AS (${PLACES}),
        who AS (SELECT x.day, p.name, count(*) AS n FROM (${TALK}) x JOIN life.people p ON p.id = x.person_id GROUP BY 1, 2)
      SELECT s.day, coalesce(left(j.body, 600), '') AS body, (SELECT coalesce(jsonb_agg(name ORDER BY n DESC, name), '[]') FROM (SELECT * FROM who WHERE who.day = s.day ORDER BY n DESC, name LIMIT 4) w) AS people,
        (SELECT coalesce(jsonb_agg(title ORDER BY o, title), '[]') FROM (SELECT 0 AS o, title FROM mine.moments m WHERE m.day = s.day AND m.deleted_at IS NULL UNION ALL (SELECT 1, title FROM events e WHERE e.day = s.day ORDER BY e.all_day, e.at LIMIT 4)) t) AS events,
        (SELECT count(*)::int FROM life.items i WHERE i.kind = 'photo' AND i.at >= s.lo AND i.at < s.hi) AS photos, (SELECT coalesce(jsonb_agg(place ORDER BY at, place), '[]') FROM (SELECT * FROM places p WHERE p.day = s.day ORDER BY at, place LIMIT 3) p) AS places
      FROM span s LEFT JOIN mine.journal j ON j.day = s.day AND j.deleted_at IS NULL ORDER BY s.day DESC`, [days]);
    return rows.filter((r) => r.body.trim() || r.people.length || r.events.length || r.photos || r.places.length).map((r) => ({ ...r, years: day.slice(0, 4) - r.day.slice(0, 4) }));
  }

  async function month(m) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m || '')) throw bad('That month could not be read.');
    return { month: m, days: (await db.q("SELECT day FROM mine.journal WHERE deleted_at IS NULL AND body ~ '\\S' AND day >= ($1 || '-01')::date AND day < ($1 || '-01')::date + interval '1 month' ORDER BY day", [m])).map((x) => x.day) };
  }

  /** Whoever a name could be, with the people from that day first. */
  const who = (q, day) => db.q(`WITH span AS (${SPAN}), that AS (SELECT person_id, count(*) AS n FROM (${TALK}) x GROUP BY 1)
    SELECT p.id, p.name, p.company FROM life.people p LEFT JOIN that ON that.person_id = p.id WHERE p.name IS NOT NULL AND (starts_with(lower(p.name), lower($2)) OR strpos(lower(p.name), ' ' || lower($2)) > 0)
    ORDER BY that.n DESC NULLS LAST, p.last_at DESC NULLS LAST, p.name LIMIT 6`, [[realDay(day)], String(q || '').trim().slice(0, 100)]);

  return { api: {
    'GET /api/journal': (_, url) => get(ask(url)('day')),
    'POST /api/journal': save,
    'GET /api/journal/facts': (_, url) => facts(ask(url)('day')),
    'GET /api/journal/past': (_, url) => past(ask(url)('day')),
    'GET /api/journal/month': (_, url) => month(ask(url)('month')),
    'GET /api/journal/find': (_, url) => search(db, ask(url)('q')),
    'GET /api/journal/people': (_, url) => { const p = ask(url); return who(p('q'), p('day')); },
  } };
}

export default {
  name: 'journal', pages: ['/journal'], css: true, tables: ['journal'], make,
  migrations: [`
-- One row for each day. people is who is tagged, and the name as it was written: [{"id": 1, "as": "Ann"}]. pen is the editor that saved last.
CREATE TABLE mine.journal (
  id bigserial PRIMARY KEY, day date NOT NULL UNIQUE, body text NOT NULL DEFAULT '', people jsonb NOT NULL DEFAULT '[]', pen text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
-- For finding what happened on one day without reading everything.
CREATE INDEX ON life.items (at) WHERE kind IN ('event','meeting');
CREATE INDEX ON life.links (at);
-- Who each entry is with, following anyone who has been merged since.
CREATE VIEW mine.journal_people AS
  WITH RECURSIVE who AS (
    SELECT j.id AS entry_id, t.n, t.p->>'as' AS written, p.id, p.merged_into FROM mine.journal j, jsonb_array_elements(j.people) WITH ORDINALITY AS t(p, n), mine.people p WHERE p.id = (t.p->>'id')::bigint
    UNION ALL SELECT w.entry_id, w.n, w.written, p.id, p.merged_into FROM who w JOIN mine.people p ON p.id = w.merged_into)
  SELECT entry_id, n, written, id AS person_id FROM who WHERE merged_into IS NULL;
CREATE VIEW life.journal AS
  SELECT j.day, j.body, (SELECT string_agg(DISTINCT o.name, ', ') FROM mine.journal_people p JOIN life.people o ON o.id = p.person_id WHERE p.entry_id = j.id) AS people
  FROM mine.journal j WHERE j.deleted_at IS NULL AND j.body ~ '\\S';
`],
};
