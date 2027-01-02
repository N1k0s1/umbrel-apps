import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { makeAi } from './ai.js';
import { makeAuth } from './auth.js';
import { loadConfig } from './config.js';
import { CONNECTORS, PROVIDERS } from './connectors/index.js';
import { decrypt, encrypt, sha256 } from './crypto.js';
import { openDb } from './db.js';
import { makeEdits } from './edits.js';
import { makeInsights } from './insights.js';
import { makeMcp, VERSION } from './mcp.js';
import { makeOpen } from './open.js';
import { makeFind } from './find.js';
import { FEATURES } from './features/index.js';
import { forPerson as journalOf, search as searchJournal } from './features/journal.js';
import { search as searchKnowledge } from './features/knowledge.js';
import { makeHome } from './home.js';
import { makePeople } from './people.js';
import { makeMoney } from './money.js';
import { makeMoments } from './moments.js';
import { makeQueries } from './query.js';
import { makeReminders } from './reminders.js';
import { makeReplies } from './replies.js';
import { makeScheduler } from './scheduler.js';
import { makeStore } from './store.js';
import { makeTouch } from './touch.js';
import { iso, setZones } from './util.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const file = (name, type, headers = {}) => ({ body: fs.readFileSync(new URL(`./ui/${name}`, import.meta.url)), headers: { 'content-type': `${type}; charset=utf-8`, ...headers } });
const lock = (script) => ({ 'content-security-policy': `default-src 'none'; style-src 'self' 'unsafe-inline'; script-src ${script}; connect-src 'self'; manifest-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'` });
const HOME = file('app.html', 'text/html', lock("'self'"));
/** Settings is a page of its own, with the same bar as the rest. */
const BAR = HOME.body.toString().match(/<nav id="nav"[\s\S]*?<\/nav>/)[0].replace(' hidden>', '>').replace(/data-nav="(settings|more)"/g, '$& aria-current="page"'), SETTINGS = file('settings.html', 'text/html', lock("'self' 'unsafe-inline'")); SETTINGS.body = Buffer.from(SETTINGS.body.toString().replace('<!-- bar -->', () => BAR));
const keep = (name, type) => ({ body: fs.readFileSync(new URL(`./ui/${name}`, import.meta.url)), headers: { 'content-type': type, 'cache-control': 'max-age=604800' } });
const FILES = { '/': HOME, '/people': HOME, '/matches': HOME, '/reminders': HOME, '/touch': HOME, '/events': HOME, '/money': HOME, '/more': HOME, '/replies': HOME, '/search': HOME, '/settings': SETTINGS, ...Object.fromEntries(fs.readdirSync(new URL('./ui/', import.meta.url)).filter((f) => /\.js$/.test(f)).map((f) => [`/${f}`, file(f, 'text/javascript')])), ...Object.fromEntries(FEATURES.flatMap((f) => [...(f.pages || []).map((p) => [p, HOME]), ...(f.css ? [[`/${f.name}.css`, file(`${f.name}.css`, 'text/css')]] : [])])), '/app.css': file('app.css', 'text/css'), '/icon.svg': keep('icon.svg', 'image/svg+xml'), '/icon-180.png': keep('icon-180.png', 'image/png'), '/icon-512.png': keep('icon-512.png', 'image/png'), '/manifest.json': file('manifest.json', 'application/manifest+json'), ...Object.fromEntries(['text', 'text-ext', 'dots'].map((f) => [`/${f}.woff2`, keep(`${f}.woff2`, 'font/woff2')])) };

const tight = new Map(), squeezed = (tag, body) => tight.get(tag) || tight.set(tag, zlib.gzipSync(body, { level: 9 })).get(tag);

async function readJson(req, max = 64 * 1024 * 1024) {
  const parts = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw bad('Too large.', 413); parts.push(c); }
  let b = Buffer.concat(parts);
  if (/gzip/.test(req.headers['content-encoding'] || '')) { try { b = zlib.gunzipSync(b, { maxOutputLength: max * 4 }); } catch { throw bad('Bad gzip.'); } }
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw bad('Not valid JSON.'); }
}

/**
 * The phone can send the same heart rate many times for one minute. One is kept, the first, so sending a day again changes nothing.
 * The copies differ in the last decimals (86 and 86.00000000000001), so numbers are compared to two places.
 * Only for heart rate: two equal step counts in one minute are both real, and add up.
 */
