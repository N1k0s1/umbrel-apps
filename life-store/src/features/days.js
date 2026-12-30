/**
 * One thing about every day, such as sleep or steps, by week, month or year. The Home cards open here.
 * There are no tables of its own: life.days already has a row for each day.
 */
const add = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const round = (n) => Math.round(n * 100) / 100;
const mean = (a) => (a.length ? round(a.reduce((n, x) => n + x, 0) / a.length) : null);
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

/** counts: a day with nothing in it is a real nought. For the others it means nothing was recorded, so it is left out of averages. */
const WHAT = {
  sleep: { col: 'sleep_hours' }, steps: { col: 'steps' }, screen: { col: 'screen_minutes / 60' }, phone: { col: 'phone_minutes / 60' }, code: { col: 'coding_minutes / 60' },
  messages: { col: 'messages', counts: true }, sent: { col: 'emails_sent', counts: true }, commits: { col: 'commits', counts: true }, songs: { col: 'songs', counts: true },
};
const SPAN = { week: 7, month: 30, year: 365 };

/** App names as macOS reports them, where that is not what anyone calls them. */
export const APPS = { MobileSMS: 'Messages', Claudefordesktop: 'Claude', Dockerdesktop: 'Docker', CanvaDesktop: 'Canva', ScreenContinuity: 'iPhone Mirroring', 'T3 Code (Beta)': 'T3 Code', Browser: 'Arc', VSCode: 'VS Code' };

/** The day of the newest step count is only part of a day, unless it is today or the evening was reached. */
export async function cutShort(db, now, today) {
  const [s] = await db.q("SELECT life.local_day(at)::text AS day, extract(hour FROM at AT TIME ZONE life.tz_at(at))::int AS hour FROM (SELECT max(at) AS at FROM life.health_samples WHERE metric = 'step_count' AND at <= $1) x WHERE at IS NOT NULL", [now]);
  return s && s.hour < 20 && s.day !== today ? s.day : null;
}

function make({ db, ask, bad }) {
  /** What it was made of: the apps, people or artists behind the number. */
  async function most(what, from, to) {
    if (what === 'screen' || what === 'phone') {
      const sum = new Map(); for (const { top_apps } of await db.q(`SELECT ${what === 'phone' ? 'phone_apps' : 'top_apps'} AS top_apps FROM life.days WHERE day BETWEEN $1 AND $2 AND ${what === 'phone' ? 'phone_apps' : 'top_apps'} IS NOT NULL`, [from, to])) for (const [app, m] of Object.entries(top_apps)) sum.set(APPS[app] || app, (sum.get(APPS[app] || app) || 0) + m / 60);
      return [...sum].filter(([, v]) => v >= 0.02).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, value]) => ({ name, value: round(value) }));
    }
    if (what === 'messages') return db.q(`SELECT p.id, p.name, x.n AS value FROM (SELECT person_id, count(DISTINCT raw_id)::int AS n FROM life.person_items WHERE kind = 'message' AND at >= $1::date - 1 AND at < $2::date + 2 AND life.local_day(at) BETWEEN $1 AND $2 GROUP BY 1) x JOIN life.people p ON p.id = x.person_id ORDER BY 3 DESC, 2 LIMIT 8`, [from, to]);
    if (what === 'songs') return db.q('SELECT artist AS name, count(*)::int AS value FROM life.plays WHERE artist IS NOT NULL AND at >= $1::date - 1 AND at < $2::date + 2 AND life.local_day(at) BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8', [from, to]);
    return [];
  }

  async function get({ what = 'sleep', by = 'week', to, now = new Date() }) {
    if (!Object.hasOwn(WHAT, what)) throw bad('There is no such page.'); if (!Object.hasOwn(SPAN, by)) throw bad('Choose week, month or year.');
    const [{ today }] = await db.q('SELECT life.local_day($1)::text AS today', [now]), { col, counts } = WHAT[what];
    if (to && (!/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(Date.parse(to)) || add(to, 0) !== to)) throw bad('That day could not be read.');
    const end = to && to < today ? to : today, start = by === 'year' ? `${add(end.slice(0, 7) + '-15', -335).slice(0, 7)}-01` : add(end, 1 - SPAN[by]), size = Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1;
    const [rows, [{ first }], part, made] = await Promise.all([
      db.q(`SELECT day::text AS day, (${col})::float AS value, sleep_start AS start, sleep_end AS finish FROM life.days WHERE day BETWEEN $1 AND $2 ORDER BY day`, [add(start, -Math.max(size, 31)), end]),
      db.q(`SELECT min(day)::text AS first FROM life.days WHERE (${col}) > 0`), what === 'steps' ? cutShort(db, now, today) : null, most(what, start, end),
    ]);
    const by_ = new Map(rows.map((r) => [r.day, r])), at = (d) => { const v = by_.get(d)?.value ?? null; if (part && d >= part && d !== today) return null; return v === null ? (counts && first && d >= first ? 0 : null) : round(v); };
    const run = (from, n) => Array.from({ length: n }, (_, i) => add(from, i)).map((d) => [d, at(d)]);
    // Today is not over, so it is shown but never part of an average. Last night's sleep is.
    const whole = (list) => list.filter(([d, v]) => v !== null && (d !== today || what === 'sleep')).map((x) => x[1]), days = run(start, size), had = days.filter(([d, v]) => v && (d !== today || what === 'sleep')), before = whole(run(add(start, -size), size)), top = (list, f) => (list.length ? list.reduce((a, b) => (f(b[1], a[1]) ? b : a)) : null);
    const months = by === 'year' ? [...new Set(days.map(([d]) => d.slice(0, 7)))].map((m) => { const w = whole(days.filter(([d]) => d.startsWith(m))); return [m, mean(w), w.length]; }) : null;
    return {
      what, by, today, from: start, to: end, first, days: months ? [] : days, months, counts: !!counts, average: mean(whole(days)), total: round(days.reduce((n, [, v]) => n + (v || 0), 0)), recorded: whole(days).length,
      before: before.length >= Math.min(size, 28) / 2 ? mean(before) : null, usual: median(whole(run(add(end, -30), 30))), best: top(days.filter(([, v]) => v), (a, b) => a > b), least: counts ? null : top(had, (a, b) => a < b), // today can already be the most, but not yet the least
      nights: what === 'sleep' ? days.map(([d]) => by_.get(d)).filter((r) => r?.start && r.finish).map((r) => ({ day: r.day, start: r.start, end: r.finish })) : null, most: made,
    };
  }
  return { api: { 'GET /api/days': async (_, url) => { const p = ask(url); return get({ what: p('what') || undefined, by: p('by') || undefined, to: p('to') || undefined }); } }, get };
}

export default { name: 'days', pages: ['/days'], css: true, tables: [], migrations: [], make };
