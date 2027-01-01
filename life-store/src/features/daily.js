import { pushTo } from './alerts.js';
import { goalsOf } from './goals.js';

/**
 * The morning briefing and the evening check-in. The briefing is a page, one for each part of life and one for everything, made fresh from what is already collected.
 * A push says when each is ready. It holds counts and never names or titles, because it goes through someone else's servers on the way to the phone.
 */
const DEFAULTS = { morning: '08:00', evening: '19:30', site: '', areas: null, outline: ['Best part of today', 'What I got done', 'What was hard', 'Something to remember', 'Tomorrow\u2019s one thing'] };
const LATE = 120; // minutes after which it is better left out than sent
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function make({ db, dec, home, insights, people, bad, ask }) {
  const get = async (key) => (await db.q('SELECT value FROM core.settings WHERE key = $1', [key]))[0]?.value;
  const put = (key, value) => db.q('INSERT INTO core.settings VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, JSON.stringify(value)]);
  const settings = async () => ({ ...DEFAULTS, ...await get('daily') });

  async function areasOf(s) { const all = await people.areaNames(); return s.areas ? s.areas.map((id) => all.find((a) => a.id === id) || { id, name: id.replace(/^./, (c) => c.toUpperCase()) }) : all; }

  async function briefing({ area = null, now = new Date() } = {}) {
    const areas = await areasOf(await settings()); if (area && !areas.some((a) => a.id === area)) throw bad('There is no such briefing.');
    const mine = !area || area === 'personal', h = await home.get(now), [{ since }] = await db.q("SELECT (($1::date - 1) + time '20:00') AT TIME ZONE $2 AS since", [h.today, h.tz]);
    const [todo, chats, [mail], goals, [last]] = await Promise.all([
      insights.list({ most: 200 }),
      db.q("SELECT meta->>'chat' AS name, source, area, count(*)::int AS n FROM life.items WHERE kind = 'message' AND at > $1 AND at <= $2 AND NOT coalesce((meta->>'mine')::boolean, false) AND ($3::text IS NULL OR area = $3) AND meta->>'chat' IS NOT NULL GROUP BY 1, 2, 3 ORDER BY 4 DESC, 1 LIMIT 6", [since, now, area]),
      db.q("SELECT count(*)::int AS n FROM life.items WHERE kind = 'email' AND at > $1 AND at <= $2 AND NOT coalesce((meta->>'sent')::boolean, false) AND NOT coalesce(meta->'labels', '[]') ?| ARRAY['CATEGORY_PROMOTIONS','CATEGORY_SOCIAL','CATEGORY_FORUMS','SPAM','TRASH'] AND ($3::text IS NULL OR area = $3)", [since, now, area]),
      goalsOf(db, area), db.q('SELECT body FROM mine.journal WHERE day = $1::date - 1 AND deleted_at IS NULL', [h.today]),
    ]);
    const refs = [...new Set(todo.insights.map((x) => x.ref).filter(Boolean))], of = new Map((await db.q('SELECT DISTINCT ON (raw_id) raw_id, area FROM life.items WHERE raw_id = ANY($1)', [refs])).map((r) => [r.raw_id, r.area]));
    // A reminder says nothing about which part of life it is for, unless its list or its words do.
    const flat = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), named = (r) => areas.find((a) => a.id !== 'personal' && [a.id, a.name].some((x) => flat(`${r.list || ''} ${r.title}`).includes(flat(x))))?.id || 'personal';
    const next = todo.insights.filter((x) => ['mail', 'text', 'promise', 'waiting'].includes(x.kind) && (!area || (of.get(x.ref) || 'personal') === area));
    return {
      today: h.today, area, areas, since,
      one_thing: mine ? last?.body.match(/^\W*tomorrow[^:\n]*:[ \t]*(\S.*)$/im)?.[1].trim() || null : null,
      events: h.events.filter((e) => e.from <= h.today && e.to >= h.today && (!area || e.area === area)),
      reminders: h.reminders.filter((r) => r.day <= h.today && (!area || named(r) === area)),
      reply: next.filter((x) => ['mail', 'text'].includes(x.kind)).slice(0, 6), promised: next.filter((x) => x.kind === 'promise').slice(0, 5), waiting: next.filter((x) => x.kind === 'waiting').slice(0, 5),
      fresh: { emails: mail.n, chats }, goals: goals.filter((g) => !g.done_at).slice(0, 5), sleep: mine && h.sleep && h.sleep.day === h.today ? h.sleep : null,
    };
  }

  const words = {
    async morning(now) { const b = await briefing({ now }), some = [b.events.length && plural(b.events.length, 'event'), b.reminders.length && `${plural(b.reminders.length, 'reminder')} due`, b.reply.length && `${plural(b.reply.length, 'person', 'people')} waiting on you`].filter(Boolean); return { title: 'Your morning briefing', message: some.length ? `${some.join(', ')}.` : 'A clear day.', path: '/briefing' }; },
    async evening(now, s, today) { const [j] = await db.q("SELECT 1 FROM mine.journal WHERE day = $1 AND deleted_at IS NULL AND body ~ '\\S'", [today]); const left = (await goalsOf(db)).filter((g) => !g.done_at && g.every === 'day' && !g.counts && !g.met).length, tail = left ? `${plural(left, 'daily goal')} to tick.` : '';
      return j ? (left ? { title: 'One more thing today', message: tail, path: '/goals' } : null) : { title: 'Five minutes for today', message: [...s.outline.map((x) => `\u2022 ${x}`), ...(tail ? [tail] : [])].join('\n'), path: '/journal?outline=1' }; },
  };
  async function tick(now = new Date()) {
    const to = await get('alerts').then((v) => v && dec(v).url), s = await settings(); if (!to) return;
    const [{ today, at }] = await db.q("SELECT life.local_day($1)::text AS today, to_char($1::timestamptz AT TIME ZONE life.tz_at($1), 'HH24:MI') AS at", [now]), mins = (x) => x.slice(0, 2) * 60 + +x.slice(3), sent = await get('daily_sent') || {};
    for (const kind of ['morning', 'evening']) {
      const late = s[kind] ? mins(at) - mins(s[kind]) : -1; if (late < 0 || late >= LATE || sent[kind] === today) continue;
      const w = await words[kind](now, s, today); if (w) await pushTo(to, { title: w.title, message: w.message, ...(s.site && { url: s.site.replace(/\/$/, '') + w.path }) });
      sent[kind] = today; await put('daily_sent', sent);
    }
  }

  async function save(b) {
    const s = await settings(), out = { ...s };
    for (const k of ['morning', 'evening']) if (b[k] !== undefined) { if (b[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(b[k])) throw bad('A time looks like 19:30.'); out[k] = b[k] || ''; }
    if (b.site !== undefined) { if (b.site && !/^(https?|sauron):\/\/[^/]+/.test(b.site)) throw bad('The address must start with http://, https:// or sauron://.'); out.site = String(b.site || '').slice(0, 300); }
    for (const [k, max] of [['outline', 200], ['areas', 40]]) if (b[k] !== undefined) { if (b[k] === null && k === 'areas') { out[k] = null; continue; } if (!Array.isArray(b[k])) throw bad(`${k} must be a list.`); out[k] = b[k].map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, max)).filter(Boolean).slice(0, 12); }
    if (!out.outline.length) out.outline = DEFAULTS.outline;
    await put('daily', out); return { ok: true };
  }

  return { often: tick, expose: { daily: { tick, briefing, areas: async () => areasOf(await settings()) } }, api: { 'GET /api/briefing': (_, url) => briefing({ area: ask(url)('for') || null }), 'GET /api/daily': settings, 'POST /api/daily': save } };
}
export default { name: 'daily', pages: ['/briefing'], css: true, make };
