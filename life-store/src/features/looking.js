/**
 * Three ways of looking at what is already here: posts the owner saved, who they are about to meet, and a month of one part of life written up.
 */

function make({ db, home, people, need, ask, bad }) {
  /** Saved posts, by the words in them or who made them. With nothing to look for, a few from the past come up instead. */
  async function saved(q) {
    const row = "raw_id AS ref, at, regexp_replace(title, '^Saved a (post|reel)? ?(by )?', '') AS who, left(body, 500) AS text, url", from = "life.items WHERE source = 'instagram' AND kind = 'activity' AND title LIKE 'Saved a%'";
    const words = String(q || '').trim().slice(0, 200); const [{ n }] = await db.q(`SELECT count(*)::int AS n FROM ${from}`);
    if (!words) return { n, posts: await db.q(`SELECT ${row} FROM ${from} AND body IS NOT NULL ORDER BY md5(raw_id::text || life.local_day(now())::text) LIMIT 12`), today: true };
    const prefix = (words.match(/[\p{L}\p{N}]+/gu) || []).map((w) => w + ':*').join(' & '); if (!prefix) return { n, posts: [] };
    return { n, posts: await db.q(`SELECT ${row} FROM ${from} AND (tsv @@ (websearch_to_tsquery('english', $1) || to_tsquery('simple', $2)) OR title ILIKE '%' || $3 || '%') ORDER BY ts_rank_cd(tsv, websearch_to_tsquery('english', $1), 1) DESC, at DESC LIMIT 60`, [words, prefix, words.replace(/[\\%_]/g, '\\$&')]) };
  }

  /** Before meeting somebody: when they last met and what it was about, what was last said, and what is still open. */
  async function brief(ref) {
    const [e] = await db.q("SELECT raw_id AS ref, title, at FROM life.items WHERE raw_id = $1 AND kind IN ('event','meeting')", [need(ref, 'ref')]); if (!e) throw bad('That event is no longer there.', 404);
    const day = (await db.q('SELECT life.local_day($1)::text AS d', [e.at]))[0].d, who = (await home.on(day, day)).find((x) => x.ref === e.ref)?.people || [], out = [];
    for (const p of who.slice(0, 6)) {
      const [[about], last, met, open, notes] = await Promise.all([
        db.q('SELECT summary FROM life.about WHERE person_id = $1', [p.id]),
        db.q("SELECT i.raw_id AS ref, i.kind, i.source, i.at, i.title, left(i.body, 240) AS text, coalesce((i.meta->>'mine')::boolean, (i.meta->>'sent')::boolean, false) AS mine FROM life.person_items x JOIN life.items i ON i.raw_id = x.raw_id WHERE x.person_id = $1 AND x.kind IN ('message','email') AND i.at < $2 ORDER BY i.at DESC LIMIT 3", [p.id, e.at]),
        db.q("SELECT i.raw_id AS ref, i.kind, i.at, i.title, left(i.body, 900) AS text FROM life.person_items x JOIN life.items i ON i.raw_id = x.raw_id WHERE x.person_id = $1 AND x.kind IN ('event','meeting') AND i.at < $2 AND i.raw_id <> $3 ORDER BY (i.kind = 'meeting') DESC, i.at DESC LIMIT 1", [p.id, e.at, e.ref]),
        db.q("SELECT kind, title, due::text AS due FROM mine.insights WHERE person_id = $1 AND status = 'new' AND deleted_at IS NULL AND kind IN ('promise','waiting','text') ORDER BY created_at DESC LIMIT 5", [p.id]),
        db.q('SELECT label, value FROM life.person_notes WHERE person_id = $1 ORDER BY created_at DESC LIMIT 5', [p.id])]);
      out.push({ ...p, about: about?.summary || null, last, met: met[0] || null, open, notes });
    }
    return { ...e, people: out };
  }

  /** A month written up for one part of life, as text to edit. It counts what is there, and claims nothing else. */
  async function report(area, month) {
    const areas = await people.areaNames(), a = areas.find((x) => x.id === area); if (!a) throw bad('There is no such part of life.'); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw bad('That month could not be read.');
    const first = `${month}-01`, [{ last, name }] = await db.q("SELECT (($1::date + interval '1 month') - interval '1 day')::date::text AS last, to_char($1::date, 'FMMonth YYYY') AS name", [first]), span = 'at >= $1::date - 1 AND at < $2::date + 2 AND life.local_day(at) BETWEEN $1 AND $2';
    const [events, notes, code, commits, mail, chats, goals, met] = await Promise.all([
      home.on(first, last).then((l) => l.filter((e) => e.area === area)), db.q(`SELECT DISTINCT ON (lower(title), life.local_day(at)) raw_id AS ref, title, at, life.local_day(at)::text AS day, body FROM life.items WHERE kind = 'meeting' AND area = $3 AND ${span} ORDER BY lower(title), life.local_day(at), length(body) DESC NULLS LAST`, [first, last, area]),
      db.q('SELECT project, round((sum(seconds) / 3600)::numeric, 1)::float AS hours FROM life.coding WHERE day BETWEEN $1 AND $2 GROUP BY 1 HAVING sum(seconds) >= 1800 ORDER BY 2 DESC LIMIT 15', [first, last]), db.q(`SELECT meta->>'repo' AS repo, count(*)::int AS n FROM life.items WHERE kind = 'commit' AND ${span} GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, [first, last]),
      db.q(`SELECT count(*) FILTER (WHERE (meta->>'sent')::boolean)::int AS sent, count(*)::int AS n FROM life.items WHERE kind = 'email' AND area = $3 AND ${span}`, [first, last, area]), db.q(`SELECT count(*)::int AS n FROM life.items WHERE kind = 'message' AND area = $3 AND coalesce((meta->>'mine')::boolean, false) AND ${span}`, [first, last, area]),
      db.q('SELECT title, now::float AS now, target::float AS target, done_at FROM life.goals WHERE area = $1 AND (done_at IS NULL OR life.local_day(done_at) BETWEEN $2 AND $3)', [area, first, last]),
      db.q(`SELECT p.name, count(DISTINCT x.raw_id)::int AS n FROM life.person_items x JOIN life.items i ON i.raw_id = x.raw_id AND i.area = $3 JOIN life.people p ON p.id = x.person_id WHERE x.kind IN ('event','meeting') AND i.at >= $1::date - 1 AND i.at < $2::date + 2 AND life.local_day(i.at) BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 12`, [first, last, area])]);
    /** The next steps somebody already wrote at the end of a meeting's notes. */
    const steps = notes.flatMap((n) => { const part = String(n.body || '').split(/\n#+\s*(?:next steps|action items|actions|to ?do)[^\n]*\n/i)[1]?.split(/\n#+\s/)[0] || ''; return part.split('\n').filter((l) => /^\s*[-*]\s+\S/.test(l)).slice(0, 6).map((l) => ({ step: l.replace(/^\s*[-*]\s+(\[.\]\s*)?/, '').trim().slice(0, 240), from: n.title })); });
    const list = (rows, f) => rows.map((r) => `- ${f(r)}`), part = (title, rows) => (rows.length ? [`## ${title}`, '', ...rows, ''] : []), day = (d) => `${+d.slice(8)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.slice(5, 7) - 1]}`, hours = code.reduce((n, c) => n + c.hours, 0);
    const seen = new Set(notes.map((n) => n.title.toLowerCase())), text = [`# ${a.name}, ${name}`, '', ...part('In short', list([`${notes.length + events.filter((e) => !e.all_day && !seen.has(String(e.title).toLowerCase())).length} meetings and events, ${notes.length} of them with notes`, ...(hours ? [`${hours.toFixed(1)} hours of coding (every project, not only this part of life)`] : []), ...(commits.length ? [`${commits.reduce((n, c) => n + c.n, 0)} commits in ${commits.length} repositories`] : []), `${mail[0].sent} emails and ${chats[0].n} messages sent`], (x) => x)),
      ...part('Goals', list(goals, (g) => `${g.title}${g.target ? `: ${g.now} of ${g.target}` : ''}${g.done_at ? ' (reached)' : ''}`)), ...part('Meetings with notes', list(notes.toSorted((x, y) => (x.day < y.day ? -1 : 1)), (n) => `${day(n.day)}: ${n.title}`)), ...part('Next steps from those notes', list(steps.slice(0, 30), (s) => `${s.step} (${s.from})`)), ...part('Other events', list(events.filter((e) => !seen.has(String(e.title).toLowerCase())).slice(0, 40), (e) => `${day(e.day)}: ${e.title}`)),
      ...part('Who with', list(met, (m) => `${m.name}, ${m.n} time${m.n === 1 ? '' : 's'}`)), ...part('Coding by project', list(code, (c) => `${c.project}: ${c.hours} hours`)), ...part('Commits by repository', list(commits, (c) => `${c.repo}: ${c.n}`))].join('\n').trim() + '\n';
    return { area, name: a.name, month, text, steps: steps.length, meetings: notes.length };
  }
  const from = (url) => ask(url);
  return { api: { 'GET /api/saved': (_, url) => saved(from(url)('q')), 'GET /api/brief': (_, url) => brief(from(url)('ref')), 'GET /api/report': (_, url) => report(from(url)('for'), from(url)('month')) } };
}
export default { name: 'looking', pages: ['/saved', '/report'], make };
