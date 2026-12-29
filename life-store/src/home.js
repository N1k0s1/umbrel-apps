/**
 * What the Home page shows. Everything here is collected already, so it is useful with nothing typed in.
 * Sources stop and start, so every figure says which day it is from instead of standing in for today.
 */

/** Shared calendars are full of when other people are free. Those are not things the owner is doing. */
const AVAILABILITY = /^(free|busy|ooo|out of office|(un|not )?available)\s*([-:(\u2013\u2014]|$)|[-:\u2013\u2014]\s*(free|busy|ooo|out of office|(un|not )?available)\s*$/i;

/** App names as macOS reports them, where that is not what anyone calls them. */
const APPS = { MobileSMS: 'Messages', Claudefordesktop: 'Claude', Dockerdesktop: 'Docker', CanvaDesktop: 'Canva', ScreenContinuity: 'iPhone Mirroring', 'T3 Code (Beta)': 'T3 Code', Browser: 'Arc', VSCode: 'VS Code' };

const add = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const LATELY = 7; // days a figure stays worth showing

export function makeHome(db) {
  async function get(now = new Date()) {
    const at = now.toISOString();
    const [{ tz, today, hour }] = await db.q("SELECT tz, to_char($1::timestamptz AT TIME ZONE tz, 'YYYY-MM-DD') AS today, extract(hour FROM $1::timestamptz AT TIME ZONE tz)::int AS hour FROM (SELECT life.tz_at($1::timestamptz) AS tz) z", [at]);
    const [events, reminders, days, [seen], quiet, dated, [met], [money]] = await Promise.all([
      db.q(`SELECT raw_id AS ref, at, end_at, title, url, area, coalesce((meta->>'all_day')::boolean, false) AS all_day, meta->>'rsvp' AS rsvp, life.local_day(at)::text AS "from", life.local_day(greatest(at, coalesce(end_at, at) - interval '1 second'))::text AS "to"
        FROM life.items WHERE kind = 'event' AND at > $1::timestamptz - interval '32 days' AND at < $1::timestamptz + interval '8 days' AND coalesce(end_at, at) > $1::timestamptz - interval '2 days' ORDER BY at, end_at DESC NULLS LAST, raw_id`, [at]),
      db.q(`SELECT DISTINCT ON (lower(title), due) title, due, life.local_day(due)::text AS day FROM (SELECT title, (meta->>'due')::timestamptz AS due FROM life.items WHERE kind = 'reminder' AND meta->>'due' IS NOT NULL AND NOT coalesce((meta->>'done')::boolean, false)) r
        WHERE due BETWEEN $1::timestamptz - interval '21 days' AND $1::timestamptz + interval '8 days'`, [at]),
      db.q(`SELECT day, messages, steps, sleep_hours, sleep_start, sleep_end, screen_minutes, top_apps, coding_minutes, spent, emails_sent, commits FROM life.days WHERE day > $1::date - 365 AND day <= $1::date ORDER BY day`, [today]),
      db.q("SELECT max(at) AS steps FROM life.health_samples WHERE metric = 'step_count' AND at <= $1", [at]),
      db.q(`SELECT p.id, p.name, s.last_at, s.last_source FROM life.person_stats s JOIN life.people p ON p.id = s.person_id
        WHERE s.last_at BETWEEN $1::timestamptz - interval '120 days' AND $1::timestamptz - interval '21 days' AND s.messages >= 40 AND p.name ~ '[[:alpha:]]' AND p.name !~ '[@#]'
          AND EXISTS (SELECT 1 FROM mine.identities i JOIN life.links l USING (key) WHERE i.person_id = p.id AND i.deleted_at IS NULL AND l.mine AND l.kind = 'message')
        ORDER BY p.favourite DESC, s.messages DESC LIMIT 12`, [at]),
      db.q("SELECT id, name, birthday FROM life.people WHERE birthday ~ '-[0-9]{2}-[0-9]{2}$'"),
      db.q("SELECT count(DISTINCT person_id) AS n FROM life.person_items WHERE at > $1::timestamptz - interval '365 days' AND at <= $1 AND kind <> 'event'", [at]),
      db.q("SELECT value FROM core.settings WHERE key = 'currency'"),
    ]);

    // The same event arrives from every calendar it is on. An answer on any copy counts.
    const week = add(today, 6), one = new Map();
    for (const e of events) {
      if (e.to < today || e.from > week || AVAILABILITY.test(String(e.title || '').trim())) continue;
      const key = `${String(e.title || '').trim().toLowerCase()}|${+e.at}`, had = one.get(key);
      if (!had) one.set(key, e); else if (e.rsvp && e.rsvp !== 'needsAction') had.rsvp = e.rsvp;
    }

    // The day of the newest step count is only part of a day, unless it is today or the evening was reached.
    const local = (d) => d && Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
    const s = local(seen.steps), part = s && +s.hour < 20 && `${s.year}-${s.month}-${s.day}` !== today ? `${s.year}-${s.month}-${s.day}` : null;
    if (part) for (const d of days) if (d.day >= part && d.day !== today) d.steps = null;

    const early = hour < 5, last = add(today, -LATELY); // just after midnight, today has nothing in it yet
    const latest = (key) => days.findLast((d) => d[key] !== null && d.day >= last && !(early && d.day === today && key !== 'sleep_hours'));
    const metrics = [['sleep', 'sleep_hours'], ['steps', 'steps'], ['screen', 'screen_minutes'], ['code', 'coding_minutes']].map(([key, col]) => {
      const d = latest(col), usual = d && median(days.filter((x) => x.day >= add(d.day, -30) && x.day < d.day && x[col] !== null).map((x) => x[col]));
      return usual ? { key, value: d[col], usual, day: d.day } : null;
    }).filter(Boolean);

    // These two stay on the page when their source stops, saying so, or a gap would look like nothing happened.
    const newest = (key) => latest(key) || days.findLast((d) => d[key] !== null), slept = newest('sleep_hours'), screen = newest('screen_minutes'), apps = {};
    for (const [app, m] of Object.entries(screen?.top_apps || {})) apps[APPS[app] || app] = (apps[APPS[app] || app] || 0) + m;
    const paid = days.findLast((d) => d.spent !== null), spend = Array.from({ length: 14 }, (_, i) => { const d = add(today, i - 13); return [d, Math.round((days.find((x) => x.day === d)?.spent || 0) * 100) / 100]; }), sum = (a) => Math.round(a.reduce((n, x) => n + x[1], 0) * 100) / 100;
    const total = (col) => days.reduce((n, d) => n + (d[col] || 0), 0), nights = days.filter((d) => d.sleep_hours !== null);

    const [y] = today.split('-').map(Number), soon = add(today, 14), birthdays = [];
    for (const p of dated) {
      const [, born, md] = p.birthday.match(/^(\d{4}|-)-(\d\d-\d\d)$/) || [];
      for (const year of md ? [y, y + 1] : []) {
        const day = add(`${year}-${md === '02-29' && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1 ? '03-01' : md}`, 0);
        if (day >= today && day <= soon) birthdays.push({ id: p.id, name: p.name, day, turns: born === '-' ? null : year - born });
      }
    }

    // A few at a time, and different ones tomorrow.
    const turn = Math.floor(Date.parse(today) / 864e5) * 3;
    return {
      now: at, tz, today, hour,
      events: [...one.values()].filter((e) => e.rsvp !== 'declined').map(({ rsvp, ...e }) => e),
      reminders: reminders.filter((r) => r.day <= week).sort((a, b) => a.due - b.due),
      metrics, days: days.filter((d) => d.messages || d.commits || d.spent || d.steps !== null || d.sleep_hours !== null).map((d) => [d.day, d.messages || 0, d.steps === null ? null : Math.round(d.steps), d.sleep_hours === null ? null : Math.round(d.sleep_hours * 100) / 100, d.spent || 0, d.commits || 0]),
      sleep: slept ? { day: slept.day, old: slept.day < last, hours: slept.sleep_hours, start: slept.sleep_start, end: slept.sleep_end, usual: metrics.find((m) => m.key === 'sleep')?.usual ?? null } : null,
      spending: paid ? { currency: money?.value || 'NZD', days: spend, week: sum(spend.slice(7)), before: sum(spend.slice(0, 7)), upto: paid.day } : null,
      screen: screen ? { day: screen.day, old: screen.day < last, minutes: screen.screen_minutes, apps: Object.entries(apps).filter(([, m]) => m >= 1).sort((a, b) => b[1] - a[1]).slice(0, 5) } : null,
      quiet: Array.from({ length: Math.min(3, quiet.length) }, (_, i) => quiet[(turn + i) % quiet.length]), birthdays: birthdays.sort((a, b) => (a.day < b.day ? -1 : 1)),
      totals: { messages: total('messages'), people: met.n, sent: total('emails_sent'), steps: Math.round(total('steps')), commits: total('commits'), sleep: nights.length ? nights.reduce((n, d) => n + d.sleep_hours, 0) / nights.length : null },
    };
  }
  return { get };
}
