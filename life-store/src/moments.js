const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;
const realDay = (v) => { const d = new Date(`${v}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== v) throw bad('Choose the day it happened.'); return v; };

/**
 * What has happened with people. Meetings and calendar events are collected. mine.moments holds what the owner adds.
 * mine.guests says who else was at either one: an event is known by its series (life.series), so it covers every repeat, and every calendar it is on.
 */
export function makeMoments(db, edits, people) {
  /** Everyone at each of these events and meetings. guest is set when the owner added them, so they can be taken off again. */
  async function present(refs) {
    const out = new Map(refs.map((r) => [r, []]));
    if (refs.length) for (const { raw_id, ...p } of await db.q(`SELECT i.raw_id, p.id, p.name, g.id AS guest FROM (SELECT DISTINCT raw_id, person_id FROM life.person_items WHERE raw_id = ANY($1) AND kind IN ('event','meeting')) i JOIN life.people p ON p.id = i.person_id
      LEFT JOIN core.raw r ON r.id = i.raw_id AND r.kind = 'event' LEFT JOIN LATERAL (SELECT id FROM mine.guests g WHERE g.person_id = p.id AND g.series = life.series(r.source, r.ext_id) AND g.deleted_at IS NULL LIMIT 1) g ON true ORDER BY p.name`, [refs])) out.get(raw_id).push(p);
    return out;
  }
  const own = (where, values) => db.q(`SELECT m.id, m.title, m.day, m.place, m.body, coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('id', p.id, 'name', p.name)) FROM mine.guests g JOIN life.people p ON p.id = g.person_id WHERE g.moment_id = m.id AND g.deleted_at IS NULL), '[]') AS people
    FROM mine.moments m WHERE m.deleted_at IS NULL AND ${where} ORDER BY m.day DESC, m.id DESC`, values);

  async function story(id) {
    const [{ entries, coming }, months, [latest], moments, often] = await Promise.all([
      people.timeline(id, { kind: 'meeting', limit: 300 }),
      db.q(`SELECT month, coalesce(sum(n) FILTER (WHERE kind = 'email'), 0)::int AS emails, coalesce(sum(n) FILTER (WHERE kind = 'call'), 0)::int AS calls, coalesce(sum(n) FILTER (WHERE kind = 'message'), 0)::int AS messages
        FROM (SELECT to_char(life.local_day(at), 'YYYY-MM') AS month, kind, count(*) AS n FROM life.person_items WHERE person_id = $1 AND kind IN ('message','email','call') AND at <= now() GROUP BY 1, 2) x GROUP BY 1 ORDER BY 1 DESC`, [id]),
      db.q(`SELECT i.raw_id AS ref, i.kind, i.source, i.at, i.title, left(i.body, 240) AS snippet, i.url, coalesce((i.meta->>'sent')::boolean, (i.meta->>'mine')::boolean, false) AS mine
        FROM (SELECT raw_id, kind FROM life.person_items WHERE person_id = $1 AND kind IN ('message','email') AND at <= now() ORDER BY at DESC LIMIT 1) x JOIN life.items i ON i.raw_id = x.raw_id AND i.kind = x.kind`, [id]),
      own('EXISTS (SELECT 1 FROM mine.guests g WHERE g.moment_id = m.id AND g.person_id = $1 AND g.deleted_at IS NULL)', [id]),
      db.q(`SELECT p.id, p.name, count(DISTINCT o.at)::int AS n FROM life.person_items me JOIN life.person_items o ON o.raw_id = me.raw_id AND o.person_id <> me.person_id JOIN life.people p ON p.id = o.person_id
        WHERE me.person_id = $1 AND me.kind IN ('event','meeting') AND me.at BETWEEN now() - interval '365 days' AND now() GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 5`, [id]),
    ]);
    // Notes from a meeting and the event it came from are the same thing. The one with notes is kept.
    const day = (d) => Math.round(+d / 864e5), noted = entries.filter((e) => e.kind === 'meeting');
    const kept = entries.filter((e) => e.kind !== 'event' || e.repeats || !noted.some((m) => m.title === e.title && Math.abs(day(m.at) - day(e.at)) <= 1));
    const at = await present([...kept, ...coming].map((e) => e.ref)), others = (e) => ({ ...e, people: (at.get(e.ref) || []).filter((p) => p.id !== Number(id)) });
    const last = [kept[0]?.at, moments[0] && new Date(`${moments[0].day}T12:00:00Z`)].filter((d) => d && d <= new Date()).sort((a, b) => b - a)[0];
    return { entries: kept.map(others), coming: coming.map(others), months, latest: latest || null, moments: moments.map((m) => ({ ...m, people: m.people.filter((p) => p.id !== Number(id)) })), often, met_at: last || null };
  }

  /**
   * What happened with anyone, newest first, or what is coming, soonest first. The same thing in several calendars is one entry,
   * and so are its repeats within a month. Calendar entries with nobody in them only show when all is set.
   */
  async function list({ when = 'past', person, q, all, offset = 0, limit = 60 } = {}) {
    const from = Math.max(0, Number(offset) || 0), n = Math.min(Math.max(1, Number(limit) || 60), 200), coming = when === 'coming', order = coming ? 'ASC' : 'DESC';
    const rows = await db.q(`WITH e AS (
        SELECT i.raw_id, NULL::bigint AS moment, i.kind, i.source, i.at, i.end_at, i.title, i.url, coalesce((i.meta->>'all_day')::boolean, false) AS all_day, split_part(i.body, E'\n', 1) AS place FROM life.items i
          WHERE i.kind IN ('event','meeting') AND i.at IS NOT NULL AND coalesce(i.title, '') !~* '^(free|busy|ooo|out of office|(un|not )?available)\\s*([-:(\\u2013\\u2014]|$)|[-:\\u2013\\u2014]\\s*(free|busy|ooo|out of office|(un|not )?available)\\s*$' AND ($3 OR i.raw_id IN (SELECT x.raw_id FROM life.person_items x JOIN life.people p ON p.id = x.person_id WHERE x.kind IN ('event','meeting') AND ($1::bigint IS NULL OR p.id = $1)))
        UNION ALL SELECT NULL, m.id, 'moment', 'mine', (m.day + time '12:00') AT TIME ZONE life.tz_at(m.day::timestamptz), NULL, m.title, NULL, true, m.place FROM mine.moments m
          WHERE m.deleted_at IS NULL AND ($1::bigint IS NULL OR EXISTS (SELECT 1 FROM mine.guests g WHERE g.moment_id = m.id AND g.person_id = $1 AND g.deleted_at IS NULL))),
      one AS (SELECT DISTINCT ON (lower(title), at) *, to_char(life.local_day(at), 'YYYY-MM') AS month FROM e WHERE ${coming ? "at > now() AND at < now() + interval '180 days'" : 'at <= now()'} AND ($2::text IS NULL OR strpos(lower(coalesce(title, '')), lower($2)) > 0) ORDER BY lower(title), at, kind DESC, raw_id)
      SELECT (array_agg(raw_id ORDER BY at ${order}))[1] AS ref, (array_agg(moment ORDER BY at ${order}))[1] AS moment, (array_agg(kind ORDER BY at ${order}))[1] AS kind, (array_agg(source ORDER BY at ${order}))[1] AS source, ${coming ? 'min' : 'max'}(at) AS at, (array_agg(title ORDER BY at ${order}))[1] AS title,
        (array_agg(url ORDER BY at ${order}))[1] AS url, (array_agg(all_day ORDER BY at ${order}))[1] AS all_day, (array_agg(place ORDER BY at ${order}))[1] AS place, count(*)::int AS count, month
      FROM one GROUP BY month, lower(title), coalesce(moment, 0) ORDER BY 5 ${order}, 6 LIMIT $4 OFFSET $5`, [person ?? null, text(q, 200), !!all, n + 1, from]);
    const page = rows.slice(0, n), there = await present(page.map((r) => r.ref).filter(Boolean)), mine = new Map((await own('m.id = ANY($1)', [page.map((r) => r.moment).filter(Boolean)])).map((m) => [m.id, m]));
    return { entries: page.map((r) => ({ ...r, ...(r.moment && { day: mine.get(r.moment)?.day, body: mine.get(r.moment)?.body }), people: r.moment ? mine.get(r.moment)?.people || [] : there.get(r.ref) || [] })), next: rows.length > n ? from + n : null };
  }

  async function event(ref) {
    const [e] = await db.q("SELECT i.raw_id AS ref, i.kind, i.source, i.at, i.end_at, i.title, i.body, i.url, coalesce((i.meta->>'all_day')::boolean, false) AS all_day, i.meta->>'calendar' AS calendar FROM life.items i WHERE i.raw_id = $1 AND i.kind IN ('event','meeting')", [ref]);
    if (!e) throw bad('That event is no longer there.', 404);
    return { ...e, people: (await present([e.ref])).get(e.ref) };
  }

  const known = async (ids) => { const have = await db.q('SELECT id, name FROM life.people WHERE id = ANY($1)', [ids]); for (const id of ids) if (!have.some((p) => p.id === id)) throw bad('Nobody with that id.', 404); return have; };

  async function join({ ref, person }) {
    const e = await event(ref), [p] = await known([person]);
    if (e.kind !== 'event') throw bad('Only calendar events can have people added.');
    if (e.people.some((x) => x.id === person)) throw bad(`${p.name} is already there.`, 409);
    const [{ series }] = await db.q('SELECT life.series(source, ext_id) AS series FROM core.raw WHERE id = $1', [ref]);
    return edits.edit(`Added ${p.name} to ${e.title || 'an event'}`, async (w) => { w.about(person); await w.insert('guests', { series, person_id: person }); });
  }
  const leave = (guest) => edits.edit('Took someone off an event', async (w) => {
    const [g] = await w.q('SELECT person_id FROM mine.guests WHERE id = $1 AND deleted_at IS NULL', [guest]); if (!g) throw bad('That is no longer there.', 404);
    w.about(g.person_id); await w.remove('guests', guest);
  });

  async function save(b) {
    const values = {};
    for (const [k, clean] of [['title', (v) => text(v, 300)], ['day', realDay], ['place', (v) => text(v, 300)], ['body', (v) => text(v, 50_000)]]) if (b[k] !== undefined) values[k] = clean(b[k]);
    if (!b.id || 'title' in values) if (!values.title) throw bad('Give it a title.');
    if (!b.id) realDay(values.day);
    const want = b.people && [...new Set(b.people)];
    if (want ? !want.length : !b.id) throw bad('Add somebody who was there.');
    if (want) await known(want);
    const { id, result } = await edits.edit(b.id ? `Changed ${values.title || 'a moment'}` : `Added ${values.title}`, async (w) => {
      const key = b.id || await w.insert('moments', values);
      if (b.id) { const [m] = await w.q('SELECT 1 FROM mine.moments WHERE id = $1 AND deleted_at IS NULL', [key]); if (!m) throw bad('That is no longer there.', 404); if (Object.keys(values).length) await w.update('moments', key, values); }
      const have = await w.q('SELECT id, person_id FROM mine.guests WHERE moment_id = $1 AND deleted_at IS NULL', [key]);
      w.about(...have.map((g) => g.person_id), ...(want || []));
      if (want) { for (const g of have) if (!want.includes(g.person_id)) await w.remove('guests', g.id); for (const p of want) if (!have.some((g) => g.person_id === p)) await w.insert('guests', { moment_id: key, person_id: p }); }
      return key;
    });
    return { id, key: result };
  }
  const remove = (key) => edits.edit('Removed a moment', async (w) => {
    if (!(await w.q('SELECT 1 FROM mine.moments WHERE id = $1 AND deleted_at IS NULL', [key])).length) throw bad('That is no longer there.', 404);
    w.about(...(await w.q('SELECT person_id FROM mine.guests WHERE moment_id = $1 AND deleted_at IS NULL', [key])).map((g) => g.person_id));
    await w.remove('moments', key);
  });

  return { story, list, event, present, join, leave, save, remove };
}
