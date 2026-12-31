import { SHELVES } from './posts.js';

/**
 * Three ways of looking at what is already here: posts the owner saved, who they are about to meet, and a month of one part of life written up.
 */

function make({ db, home, people, need, ask, bad }) {
  /** Saved posts, by shelf or by the words in them or who made them. The best come first, and which of the equals lead changes each day. */
  async function saved(q, shelf, from) {
    const row = "i.raw_id AS ref, i.at, regexp_replace(i.title, '^Saved a (post|reel)? ?(by )?', '') AS who, left(i.body, 500) AS text, i.url, s.shelf, s.worth, s.about", all = "life.items i LEFT JOIN core.post_shelves s ON s.raw_id = i.raw_id WHERE i.source = 'instagram' AND i.kind = 'activity' AND i.title LIKE 'Saved a%'";
    const words = String(q || '').trim().slice(0, 200), on = shelf && (shelf === 'best' || SHELVES.some(([id]) => id === shelf)) ? shelf : null, skip = Math.max(0, Math.min(20_000, Number(from) || 0));
    const counts = await db.q(`SELECT s.shelf, count(*)::int AS n, count(*) FILTER (WHERE s.worth = 3)::int AS best FROM ${all} GROUP BY 1`), n = counts.reduce((a, c) => a + c.n, 0), of = new Map(counts.map((c) => [c.shelf, c])), sorted = n - (of.get(null)?.n || 0);
    const shelves = sorted ? [{ id: 'best', name: 'Best', n: counts.reduce((a, c) => a + (c.shelf === 'meme' ? 0 : c.best), 0) }, ...SHELVES.map(([id, name]) => ({ id, name, n: of.get(id)?.n || 0 }))].filter((x) => x.n) : [];
    const where = `($1::text IS NULL OR ($1 = 'best' AND s.worth = 3 AND s.shelf <> 'meme') OR s.shelf = $1)`, base = { n, sorted, shelves, shelf: on };
    if (!words) return { ...base, today: !on, posts: await db.q(`SELECT ${row} FROM ${all} AND ${where} AND ($1::text IS NOT NULL OR i.body IS NOT NULL) ORDER BY ${on ? 's.worth DESC,' : ''} md5(i.raw_id::text || life.local_day(now())::text) LIMIT ${on ? 48 : 12} OFFSET $2`, [on, skip]) };
    const prefix = (words.match(/[\p{L}\p{N}]+/gu) || []).map((w) => w + ':*').join(' & '); if (!prefix) return { ...base, posts: [] };
    return { ...base, posts: await db.q(`SELECT ${row} FROM ${all} AND ${where} AND (i.tsv @@ (websearch_to_tsquery('english', $2) || to_tsquery('simple', $3)) OR i.title ILIKE '%' || $4 || '%' OR s.about ILIKE '%' || $4 || '%') ORDER BY ts_rank_cd(i.tsv, websearch_to_tsquery('english', $2), 1) DESC, i.at DESC LIMIT 60`, [on, words, prefix, words.replace(/[\\%_]/g, '\\$&')]) };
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
  return { api: { 'GET /api/saved': (_, url) => { const p = from(url); return saved(p('q'), p('shelf'), p('from')); }, 'GET /api/brief': (_, url) => brief(from(url)('ref')), 'GET /api/report': (_, url) => report(from(url)('for'), from(url)('month')) } };
}
export default { name: 'looking', pages: ['/saved', '/report'], make };
