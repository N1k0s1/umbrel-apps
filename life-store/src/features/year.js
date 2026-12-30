/**
 * A year in one page, and everywhere the owner has been on one map. Both are counted fresh from what is already here.
 */
const YEAR = /^(19|20)\d\d$/, round = (n, by = 0) => (n === null || n === undefined ? null : Math.round(n * 10 ** by) / 10 ** by);

function make({ db, api, bad, ask }) {
  async function year(y) {
    if (!YEAR.test(y || '')) throw bad('That year could not be read.'); const from = `${y}-01-01`, to = `${y}-12-31`, days = 'day BETWEEN $1 AND $2', at = "at >= $1::date - 1 AND at < $2::date + 2 AND life.local_day(at) BETWEEN $1 AND $2", most = (col, unit) => db.q(`SELECT day::text AS day, ${col}::float AS value FROM life.days WHERE ${days} AND ${col} > 0 ORDER BY ${col} DESC, day LIMIT 1`, [from, to]).then((r) => (r[0] ? { ...r[0], unit } : null));
    const [[sum], people, fresh, songs, places, spent, shops, apps, [photos], commits, busiest, walked, months, moments, journal, trips, years, [events]] = await Promise.all([
      db.q(`SELECT sum(messages)::int AS messages, sum(emails_sent)::int AS sent, sum(steps)::float AS steps, avg(sleep_hours) AS sleep, sum(commits)::int AS commits, sum(coding_minutes) / 60 AS coding, sum(screen_minutes) / 60 AS screen, sum(songs)::int AS songs, sum(workouts)::int AS workouts, count(*) FILTER (WHERE steps >= 10000)::int AS ten FROM life.days WHERE ${days}`, [from, to]),
      db.q(`SELECT p.id, p.name, count(DISTINCT x.raw_id)::int AS n FROM life.person_items x JOIN life.people p ON p.id = x.person_id WHERE x.kind IN ('message','call') AND x.at >= $1::date - 1 AND x.at < $2::date + 2 AND life.local_day(x.at) BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 10`, [from, to]),
      db.q("SELECT p.id, p.name, f.n FROM (SELECT person_id, min(at) AS first, count(*)::int AS n FROM life.person_items WHERE kind IN ('message','call','email','meeting') GROUP BY 1) f JOIN life.people p ON p.id = f.person_id WHERE life.local_day(f.first) BETWEEN $1 AND $2 AND f.n >= 20 ORDER BY f.n DESC LIMIT 8", [from, to]),
      db.q(`SELECT artist AS name, count(*)::int AS n FROM life.plays WHERE artist IS NOT NULL AND ${at} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 6`, [from, to]),
      db.q(`SELECT body AS name, count(*)::int AS n FROM life.items WHERE kind = 'photo' AND body IS NOT NULL AND ${at} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`, [from, to]),
      db.q('SELECT category AS name, round(-sum(mine))::float AS total, currency FROM life.my_spending WHERE day BETWEEN $1 AND $2 AND counts AND NOT income GROUP BY 1, 3 HAVING sum(mine) < 0 ORDER BY 2 DESC LIMIT 8', [from, to]),
      db.q('SELECT coalesce(shop, vendor) AS name, count(*)::int AS n FROM life.bought WHERE day BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 6', [from, to]),
      db.q(`SELECT app AS name, round(sum(seconds) / 3600)::int AS n FROM life.app_usage WHERE method = 'phone' AND ${at} GROUP BY 1 HAVING sum(seconds) >= 3600 ORDER BY 2 DESC, 1 LIMIT 6`, [from, to]),
      db.q(`SELECT count(*)::int AS n FROM life.items WHERE kind = 'photo' AND ${at}`, [from, to]), db.q(`SELECT split_part(meta->>'repo', '/', 2) AS name, count(*)::int AS n FROM life.items WHERE kind = 'commit' AND ${at} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 6`, [from, to]), most('messages', 'messages'), most('steps', 'steps'),
      db.q(`SELECT to_char(day, 'YYYY-MM') AS month, sum(messages)::int AS messages, round(avg(sleep_hours)::numeric, 2)::float AS sleep, sum(steps)::float AS steps FROM life.days WHERE ${days} GROUP BY 1 ORDER BY 1`, [from, to]),
      db.q('SELECT title, day::text AS day, place FROM life.moments WHERE day BETWEEN $1 AND $2 ORDER BY day', [from, to]), db.q("SELECT count(*)::int AS n FROM mine.journal WHERE day BETWEEN $1 AND $2 AND deleted_at IS NULL AND body ~ '\\S'", [from, to]),
      api['GET /api/trips']().then((t) => t.trips.filter((x) => x.start >= from && x.start <= to && x.start <= t.today).toReversed().map(({ id, name, start, end, nights }) => ({ id, name, start, end, nights })), () => []),
      db.q("SELECT DISTINCT extract(year FROM day)::int AS y FROM life.days WHERE (messages > 0 OR steps > 0) AND day <= now() ORDER BY 1 DESC"), db.q(`SELECT count(DISTINCT (lower(title), at))::int AS n FROM life.items WHERE kind IN ('event','meeting') AND ${at}`, [from, to]),
    ]);
    return { year: Number(y), years: years.map((r) => r.y), totals: { ...sum, sleep: round(sum.sleep, 2), coding: round(sum.coding), screen: round(sum.screen), steps: round(sum.steps), photos: photos.n, events: events.n, journal: journal[0].n }, people, fresh, songs, places, spent, shops, apps, commits, busiest, walked, months, moments, trips };
  }
  /** Spots about a kilometre across, with how many photos and when. Nothing is looked up anywhere: the map itself is drawn by whoever shows it. */
  const map = async (y) => {
    if (y && !YEAR.test(y)) throw bad('That year could not be read.');
    return { spots: await db.q(`SELECT round((meta->>'lat')::numeric, 2)::float AS lat, round((meta->>'lon')::numeric, 2)::float AS lon, mode() WITHIN GROUP (ORDER BY body) AS name, count(*)::int AS n, min(life.local_day(at))::text AS first, max(life.local_day(at))::text AS last FROM life.items WHERE kind = 'photo' AND meta->>'lat' IS NOT NULL AND at <= now() AND ($1::int IS NULL OR extract(year FROM life.local_day(at)) = $1) GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 1500`, [y ? Number(y) : null]) };
  };
  return { api: { 'GET /api/year': (_, url) => year(ask(url)('y')), 'GET /api/map': (_, url) => map(ask(url)('y')) } };
}
export default { name: 'year', pages: ['/year'], make };
