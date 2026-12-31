import { APPS, cutShort } from './features/days.js';

/**
 * What the Home page shows. Everything here is collected already, so it is useful with nothing typed in.
 * Sources stop and start, so every figure says which day it is from instead of standing in for today.
 */

/** Shared calendars are full of when other people are free. Those are not things the owner is doing. */
const AVAILABILITY = /^(free|busy|ooo|out of office|(un|not )?available)\s*([-:(\u2013\u2014]|$)|[-:\u2013\u2014]\s*(free|busy|ooo|out of office|(un|not )?available)\s*$/i;

const add = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const LATELY = 7; // days a figure stays worth showing

export function makeHome(db, { reminders, touch, moments }) {
  async function get(now = new Date()) {
    const at = now.toISOString();
    const [{ tz, today, hour }] = await db.q("SELECT tz, to_char($1::timestamptz AT TIME ZONE tz, 'YYYY-MM-DD') AS today, extract(hour FROM $1::timestamptz AT TIME ZONE tz)::int AS hour FROM (SELECT life.tz_at($1::timestamptz) AS tz) z", [at]);
    const [events, todo, days, keep, dated, [met], [money]] = await Promise.all([
      db.q(`SELECT raw_id AS ref, at, end_at, title, url, area, coalesce((meta->>'all_day')::boolean, false) AS all_day, meta->>'rsvp' AS rsvp, life.local_day(at)::text AS "from", life.local_day(greatest(at, coalesce(end_at, at) - interval '1 second'))::text AS "to"
        FROM life.items WHERE kind = 'event' AND at > $1::timestamptz - interval '32 days' AND at < $1::timestamptz + interval '8 days' AND coalesce(end_at, at) > $1::timestamptz - interval '9 days' ORDER BY at, end_at DESC NULLS LAST, raw_id`, [at]),
      reminders.list({ now }),
      db.q(`SELECT day, messages, steps, sleep_hours, sleep_start, sleep_end, screen_minutes, top_apps, coding_minutes, spent, emails_sent, commits FROM life.days WHERE day > $1::date - 365 AND day <= $1::date ORDER BY day`, [today]),
      touch.list({ now }),
      db.q("SELECT id, name, birthday FROM life.people WHERE birthday ~ '-[0-9]{2}-[0-9]{2}$'"),
      db.q("SELECT count(DISTINCT person_id) AS n FROM life.person_items WHERE at > $1::timestamptz - interval '365 days' AND at <= $1 AND kind <> 'event'", [at]),
      db.q("SELECT value FROM core.settings WHERE key = 'currency'"),
    ]);

    // The same event arrives from every calendar it is on. An answer on any copy counts.
    const week = add(today, 6), before = add(today, -7), one = new Map();
    for (const e of events) {
      if (e.to < before || e.from > week || AVAILABILITY.test(String(e.title || '').trim())) continue;
      const key = `${String(e.title || '').trim().toLowerCase()}|${+e.at}`, had = one.get(key);
      if (!had) one.set(key, e); else if (e.rsvp && e.rsvp !== 'needsAction') had.rsvp = e.rsvp;
    }

    const part = await cutShort(db, at, today);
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
    // From the same place as the Money page, so what is left out there, or owed by someone else, is left out here.
    const own = new Map((await db.q("SELECT day::text AS day, sum(-mine) AS spent FROM life.my_spending WHERE at > $1::timestamptz - interval '16 days' AND counts AND NOT income AND currency = coalesce((SELECT value #>> '{}' FROM core.settings WHERE key = 'currency'), 'NZD') GROUP BY 1", [at])).map((r) => [r.day, Number(r.spent)]));
    const paid = days.findLast((d) => d.spent !== null), spend = Array.from({ length: 14 }, (_, i) => { const d = add(today, i - 13); return [d, Math.round((own.has(d) ? own.get(d) : own.size ? 0 : days.find((x) => x.day === d)?.spent || 0) * 100) / 100]; }), sum = (a) => Math.round(a.reduce((n, x) => n + x[1], 0) * 100) / 100;
    const total = (col) => days.reduce((n, d) => n + (d[col] || 0), 0), nights = days.filter((d) => d.sleep_hours !== null);

    const [y] = today.split('-').map(Number), soon = add(today, 14), birthdays = [];
    for (const p of dated) {
      const [, born, md] = p.birthday.match(/^(\d{4}|-)-(\d\d-\d\d)$/) || [];
      for (const year of md ? [y, y + 1] : []) {
        const day = add(`${year}-${md === '02-29' && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1 ? '03-01' : md}`, 0);
        if (day >= today && day <= soon) birthdays.push({ id: p.id, name: p.name, day, turns: born === '-' ? null : year - born });
      }
    }

    const shown = [...one.values()].filter((e) => e.rsvp !== 'declined'), there = await moments.present(shown.map((e) => e.ref));
    // A few at a time, and different ones tomorrow.
    const turn = Math.floor(Date.parse(today) / 864e5) * 3, quiet = keep.suggestions.filter((p) => p.why === 'quiet'), short = ({ id, name, last_at, last_source, every }, due) => ({ id, name, last_at, last_source, every: due ? every : null });
    const due = keep.people.filter((p) => p.due).slice(0, 3).map((p) => short(p, true));
    return {
      now: at, tz, today, hour,
      events: shown.map(({ rsvp, ...e }) => ({ ...e, people: there.get(e.ref).map(({ id, name }) => ({ id, name })) })),
      reminders: todo.reminders.filter((r) => r.day && r.day <= week && r.day >= add(today, -21)).map(({ key, title, due, day, waiting }) => ({ key, title, due, day, waiting })),
      metrics, days: days.filter((d) => d.messages || d.commits || d.spent || d.steps !== null || d.sleep_hours !== null).map((d) => [d.day, d.messages || 0, d.steps === null ? null : Math.round(d.steps), d.sleep_hours === null ? null : Math.round(d.sleep_hours * 100) / 100, d.spent || 0, d.commits || 0]),
      sleep: slept ? { day: slept.day, old: slept.day < last, hours: slept.sleep_hours, start: slept.sleep_start, end: slept.sleep_end, usual: metrics.find((m) => m.key === 'sleep')?.usual ?? null } : null,
      spending: paid ? { currency: money?.value || 'NZD', days: spend, week: sum(spend.slice(7)), before: sum(spend.slice(0, 7)), upto: paid.day } : null,
      screen: screen ? { day: screen.day, old: screen.day < last, minutes: screen.screen_minutes, apps: Object.entries(apps).filter(([, m]) => m >= 1).sort((a, b) => b[1] - a[1]).slice(0, 5) } : null,
      touch: [...due, ...Array.from({ length: Math.min(3 - due.length, quiet.length) }, (_, i) => short(quiet[(turn + i) % quiet.length]))], touch_due: keep.people.filter((p) => p.due).length, birthdays: birthdays.sort((a, b) => (a.day < b.day ? -1 : 1)),
      totals: { messages: total('messages'), people: met.n, sent: total('emails_sent'), steps: Math.round(total('steps')), commits: total('commits'), sleep: nights.length ? nights.reduce((n, d) => n + d.sleep_hours, 0) / nights.length : null },
    };
  }
  /** Every event between two days, each once, without other people's free time. */
  async function on(from, to) {
    const rows = await db.q(`SELECT raw_id AS ref, at, end_at, title, area, coalesce((meta->>'all_day')::boolean, false) AS all_day, meta->>'rsvp' AS rsvp, life.local_day(at)::text AS day FROM life.items WHERE kind = 'event' AND at >= $1::date - 1 AND at < $2::date + 2 AND life.local_day(at) BETWEEN $1 AND $2 ORDER BY at, raw_id`, [from, to]), seen = new Set();
    const kept = rows.filter((e) => { const t = String(e.title || '').trim(), key = `${t.toLowerCase()}|${+e.at}`; return e.rsvp !== 'declined' && !AVAILABILITY.test(t) && !seen.has(key) && seen.add(key); }), there = await moments.present(kept.map((e) => e.ref));
    return kept.map(({ rsvp, ...e }) => ({ ...e, people: (there.get(e.ref) || []).map(({ id, name }) => ({ id, name })) }));
  }
  /** Every event on any day between two, each once, with the ones that began before and are still going. For the calendar. */
  async function span(from, to) {
    const rows = await db.q(`SELECT raw_id AS ref, at, end_at, title, area, account, meta->>'calendar' AS calendar, coalesce((meta->>'all_day')::boolean, false) AS all_day, meta->>'rsvp' AS rsvp, life.local_day(at)::text AS "from", life.local_day(greatest(at, coalesce(end_at, at) - interval '1 second'))::text AS "to"
      FROM life.items WHERE kind = 'event' AND at > $1::date - 45 AND at < $2::date + 2 AND life.local_day(at) <= $2 AND life.local_day(greatest(at, coalesce(end_at, at) - interval '1 second')) >= $1 ORDER BY at, end_at DESC NULLS LAST, raw_id`, [from, to]), one = new Map();
    for (const e of rows) { const t = String(e.title || '').trim(), key = `${t.toLowerCase()}|${+e.at}`, had = one.get(key); if (AVAILABILITY.test(t)) continue; if (!had) one.set(key, e); else if (!had.rsvp && e.rsvp) had.rsvp = e.rsvp; }
    const shown = [...one.values()].filter((e) => e.rsvp !== 'declined'), there = await moments.present(shown.map((e) => e.ref));
    return shown.map((e) => ({ ...e, people: (there.get(e.ref) || []).map(({ id, name }) => ({ id, name })) }));
  }
  return { get, on, span };
}