function oncePerMinute({ name, data = [] }) {
  if (name !== 'heart_rate') return data;
  const seen = new Set();
  return data.filter(({ date, startDate, ...rest }) => { const at = Date.parse(iso(date || startDate)), key = `${Math.floor(at / 60_000)}|${JSON.stringify(rest, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))}`; return Number.isNaN(at) || (!seen.has(key) && seen.add(key)); });
}

export async function createApp(config, deps = {}) {
  const db = deps.db || await openDb(config);
  const store = makeStore(db);
  const queries = makeQueries(db);
  const auth = makeAuth({ db, config });
  const edits = makeEdits(db), people = makePeople(db, edits), replies = makeReplies(db, edits), reminders = makeReminders(db, edits, store), touch = makeTouch(db, edits), find = makeFind(db, people), moments = makeMoments(db, edits, people), money = makeMoney(db, edits), home = makeHome(db, { reminders, touch, moments }), ai = makeAi(db, { replies }), insights = makeInsights(db, edits, { replies, money });
  const scheduler = makeScheduler({ db, store, people, money, config, connectors: deps.connectors });
  /** The slow lists every page asks for, kept for a minute or until the owner changes something. */
  const kept = new Map(), remember = (thing, name, ms = 60_000) => { const real = thing[name]; thing[name] = (...args) => { const key = `${name}|${JSON.stringify(args)}`, had = kept.get(key); if (args[0]?.now || args[0]?.q) return real(...args); if (had && had.at === edits.changes() && Date.now() - had.since < ms) return had.answer; const answer = real(...args); kept.set(key, { at: edits.changes(), since: Date.now(), answer }); answer.catch(() => kept.delete(key)); if (kept.size > 300) kept.delete(kept.keys().next().value); return answer; }; };
  if (config.scheduler) { remember(replies, 'list'); remember(people, 'matches'); remember(people, 'list'); }
  const connectors = deps.connectors || CONNECTORS;
  const mcp = makeMcp(queries, { weather: (a) => exposed.written.weather.forecast(a), open: makeOpen({ people, find, queries, read: (sql, v) => db.reader.query(sql, v).then((r) => r.rows) }) });
  const pending = new Map();
  const enc = (v) => encrypt(config.encryptionKey, v);

  const pick = (fields, from) => Object.fromEntries((fields || []).map((f) => {
    const v = String(from?.[f.key] ?? '').trim();
    if (!v && f.key !== 'tenant') throw bad(`${f.label} is needed.`);
    return [f.key, v];
  }));

  async function addConnection({ source, label, area, config: cfg, secrets, loginId }) {
    const [row] = await db.q(
      `INSERT INTO core.connections (source, label, area, config, secrets, login_id) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (source, label) DO UPDATE SET area = EXCLUDED.area, config = EXCLUDED.config, secrets = coalesce(EXCLUDED.secrets, core.connections.secrets), login_id = EXCLUDED.login_id, enabled = true RETURNING id`,
      [source, label, area || 'personal', JSON.stringify(cfg || {}), secrets ? enc(secrets) : null, loginId || null]);
    if (config.scheduler) scheduler.run(row.id).catch((e) => console.error(e.message));
    return row.id;
  }

  async function saveLogin({ provider, label, secrets, services, area, configs }) {
    const [l] = await db.q('INSERT INTO core.logins (provider, label, secrets) VALUES ($1,$2,$3) ON CONFLICT (provider, label) DO UPDATE SET secrets = EXCLUDED.secrets RETURNING id', [provider, label, enc(secrets)]);
    const ids = [];
    for (const s of services) ids.push(await addConnection({ source: s, label, area, config: configs?.[s], loginId: l.id }));
    return ids;
  }

  const checkLogin = (b) => {
    const p = PROVIDERS[b.provider];
    if (!p) throw bad('Unknown sign-in.');
    const services = (b.services?.length ? b.services : p.gives).filter((s) => p.gives.includes(s));
    if (!services.length) throw bad('Choose at least one service.');
    if (!String(b.label || '').trim()) throw bad('Give this account a name.');
    return { p, services, label: b.label.trim() };
  };

  const need = (v, what = 'id') => { if (!/^\d{1,15}$/.test(String(v ?? ''))) throw bad(`${what} must be a number.`); return Number(v); };
  const ask = (url) => (k) => url.searchParams.get(k) || undefined;
  const done = ({ id }) => ({ id }); // the id of the change, for undo
  const api = {
    'GET /api/home': async () => home.get(),
    'GET /api/people': async (_, url) => { const p = ask(url); return people.list({ q: p('q'), sort: p('sort'), tag: p('tag'), area: p('area'), company: p('company'), show: p('show') }); },
    'GET /api/person': async (_, url) => people.get(need(ask(url)('id'))),
    'GET /api/timeline': async (_, url) => { const p = ask(url); return people.timeline(need(p('id')), { kind: p('kind'), offset: p('offset'), limit: p('limit') }); },
    'GET /api/thread': async (_, url) => people.thread(need(ask(url)('ref'), 'ref')),
    'GET /api/chat': async (_, url) => { const p = ask(url), before = p('before'); if (before && Number.isNaN(Date.parse(before))) throw bad('before must be a time.'); return people.chat(need(p('ref'), 'ref'), { before }); },
    'GET /api/replies': async (_, url) => { const p = ask(url); return replies.list({ person: p('person') && need(p('person'), 'person'), area: p('area') }); },
    'POST /api/replies/mark': async (b) => done(await replies.mark(need(b.ref, 'ref'), b.what, b.until)),
    'POST /api/replies/never': async (b) => done(await replies.never(need(b.ref, 'ref'))),
    'GET /api/reminders': async (_, url) => { const p = ask(url); return reminders.list({ show: p('show'), person: p('person') && need(p('person'), 'person') }); },
    'POST /api/reminders/add': async (b) => reminders.add({ ...b, person: b.person ? need(b.person, 'person') : null }),
    'POST /api/reminders/change': async (b) => done(await reminders.change(String(b.key ?? ''), b.patch)),
    'GET /api/touch': async (_, url) => { const p = ask(url)('person'); return touch.list({ person: p && need(p, 'person') }); },
    'POST /api/touch/set': async (b) => done(await touch.set(need(b.person, 'person'), b.every ?? null)),
    'POST /api/touch/snooze': async (b) => done(await touch.snooze(need(b.person, 'person'), b.until)),
    'GET /api/events': async (_, url) => { const p = ask(url); return moments.list({ when: p('when'), person: p('person') && need(p('person'), 'person'), q: p('q'), all: p('all') === '1', offset: p('offset') }); },
    'GET /api/areas': async () => people.areaNames(),
    'GET /api/story': async (_, url) => { const id = need(ask(url)('id')), [story, journal] = await Promise.all([moments.story(id), journalOf(db, id)]); return { ...story, journal }; },
    'GET /api/event': async (_, url) => moments.event(need(ask(url)('ref'), 'ref')),
    'POST /api/event/people': async (b) => done(b.remove ? await moments.leave(need(b.remove, 'remove')) : await moments.join({ ref: need(b.ref, 'ref'), person: need(b.person, 'person') })),
    'POST /api/moment': async (b) => (b.remove ? done(await moments.remove(need(b.remove, 'remove'))) : moments.save({ ...b, id: b.id ? need(b.id) : undefined, people: b.people?.map((p) => need(p, 'people')) })),
    'GET /api/insights': async () => insights.list(),
    'POST /api/insights/mark': async (b) => done(await insights.mark(b)),
    'GET /api/ai': async () => ai.status(),
    'POST /api/ai/next': async (b) => ai.next({ only: b.only }),
    'POST /api/ai/done': async (b) => ai.done(b),
    'POST /api/people/real': async (b) => done(await people.real((b.ids || [b.id]).map((x) => need(x)), b.real === true)),
    'POST /api/people/learned': async (b) => done(await people.learned(need(b.id), b.keep === true)),
    'GET /api/money': async (_, url) => money.month({ month: ask(url)('month') }),
    'POST /api/money/file': async (b) => done(await money.file({ ref: need(b.ref, 'ref'), category: b.category, always: b.always === true })),
    'POST /api/money/leave-out': async (b) => done(await money.leaveOut({ ref: need(b.ref, 'ref'), on: b.on !== false })),
    'POST /api/money/budget': async (b) => done(await money.budget({ category: b.category, amount: b.amount ?? null })),
    'POST /api/money/account': async (b) => done(await money.account({ account: b.account, on: b.on, kind: b.kind })),
    'GET /api/find': async (_, url) => { const p = ask(url), q = p('q'), whole = q && !p('kind') && !p('person'), [days, pages] = whole ? await Promise.all([searchJournal(db, q), searchKnowledge(db, q)]) : [[], []]; return { days, pages, ...await find.search({ q: p('q'), kind: p('kind'), person: p('person') && need(p('person'), 'person') }) }; },
    'GET /api/write': async (_, url) => { const p = ask(url); return find.write({ person: p('person') && need(p('person'), 'person'), q: p('q'), days: p('days') === undefined ? 90 : need(p('days'), 'days'), parts: p('parts')?.split(',') }); },
    'GET /api/counts': async () => ({ inbox: await exposed.mailbox.unread(), replies: (await replies.list()).threads.filter((x) => (x.needs === null ? !x.unread : x.needs)).length, matches: (await people.matches()).length, reminders: await reminders.due() }),
    'GET /api/matches': async () => people.matches(),
    'POST /api/matches/decide': async (b) => done(await people.decide(need(b.id), b.same === true)),
    'POST /api/people/group': async (b) => done(await people.group((b.ids || []).map((x) => need(x, 'ids')), { tag: b.tag, area: b.area, on: b.on !== false })),
    'POST /api/people/add': async (b) => ({ id: await people.add(b.name) }),
    'POST /api/people/change': async (b) => done(await people.change(need(b.id), b.patch || {})),
    'POST /api/people/note': async (b) => { if (b.id) return done(await people.changeNote(need(b.id), b.body)); return { note: await people.addNote(need(b.person, 'person'), b.body) }; },
    'POST /api/people/field': async (b) => ({ field: await people.setField(need(b.person, 'person'), b.id ? need(b.id) : null, b.label, b.value) }),
    'POST /api/people/relate': async (b) => (b.remove ? done(await people.unrelate(need(b.remove))) : { relationship: await people.relate(need(b.person, 'person'), need(b.other, 'other'), b.type) }),
    'POST /api/people/address': async (b) => done(b.move ? await people.moveIdentity(need(b.move), b.to === 'new' ? 'new' : b.to ? need(b.to, 'to') : null) : await people.addIdentity(need(b.person, 'person'), b.value)),
    'POST /api/people/merge': async (b) => done(await people.merge(need(b.keep, 'keep'), Array.isArray(b.others) ? b.others.map((x) => need(x, 'others')) : need(b.other, 'other'))),
    'POST /api/undo': async (b) => await reminders.undo(need(b.id)) || people.undo(need(b.id)),
    'GET /api/status': async () => ({
      sources: await queries.status(), running: scheduler.running(),
      connections: await db.q('SELECT id, source, label, area, config, enabled, created_at FROM core.connections ORDER BY source, label'),
      tokens: await db.q('SELECT id, kind, name, created_at, last_used FROM core.tokens ORDER BY id'),
      timezones: await db.q('SELECT from_ts, tz FROM core.timezones ORDER BY from_ts'),
      currency: (await db.q("SELECT value FROM core.settings WHERE key = 'currency'"))[0]?.value || 'NZD',
      totals: (await db.q("SELECT (SELECT count(*) FROM core.raw) AS records, pg_database_size(current_database()) AS bytes"))[0],
    }),
    'GET /api/catalog': async () => ({
      connectors: Object.values(connectors).map(({ id, name, help, fields, options, group, every, borrows, needs }) => ({ id, name, help, fields, options, group, every, borrows, needs })),
      providers: Object.values(PROVIDERS).map(({ id, name, help, fields, gives, device, redirect }) => ({ id, name, help, fields, gives, device: !!device, redirect })),
    }),
    'GET /api/runs': async (_, url) => db.q('SELECT source, account, started_at, finished_at, ok, received, changed, detail FROM core.runs WHERE ($1::text IS NULL OR source = $1) ORDER BY id DESC LIMIT 100', [url.searchParams.get('source')]),
    'GET /api/search': async (_, url) => queries.search({ query: url.searchParams.get('q') || '', limit: 30 }),
    'GET /api/day': async (_, url) => queries.day(url.searchParams.get('date')),
    'POST /api/connections': async (b) => {
      const c = connectors[b.source];
      if (!c || c.group) throw bad('Unknown source.'); let loginId;
      if (c.borrows) { [{ id: loginId } = {}] = await db.q('SELECT l.id FROM core.logins l JOIN core.connections n ON n.login_id = l.id AND n.source = $3 WHERE l.provider = $1 AND l.label = $2', [c.borrows, String(b.login || ''), c.needs]); if (!loginId) throw bad('Choose which Google account it goes to. That account needs Google Drive connected here first.'); }
      return { id: await addConnection({ source: c.id, label: String(b.label || c.name).trim(), area: b.area, config: b.config, secrets: c.borrows ? null : pick(c.fields, b.secrets), loginId }) };
    },
    'POST /api/connections/update': async (b) => {
      const r = await db.q('UPDATE core.connections SET enabled = coalesce($2, enabled), area = coalesce($3, area), config = coalesce($4, config), state = CASE WHEN $5 THEN \'{}\' ELSE state END WHERE id = $1 RETURNING id', [b.id, b.enabled ?? null, b.area ?? null, b.config ? JSON.stringify(b.config) : null, !!b.start_over]);
      if (!r.length) throw bad('No such connection.', 404);
      return { ok: true };
    },
    'POST /api/connections/remove': async (b) => {
      const [c] = await db.q('DELETE FROM core.connections WHERE id = $1 RETURNING source, label', [b.id]);
      if (!c) throw bad('No such connection.', 404);
      await db.q('DELETE FROM core.logins l WHERE NOT EXISTS (SELECT 1 FROM core.connections c WHERE c.login_id = l.id)');
      const removed = b.delete_data ? await store.removeAll(c.source, c.label) : 0;
      if (!b.delete_data) await db.q('UPDATE core.feeds SET live = false WHERE source = $1 AND account = $2', [c.source, c.label]);
      scheduler.markDirty();
      return { ok: true, removed };
    },
    'POST /api/connections/sync': async (b) => { scheduler.run(b.id).catch((e) => console.error(e.message)); return { started: true }; },
    'POST /api/logins/start': async (b) => {
      const { p, services, label } = checkLogin(b);
      const fields = pick(p.fields, b.fields);
      const state = crypto.randomUUID();
      const entry = { provider: p.id, services, label, area: b.area, configs: b.configs, fields, until: Date.now() + 20 * 60_000 };
      for (const [k, v] of pending) if (v.until < Date.now()) pending.delete(k);
      if (p.device) { const d = await p.start(fields); pending.set(state, { ...entry, code: d.code }); return { state, show: d.show, url: d.url }; }
      pending.set(state, entry);
      return { state, url: p.authUrl(fields, state, services), redirect: p.redirect };
    },
    'POST /api/logins/finish': async (b) => {
      const e = pending.get(b.state);
      if (!e || e.until < Date.now()) throw bad('That sign-in timed out. Start again.');
      let code = e.code;
      if (!code) {
        const pasted = String(b.pasted || '').trim();
        let u; try { u = new URL(pasted); } catch { throw bad('Paste the whole address from the browser bar.'); }
        if (u.searchParams.get('state') !== b.state) throw bad('That address is from a different sign-in. Start again.');
        if (u.searchParams.get('error')) throw bad(`Sign-in was refused: ${u.searchParams.get('error')}`);
        code = u.searchParams.get('code');
        if (!code) throw bad('There is no code in that address.');
      }
      const tokens = await PROVIDERS[e.provider].exchange(e.fields, code).catch((x) => { throw bad(x.message); });
      pending.delete(b.state);
      return { ids: await saveLogin({ ...e, secrets: { ...e.fields, ...tokens } }), sign_in_expires_at: tokens.sign_in_expires_at || null };
    },
    'POST /api/logins/import': async (b) => {
      const { p, services, label } = checkLogin(b);
      const secrets = pick([...p.fields, { key: 'refresh_token', label: 'Refresh token' }], b.secrets);
      return { ids: await saveLogin({ provider: p.id, services, label, area: b.area, configs: b.configs, secrets }) };
    },
    'POST /api/tokens': async (b) => {
      if (!['ingest', 'read', 'admin'].includes(b.kind)) throw bad('kind must be ingest, read or admin.');
      return { token: await auth.create(b.kind, String(b.name || '').slice(0, 80)) };
    },
    'POST /api/tokens/remove': async (b) => { await db.q('DELETE FROM core.tokens WHERE id = $1', [b.id]); return { ok: true }; },
    'POST /api/settings': async (b) => {
      if (b.currency) { if (!/^[A-Z]{3}$/.test(b.currency)) throw bad('Use a three-letter currency.'); await db.q("INSERT INTO core.settings VALUES ('currency', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(b.currency)]); }
      if (b.area_names) {
        const names = Object.fromEntries(Object.entries(b.area_names).slice(0, 20).map(([k, v]) => [k.toLowerCase().slice(0, 40), String(v || '').trim().slice(0, 40)]).filter(([k, v]) => k && v));
        await db.q("INSERT INTO core.settings VALUES ('area_names', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(names)]);
      }
      if (b.timezones) {
        for (const z of b.timezones) { try { new Intl.DateTimeFormat('en', { timeZone: z.tz }); } catch { throw bad(`Unknown time zone ${z.tz}`); } if (Number.isNaN(Date.parse(z.from))) throw bad('Each time zone needs a start date.'); }
        const c = await db.pool.connect();
        try { await c.query('BEGIN'); await c.query("DELETE FROM core.timezones WHERE from_ts > '1970-01-01Z'"); for (const z of b.timezones) await c.query('INSERT INTO core.timezones VALUES ($1, $2) ON CONFLICT (from_ts) DO UPDATE SET tz = EXCLUDED.tz', [new Date(z.from), z.tz]); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
        setZones(await db.q('SELECT from_ts, tz FROM core.timezones'));
        store.rebuild().catch((e) => console.error('rebuild:', e.message)); // dates without a time move with the zone
      }
      scheduler.markDirty();
      return { ok: true };
    },
    'POST /api/rebuild': async (b) => { store.rebuild(b.source || null).then((n) => console.log(`rebuilt ${n}`), (e) => console.error('rebuild:', e.message)); return { started: true }; },
    'POST /api/data/remove': async (b) => { if (!b.source) throw bad('source is needed.'); const removed = await store.removeAll(b.source, b.account); scheduler.markDirty(); return { removed }; },
  };

  /** Handlers that read or write the connection themselves, for files and streams: (req, res, url). */
  const raw = {};
  const ingest = {
    'POST /ingest/v1/records': async (b) => {
      if (!Array.isArray(b.records)) throw bad('Send {"records": [...]}.');
      let r;
      try { r = await store.putRecords(b.records); } catch (e) { throw /^Each record/.test(e.message) ? bad(e.message) : e; }
      if (r.changed) scheduler.markDirty();
      return r;
    },
    'POST /ingest/v1/feed': async (b) => {
      if (!b.source) throw bad('source is needed.');
      await store.feedResult(b.source, b.account, { ok: b.ok !== false, error: b.error, notice: b.notice, everyMin: b.every_min || 60, live: b.live !== false });
      return { ok: true };
    },
    // What a device with access to Apple Reminders sends, and the changes it gets back to make.
    'POST /ingest/v1/reminders': async (b) => { const r = await reminders.sync(b); if (r.changed) scheduler.markDirty(); return r; },
    // The format of the Health Auto Export iPhone app.
    'POST /ingest/v1/health': async (b) => {
      const root = b.data || b;
      const records = [];
      for (const m of root.metrics || []) for (const d of oncePerMinute(m)) records.push({ source: 'apple-health', account: 'iphone', kind: 'sample', id: `${m.name}/${d.date || d.startDate}/${d.source || ''}`, payload: { ...d, metric: m.name, units: d.units || m.units } });
      for (const w of root.workouts || []) records.push({ source: 'apple-health', account: 'iphone', kind: 'workout', id: w.id || `${w.name}/${w.start}`, payload: { ...w, route: undefined, heartRateData: undefined, heartRateRecovery: undefined } });
      const r = await store.putRecords(records);
      await store.feedResult('apple-health', 'iphone', { ok: true, everyMin: 720 });
      if (r.changed) scheduler.markDirty();
      return r;
    },
  };

  const exposed = {}, session = {}, stops = []; // session: only for the owner signed in on a page or in the app, never for a token
  for (const f of FEATURES) { const made = f.make?.({ db, api, edits, people, store, find, moments, money, reminders, replies, touch, home, insights, ai, exposed, scheduler, config, enc, dec: (v) => decrypt(config.encryptionKey, v), need, ask, done, bad }) || {}; Object.assign(api, made.api); Object.assign(ingest, made.ingest); if (made.daily) scheduler.daily(made.daily); if (made.often) scheduler.often(made.often); if (made.expose) Object.assign(exposed, made.expose); if (made.raw) Object.assign(raw, made.raw); if (made.session) Object.assign(session, made.session); if (made.stop) stops.push(made.stop); }

  const server = http.createServer(async (req, res) => {
    /** Text goes out squeezed when the browser can take it. A page's files are only sent again when they changed. */
    const send = (status, body, headers = {}) => {
      const isJson = !(body instanceof Buffer), all = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...(isJson && { 'x-version': VERSION }), ...headers };
      let out = body === null ? undefined : isJson ? Buffer.from(JSON.stringify(body)) : body;
      if (out?.length > 1000 && /text|json|javascript|svg/.test(all['content-type']) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { out = headers.etag ? squeezed(headers.etag, out) : zlib.gzipSync(out, { level: 4 }); all['content-encoding'] = 'gzip'; all.vary = 'accept-encoding'; }
      if (out) all['content-length'] = out.length;
      res.writeHead(status, all); res.end(out);
    };
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const key = `${req.method} ${path}`;
      if (key === 'GET /health') { await db.q('SELECT 1'); return send(200, { ok: true }); }
      const page = req.method === 'GET' && (FILES[path] || (/^\/people\/\d+$/.test(path) && HOME));
      if (page) { const etag = page.etag ||= `"${sha256(page.body.toString('base64')).slice(0, 20)}"`; if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache' }); return res.end(); } return send(200, page.body, { 'cache-control': 'no-cache', ...page.headers, etag }); }
      if (path === '/mcp') {
        if (!await auth.token(req, ['read'])) return send(401, { error: 'A read token is needed.' }, { 'www-authenticate': 'Bearer' });
        if (req.method !== 'POST') return send(405, { error: 'POST only.' }, { allow: 'POST' });
        const out = await mcp(await readJson(req, 1024 * 1024));
        return out ? send(200, out) : send(202, null);
      }
      if (path.startsWith('/ingest/')) {
        if (!await auth.token(req, ['ingest'])) throw bad('An ingest token is needed.', 401);
        if (!ingest[key]) throw bad('Not found.', 404);
        return send(200, await ingest[key](await readJson(req)));
      }
      if (path.startsWith('/api/')) {
        // Browsers cannot send this content type across sites without permission, which blocks forged requests.
        if (req.method === 'POST' && !/^application\/json/.test(req.headers['content-type'] || '')) throw bad('Send JSON.', 415);
        if (key === 'POST /api/login') { const b = await readJson(req, 10_000); return send(200, { ok: true }, { 'set-cookie': auth.login(b.password) }); }
        if (!auth.hasCookie(req) && !await auth.token(req, ['admin'])) throw bad('Sign in first.', 401);
        const fresh = auth.renewed(req); if (fresh) res.setHeader('set-cookie', fresh);
        if (raw[key]) return await raw[key](req, res, url);
        if (session[key]) { if (!auth.hasCookie(req)) throw bad('Only you can do that, signed in on a page or in the app.', 403); return send(200, await session[key](await readJson(req, 1024 * 1024), url)); }
        if (!api[key]) throw bad('Not found.', 404);
        return send(200, await api[key](req.method === 'POST' ? await readJson(req, 1024 * 1024) : {}, url));
      }
      if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '') && !path.includes('.')) return send(404, HOME.body, { ...HOME.headers, 'cache-control': 'no-store' });
      throw bad('Not found.', 404);
    } catch (e) {
      if (!e.status) console.error(`${req.method} ${req.url.split('?')[0]}: ${e.stack}`);
      if (!res.headersSent) send(e.status || 500, { error: e.status ? e.message : 'Something went wrong. See the app log.' }); else res.end();
    }
  });
  server.requestTimeout = 10 * 60_000;
  server.keepAliveTimeout = 65_000;

  return {
    server, db, store, scheduler, auth, queries, people, ai, ...exposed,
    async listen() { await new Promise((r) => server.listen(config.port, r)); if (config.scheduler) await scheduler.start(); return server.address().port; },
    async close() { for (const f of stops) f(); await scheduler.stop(); server.closeAllConnections(); await new Promise((r) => server.close(r)); if (!deps.db) await db.close(); },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const app = await createApp(loadConfig());
  console.log(`Sauron is running on port ${await app.listen()}`);
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => app.close().finally(() => process.exit(0)));
}
