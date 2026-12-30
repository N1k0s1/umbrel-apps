import { owedBy } from './features/ledger.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const DAY = 86_400_000;

const SMALL = new Set('a an the to of for and or in on at by with your you his her their its as is are be it that this from before after about'.split(' '));
const words = (s) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => !SMALL.has(w)) || []);
/** The same promise is often read out of two chats in slightly different words. The first one stays and answers for the rest. */
function once(list) {
  const kept = [];
  for (const x of list) {
    const w = words(x.title), twin = ['promise', 'waiting', 'mail'].includes(x.kind) && w.size > 3 && kept.find((k) => { if (k.x.kind !== x.kind || k.w.size < 4) return false; const both = [...w].filter((v) => k.w.has(v)).length; return both / Math.min(w.size, k.w.size) >= 0.7 && both / Math.max(w.size, k.w.size) >= 0.5; });
    if (twin) (twin.x.also ||= []).push(x.key); else kept.push({ x, w });
  }
  return kept.map((k) => k.x);
}

/**
 * Things worth doing, from everything already collected. Some were found by the small model (mine.insights), the rest are worked out here each time.
 * One that is dealt with is remembered by its key, so it does not come back until there is something new to say.
 */
export function makeInsights(db, edits, { replies, money, now = () => new Date() }) {
  const found = () => db.q(`SELECT i.key, i.kind, i.title, i.detail, i.person_id, p.name, i.raw_id AS ref, i.due::text AS due, i.weight, coalesce(x.at, i.created_at) AS at FROM mine.insights i LEFT JOIN life.people p ON p.id = i.person_id LEFT JOIN LATERAL (SELECT at FROM life.items WHERE raw_id = i.raw_id LIMIT 1) x ON true
    WHERE i.status = 'new' AND i.deleted_at IS NULL AND (i.until IS NULL OR i.until <= $1) AND (i.person_id IS NULL OR p.id IS NOT NULL) AND NOT (i.kind = 'text' AND coalesce(x.at, i.created_at) < $1::timestamptz - interval '21 days')`, [now()]);

  async function mail() {
    const { threads } = await replies.list();
    return threads.filter((t) => t.needs && t.weight >= 2).slice(0, 12).map((t) => ({ key: `mail|${t.ref}`, kind: 'mail', title: t.ask || t.title, detail: t.title, person_id: t.person, name: t.name, ref: t.ref, url: t.url, due: t.by, weight: t.weight, at: t.at }));
  }
  async function birthdays(today) {
    const rows = await db.q("SELECT id, name, birthday FROM life.people WHERE birthday ~ '-[0-9]{2}-[0-9]{2}$'"), out = [];
    for (const p of rows) for (const y of [+today.slice(0, 4), +today.slice(0, 4) + 1]) {
      const md = p.birthday.slice(-5), day = `${y}-${md === '02-29' && (y % 4 || (y % 100 === 0 && y % 400)) ? '03-01' : md}`, away = Math.round((Date.parse(day) - Date.parse(today)) / DAY), born = +p.birthday.slice(0, 4);
      if (away >= 0 && away <= 10) out.push({ key: `birthday|${p.id}|${y}`, kind: 'birthday', title: `${p.name} ${born ? `turns ${y - born}` : 'has a birthday'}`, person_id: p.id, name: p.name, due: day, weight: away <= 2 ? 3 : 2 });
    }
    return out;
  }
  /** Over a budget, or well past what is usual by this point of the month. */
  async function spending(today) {
    const m = await money.month({ now: now() }), out = [], part = +today.slice(8) / 30.4, cash = (n) => `${m.currency === 'NZD' || m.currency === 'USD' || m.currency === 'AUD' ? '$' : `${m.currency} `}${Math.round(n)}`;
    const usual = new Map((await db.q("SELECT category, -sum(mine) / 3 AS spent FROM life.my_spending WHERE counts AND NOT income AND currency = $1 AND month IN (SELECT to_char($2::date - make_interval(months => n), 'YYYY-MM') FROM generate_series(1, 3) n) GROUP BY 1", [m.currency, today])).map((r) => [r.category, Number(r.spent)]));
    for (const c of m.categories) {
      if (c.budget && c.spent > c.budget) out.push({ key: `budget|${c.name}|${m.month}`, kind: 'money', title: `${c.name} is ${cash(c.spent - c.budget)} over budget`, detail: `${cash(c.spent)} of ${cash(c.budget)} this month`, url: '/money', weight: 2 });
      else if (!c.budget && part > 0.3 && c.name !== 'Other' && c.spent > 80 && c.spent > (usual.get(c.name) || 0) * 1.6 + 40) out.push({ key: `usual|${c.name}|${m.month}`, kind: 'money', title: `${c.name} is higher than usual`, detail: `${cash(c.spent)} this month. You usually spend about ${cash(usual.get(c.name) || 0)}`, url: '/money', weight: 1 });
    }
    return out;
  }
  /** Money lent a week ago or more. Asking is easier with the amount in hand. */
  async function owed() {
    const people = await db.q("SELECT DISTINCT o.person_id, p.name FROM life.owed o JOIN life.people p ON p.id = o.person_id"), out = [];
    for (const p of people) {
      const { totals, items } = await owedBy(db, p.person_id), old = items.filter((x) => x.day && now() - Date.parse(x.day) > 7 * DAY && !x.i_owe && !x.mine);
      for (const t of totals) if (t.amount > 0 && old.length) out.push({ key: `owed|${p.person_id}|${t.currency}|${t.amount}`, kind: 'owed', title: `${p.name} owes you ${new Intl.NumberFormat('en-NZ', { style: 'currency', currency: t.currency, currencyDisplay: 'narrowSymbol' }).format(t.amount)}`, detail: old.length === 1 ? old[0].what || old[0].title || null : `${old.length} things`, person_id: p.person_id, name: p.name, url: '/money', weight: 2 });
    }
    return out;
  }
  async function sleep(today) {
    const [r] = await db.q(`SELECT avg(sleep_hours) FILTER (WHERE day > $1::date - 7) AS week, count(sleep_hours) FILTER (WHERE day > $1::date - 7) AS nights, percentile_cont(0.5) WITHIN GROUP (ORDER BY sleep_hours) FILTER (WHERE day <= $1::date - 7) AS usual FROM life.days WHERE day > $1::date - 67 AND day <= $1 AND sleep_hours > 0`, [today]);
    const less = r.nights >= 4 && r.usual ? Math.round((r.usual - r.week) * 60) : 0;
    return less >= 40 ? [{ key: `sleep|${today.slice(0, 7)}|${Math.floor(+today.slice(8) / 8)}`, kind: 'health', title: `You are sleeping ${less} minutes less than usual`, detail: `${Math.floor(r.week)}h ${String(Math.round(r.week % 1 * 60)).padStart(2, '0')}m a night this week`, weight: 2 }] : [];
  }
  /** Hours on the phone after midnight, when it was most nights. Said once a week. */
  async function late(today) {
    const [r] = await db.q(`SELECT count(DISTINCT night)::int AS nights, round(sum(seconds) / 60)::int AS mins, mode() WITHIN GROUP (ORDER BY app) AS app FROM (SELECT life.local_day(at) AS night, app, seconds, extract(hour FROM at AT TIME ZONE life.tz_at(at)) AS h, sum(seconds) OVER (PARTITION BY life.local_day(at)) FROM life.app_usage WHERE method = 'phone' AND at > $1::timestamptz - interval '9 days' AND at <= $1 AND extract(hour FROM at AT TIME ZONE life.tz_at(at)) < 5) x WHERE night > $2::date - 7`, [now(), today]);
    return r.nights >= 4 && r.mins / r.nights >= 30 ? [{ key: `late|${today.slice(0, 7)}|${Math.floor(+today.slice(8) / 8)}`, kind: 'health', title: `On your phone after midnight ${r.nights} nights this week`, detail: `About ${Math.round(r.mins / r.nights)} minutes a night, mostly ${r.app}`, url: '/days?what=phone', weight: 2 }] : [];
  }
  /** A source that stopped is why other things go quiet, so it is said once, in plain words. */
  const stopped = () => db.q("SELECT source, account, status, last_ok, last_error FROM life.source_status WHERE status IN ('failing', 'stale') AND (last_ok IS NULL OR last_ok < now() - interval '2 days') ORDER BY source").then((rows) => rows.map((r) => ({ key: `source|${r.source}|${r.account}|${r.last_ok ? new Date(r.last_ok).toISOString().slice(0, 10) : 'never'}`, kind: 'source', title: `${r.source.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())} has stopped coming in`, detail: r.last_error ? String(r.last_error).slice(0, 140) : r.last_ok ? `Nothing since ${new Date(r.last_ok).toISOString().slice(0, 10)}` : 'It has never worked', url: '/settings', weight: 1 })));

  async function list({ most = 30 } = {}) {
    const [{ today }] = await db.q('SELECT life.local_day($1)::text AS today', [now()]);
    const parts = await Promise.all([found(), mail(), birthdays(today), spending(today), sleep(today), late(today), owed(), stopped()].map((p) => p.catch((e) => { console.error('insights:', e.message); return []; })));
    const all = parts.flat(), dealt = new Set((await db.q("SELECT key FROM mine.insights WHERE key = ANY($1) AND deleted_at IS NULL AND (status <> 'new' OR until > $2)", [all.map((x) => x.key), now()])).map((r) => r.key));
    const soon = (x) => (x.due ? (Date.parse(x.due) - Date.parse(today)) / DAY : 99), score = (x) => x.weight * 10 + (soon(x) < -9 ? -6 : soon(x) < 0 ? 12 : soon(x) <= 2 ? 15 : soon(x) <= 7 ? 6 : 0) + (x.kind === 'text' ? 4 : 0) - Math.min(20, x.at ? (now() - x.at) / DAY / (x.kind === 'promise' || x.kind === 'waiting' ? 1.5 : 3) : 0);
    // A promise nobody has mentioned for weeks, with no date still to come, has usually been dealt with or dropped.
    const stale = (x) => ['promise', 'waiting'].includes(x.kind) && x.at && now() - x.at > 21 * DAY && soon(x) > 60 || soon(x) < (['promise', 'waiting'].includes(x.kind) ? -14 : -21);
    const sorted = all.filter((x) => !dealt.has(x.key) && !stale(x)).map(({ person_id, name, ...x }) => ({ ...x, person: person_id ? { id: person_id, name } : null, score: Math.round(score(x)) })).sort((a, b) => b.score - a.score || (a.title < b.title ? -1 : 1));
    return { today, insights: once(sorted).slice(0, most) };
  }

  /** what: done, gone (not useful) or snooze with until. */
  async function mark({ key, what, until }) {
    if (!['done', 'gone', 'snooze'].includes(what)) throw bad('what must be done, gone or snooze.'); if (what === 'snooze' && !(Date.parse(until) > Date.now())) throw bad('Snooze until a time later than now.');
    const values = what === 'snooze' ? { until: new Date(until).toISOString() } : { status: what };
    const x = (await list()).insights.find((i) => i.key === key || i.also?.includes(key)); if (!x) throw bad('That is no longer there.', 404);
    return edits.edit(what === 'done' ? `Done: ${x.title}` : what === 'gone' ? `Not useful: ${x.title}` : `Later: ${x.title}`, async (w) => {
      if (x.person) w.about(x.person.id);
      for (const k of [x.key, ...(x.also || [])]) { const [have] = await w.q('SELECT id FROM mine.insights WHERE key = $1', [k]); await (have ? w.update('insights', have.id, { ...values, deleted_at: null }) : w.insert('insights', { key: k, kind: x.kind, title: x.title, person_id: x.person?.id ?? null, weight: x.weight, status: 'new', ...values })); }
    });
  }
  return { list, mark };
}
