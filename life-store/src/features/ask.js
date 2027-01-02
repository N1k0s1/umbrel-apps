import { decrypt } from '../crypto.js';
import { makeOnce } from '../once.js';
import { how, KINDS_SAID, makeSaves, withoutOffers } from './ask-save.js';
import { makeInstant } from './instant.js';

/**
 * Ask: a chat with the owner's own assistant, which is Claude Code on another machine, reached through the bridge in agent/ask.mjs.
 * Answers are written here as they arrive, whether or not a page is still open to see them.
 * There is no view of these chats for the assistant. It would read its own old answers as facts.
 */
const MODELS = { fast: 'haiku', quick: 'sonnet', deeper: 'opus' };
const HISTORY = 40_000, LONGEST = 15_000;
const WHY = {
  limit: 'Claude has reached its limit for now.', signin: 'Claude Code is signed out on its machine. Sign in there, then ask again.', store: 'Your assistant could not get into Sauron. Its read token may have been removed.',
  time: 'That took too long, so it was stopped. Try a smaller question.', failed: 'Something went wrong while answering. Try again.', cut: 'The connection to your assistant was lost. Try again.',
};
const OFF = 'Your assistant is not answering. Its machine may be off.';
const MIGRATION = `
CREATE TABLE mine.ask_chats (
  id bigserial PRIMARY KEY, title text NOT NULL, session text, last_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
-- An answer that was asked for again stays, and the one that names it in replaces is shown instead.
CREATE TABLE mine.ask_turns (
  id bigserial PRIMARY KEY, chat_id bigint NOT NULL REFERENCES mine.ask_chats, role text NOT NULL CHECK (role IN ('me', 'it')), text text NOT NULL DEFAULT '', state text NOT NULL DEFAULT 'done', model text, looked jsonb NOT NULL DEFAULT '[]', error text, replaces bigint REFERENCES mine.ask_turns,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.ask_turns (chat_id, id);
CREATE INDEX ON mine.ask_turns (replaces);
`;
/** What the owner chose to save out of an answer: {"0": {at, title, undo: [ids of the changes]}}. */
const SAVED = "ALTER TABLE mine.ask_turns ADD COLUMN saved jsonb NOT NULL DEFAULT '{}'";
const SHOWN = 't.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM mine.ask_turns n WHERE n.replaces = t.id AND n.deleted_at IS NULL)';

/**
 * A chat about the web is a chat with somebody who knows nothing about the owner: no store, no notes, no options, no saving. So nothing private can end up in a search.
 * A chat about their life can search as well, unless they switched that off in the options. It is told what to keep out of a search, and the page shows each one.
 */
export const WEB = 'ALTER TABLE mine.ask_chats ADD COLUMN web boolean NOT NULL DEFAULT false';
const LENGTHS = { short: 'Keep answers very short: one to three sentences, unless they ask for more.', normal: '', long: 'They like full answers. Give the reasons and the detail, in short paragraphs.' };
const ALL_KINDS = [...KINDS_SAID, 'time', 'wake', 'home', 'play', 'web'];

function make({ db, api, edits, exposed, home, reminders, moments, config, enc, dec = (v) => decrypt(config.encryptionKey, v), need, ask: from, done, bad }) {
  const once = makeOnce({ db, config }), saves = makeSaves({ db, edits, api, need, once, drafts: () => exposed.drafts, off: async () => (await options()).off });
  const instant = makeInstant({ db, home, reminders, once, exposed, off: async () => (await options()).off });
  const live = new Map(), opening = new Set(); // chats being answered now, by id
  let last = null; // what the bridge said when it was last tried

  /* ---------- the bridge ---------- */

  const saved = async () => { const [r] = await db.q("SELECT value FROM core.settings WHERE key = 'ask'"); return r ? dec(r.value.secret) : null; };
  const call = async (s, path, { signal, ms = 8000, ...o } = {}) => {
    const slow = new AbortController(), timer = setTimeout(() => slow.abort(), ms);
    try { return await fetch(s.address + path, { redirect: 'error', ...o, headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }, signal: signal ? AbortSignal.any([signal, slow.signal]) : slow.signal }); } finally { clearTimeout(timer); }
  };
  async function state(check) {
    const s = await saved(); if (!s) return { set: false, connected: false };
    if (check) {
      try {
        const r = await call(s, '/health', { ms: 5000 }), j = await r.json().catch(() => null);
        last = r.status === 401 ? { connected: false, problem: 'Your assistant refused the token. Check it in the settings.' } : r.ok && j?.ok === true ? { connected: true } : { connected: false, problem: 'Something else is answering at that address.' };
      } catch { last = { connected: false, problem: OFF }; }
    }
    return { set: true, address: s.address, connected: null, ...last };
  }
  async function settings(b) {
    last = null;
    if (b.off === true) { await db.q("DELETE FROM core.settings WHERE key = 'ask'"); return state(); }
    let u; try { u = new URL(String(b.address ?? '').trim()); } catch { /* refused below */ }
    if (!u || !/^https?:$/.test(u.protocol) || u.username) throw bad('The address starts with http:// or https://.');
    const token = String(b.token ?? '').trim() || (await saved())?.token;
    if (!token || /\s/.test(token)) throw bad('The token is needed.');
    await db.q("INSERT INTO core.settings VALUES ('ask', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ secret: enc({ address: (u.origin + u.pathname).replace(/\/+$/, ''), token }) })]);
    return state(true);
  }

  /** What the owner set for themselves: about them, how long, what it may offer, and questions to keep at hand. */
  async function options() { const [r] = await db.q("SELECT value FROM core.settings WHERE key = 'ask_options'"); return { about: '', length: 'normal', model: 'quick', starters: [], off: [], ...r?.value }; }
  async function setOptions(b) {
    const o = await options(), clean = (v, max) => String(v ?? '').replaceAll('\u0000', '').toWellFormed().trim().slice(0, max);
    if (b.about !== undefined) o.about = clean(b.about, 4000); if (b.length !== undefined) { if (!Object.hasOwn(LENGTHS, b.length)) throw bad('Choose short, normal or long.'); o.length = b.length; } if (b.model !== undefined) { if (!Object.hasOwn(MODELS, b.model)) throw bad('Choose Fast, Quick or Deeper.'); o.model = b.model; }
    if (b.starters !== undefined) o.starters = (Array.isArray(b.starters) ? b.starters : []).map((x) => clean(x, 300)).filter(Boolean).slice(0, 12); if (b.off !== undefined) o.off = (Array.isArray(b.off) ? b.off : []).filter((k) => ALL_KINDS.includes(k));
    await db.q("INSERT INTO core.settings VALUES ('ask_options', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(o)]); return { ...o, kinds: ALL_KINDS };
  }

  /* ---------- reading ---------- */

  const find = async (id) => { const [c] = await db.q('SELECT id, title, session, web FROM mine.ask_chats WHERE id = $1 AND deleted_at IS NULL', [id]); if (!c) throw bad('That chat is no longer there.', 404); return c; };
  const turns = (id) => db.q(`SELECT t.id, t.role, t.text, t.state, t.model, t.looked, t.error, t.created_at AS at FROM mine.ask_turns t WHERE t.chat_id = $1 AND ${SHOWN} ORDER BY t.id`, [id]);
  const chats = async () => (await db.q('SELECT id, title, web, last_at AS at FROM mine.ask_chats WHERE deleted_at IS NULL ORDER BY last_at DESC, id DESC LIMIT 500')).map((c) => ({ ...c, writing: live.has(c.id) }));
  async function chat(id) {
    const c = await find(id), job = live.get(id);
    // One still marked as writing that nothing is writing was cut off by a restart.
    return { id: c.id, title: c.title, web: c.web, turns: (await turns(id)).map((t) => (t.state !== 'writing' ? t : job?.turn === t.id ? { ...t, text: job.text, looked: job.looked } : { ...t, state: 'stopped' })) };
  }
  async function search(q) {
    const words = String(q ?? '').trim().slice(0, 200); if (!words) return { chats: await chats() };
    const rows = await db.q(`SELECT c.id, c.title, c.last_at AS at, x.text FROM mine.ask_chats c LEFT JOIN LATERAL (SELECT t.text FROM mine.ask_turns t WHERE t.chat_id = c.id AND ${SHOWN} AND strpos(lower(t.text), lower($1)) > 0 ORDER BY t.id DESC LIMIT 1) x ON true
      WHERE c.deleted_at IS NULL AND (x.text IS NOT NULL OR strpos(lower(c.title), lower($1)) > 0) ORDER BY c.last_at DESC LIMIT 60`, [words]);
    return { chats: rows.map(({ text, ...c }) => {
      const flat = withoutOffers(text).replace(/^[\s|:-]+$/gm, '').replace(/[*_`#|~]+/g, '').replace(/\s+/g, ' '), i = flat.toLowerCase().indexOf(words.toLowerCase()), a = Math.max(0, i - 40);
      return { ...c, writing: live.has(c.id), snippet: i < 0 ? null : `${a ? '...' : ''}${flat.slice(a, i)}**${flat.slice(i, i + words.length)}**${flat.slice(i + words.length, i + words.length + 80)}` };
    }) };
  }

  /** Questions worth asking today, from what is here. One that cannot be made is left out. */
  async function starters() {
    const some = (sql, v) => db.q(sql, v).catch(() => []), clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    const who = `FROM life.people p LEFT JOIN mine.about a ON a.person_id = p.id WHERE coalesce(a.verdict, '') NOT IN ('business', 'bot', 'group') AND p.name ~ '^[[:alpha:]]' AND length(p.name) < 40`;
    const [close, quiet, [has], coming] = await Promise.all([
      some(`SELECT p.name ${who} AND p.last_90_days >= 4 ORDER BY p.last_90_days DESC LIMIT 2`), some(`SELECT p.name ${who} AND p.messages + p.emails + p.calls >= 20 AND p.last_at < now() - interval '30 days' ORDER BY p.messages + p.emails + p.calls DESC LIMIT 1`),
      some("SELECT (SELECT count(*) FROM life.days WHERE day > current_date - 21 AND sleep_hours > 0) >= 7 AS sleep, EXISTS (SELECT 1 FROM life.money_tx WHERE at > now() - interval '30 days') AS money, EXISTS (SELECT 1 FROM life.items WHERE kind = 'message' AND at > now() - interval '14 days') AS talk, EXISTS (SELECT 1 FROM life.items WHERE kind = 'email' AND at > now() - interval '14 days') AS email"),
      moments.list({ when: 'coming', limit: 12 }).then((r) => r.entries, () => []),
    ]);
    const next = coming.find((e) => !e.all_day && clean(e.title) && clean(e.title).length < 50 && new Date(e.at) - Date.now() < 7 * 864e5);
    const own = (await options()).starters; return [...own, close[0] && `What did ${clean(close[0].name)} and I last talk about?`, next && `Help me get ready for ${clean(next.title)}.`, has?.talk && 'What did I say I would do this week, and have not done yet?', has?.money && 'Where did my money go this month?', quiet[0] && `What was going on when ${clean(quiet[0].name)} and I last talked?`, has?.sleep && 'How have I been sleeping lately?', close[1] && `What is coming up with ${clean(close[1].name)}?`, has?.email && 'Which emails should I answer first?', 'What have I been spending my time on?'].filter(Boolean).slice(0, Math.max(6, own.length + 2));
  }

  /* ---------- asking ---------- */

  async function context(before, chat, web) {
    const [{ tz }] = await db.q('SELECT life.tz_at(now()) AS tz'), o = web ? null : await options(), kept = chat && !web ? await saves.sofar(chat) : [], times = web ? '' : await once.about(o.off);
    let old = before.map((t) => `${t.role === 'me' ? 'They asked' : 'You answered'}: ${t.text}`).join('\n\n'); if (old.length > HISTORY) old = `(the start is left out)\n${old.slice(-HISTORY)}`;
    return `It is ${new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date())} (${tz}).${web ? '' : `\n\n${how(o.off)}`}${o?.about ? `\n\nWhat they want you to know, in their own words:\n${o.about}` : ''}${o && LENGTHS[o.length] ? `\n\n${LENGTHS[o.length]}` : ''}${times && `\n\n${times}`}${kept.length ? `\n\nSaved from this chat already: ${kept.join('; ')}.` : ''}${old ? `\n\nThis chat so far:\n\n${old}` : ''}`;
  }

  async function* events(res) {
    let rest = ''; const d = new TextDecoder();
    for await (const c of res.body) { const all = (rest + d.decode(c, { stream: true })).split('\n'); rest = all.pop(); for (const l of all) if (l.trim()) yield JSON.parse(l); }
  }

  async function open(s, body, signal) {
    let r; try { r = await call(s, '/ask', { method: 'POST', body: JSON.stringify(body), signal }); } catch { last = { connected: false, problem: OFF }; throw bad(OFF, 502); }
    if (r.ok) { last = { connected: true }; return r; }
    await r.body?.cancel().catch(() => {});
    if (r.status === 401) { last = { connected: false, problem: 'Your assistant refused the token. Check it in the settings.' }; throw bad(last.problem, 502); }
    throw r.status === 429 ? bad('Two answers are already being written. Try again in a moment.', 429) : bad(r.status === 400 || r.status === 413 ? 'Your assistant could not take that question.' : OFF, 502);
  }

  /** Reads one answer to its end and keeps it. This runs on its own, so closing the page does not stop it. */
  async function write(job, res, retry) {
    const tell = (e) => { for (const f of job.watching) f(e); };
    let state = 'failed', error = null, quiet, dirty = false;
    const hush = () => { clearTimeout(quiet); quiet = setTimeout(() => job.abort.abort(), 45_000); }; // it says something at least every ten seconds
    const keep = setInterval(() => { if (dirty) { dirty = false; db.q('UPDATE mine.ask_turns SET text = $2, updated_at = now() WHERE id = $1', [job.turn, job.text]).catch(() => {}); } }, 3000);
    try {
      for (let again = false; ; again = true) {
        let code = 'cut', more = null; hush();
        for await (const e of events(res)) {
          hush();
          if (e.type === 'start') await db.q('UPDATE mine.ask_chats SET session = $2 WHERE id = $1', [job.chat, e.session]);
          else if (e.type === 'text') { job.text += e.text; dirty = true; tell({ type: 'text', text: e.text }); }
          else if (e.type === 'tool') { const t = { id: e.id, name: e.name, input: e.input }, i = job.looked.findIndex((x) => x.id === e.id); if (i < 0) job.looked.push(t); else job.looked[i] = t; tell({ type: 'tool', ...t }); }
          else if (e.type === 'done') { code = null; state = 'done'; }
          else if (e.type === 'error') { code = e.code; more = e.resets; }
          else tell({ type: 'ping' });
        }
        if (code === 'gone' && !again && !job.text) { res = await retry(); continue; }
        if (code) error = (WHY[code] || WHY.failed) + (more ? ` It ${more.replace(/\s*\(.*$/, '').replace(/^resets?\s+(?=\d)/i, 'resets at ')}.` : '');
        break;
      }
    } catch (e) { error = e.status ? e.message : WHY.cut; } finally { clearTimeout(quiet); clearInterval(keep); }
    if (state === 'done' && !job.text.trim()) { state = 'failed'; error = WHY.failed; }
    if (job.stopped) { state = 'stopped'; error = null; }
    try {
      await db.q('UPDATE mine.ask_turns SET text = $2, state = $3, looked = $4, error = $5, updated_at = now(), deleted_at = CASE WHEN $6 THEN now() END WHERE id = $1', [job.turn, job.text, state, JSON.stringify(job.looked), error, !!job.again && !job.text.trim()]); // a new try with nothing in it gives the old answer back
      await db.q('UPDATE mine.ask_chats SET last_at = now() WHERE id = $1', [job.chat]);
    } catch (e) { console.error('ask:', e.message); }
    live.delete(job.chat);
    tell(state === 'failed' ? { type: 'error', error } : { type: 'done', state }); for (const f of job.watching) f(null);
  }

  /** Sends a job's events to a page, one JSON object a line, for as long as the page is there. */
  function stream(res, job, first = []) {
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    const send = (e) => { if (!e) { job.watching.delete(send); res.end(); } else if (!res.destroyed) res.write(JSON.stringify(e) + '\n'); };
    for (const e of first) send(e);
    if (!job) return res.end();
    job.watching.add(send); res.on('close', () => job.watching.delete(send));
  }

  async function read(req) {
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 100_000) throw bad('That is too long.', 413); parts.push(c); }
    try { return JSON.parse(Buffer.concat(parts).toString('utf8')) || {}; } catch { throw bad('Not valid JSON.'); }
  }

  /** An answer to a phrase, kept in the chat like any other. What it does is done first, so it never says something happened that did not. */
  async function told(res, c, text, { text: said, offer, now }) {
    const title = c?.title || text.split('\n')[0].trim().slice(0, 80), block = offer ? `\n\n\`\`\`save\n${JSON.stringify([offer])}\n\`\`\`` : ''; let id = c?.id; if (!id) [{ id }] = await db.q('INSERT INTO mine.ask_chats (title) VALUES ($1) RETURNING id', [title]);
    const [{ id: question }] = await db.q("INSERT INTO mine.ask_turns (chat_id, role, text) VALUES ($1, 'me', $2) RETURNING id", [id, text]), [{ id: answer }] = await db.q("INSERT INTO mine.ask_turns (chat_id, role, text, model) VALUES ($1, 'it', $2, 'instant') RETURNING id", [id, said + block]); let all = said + block;
    if (now) try { await saves.save(answer, 0); } catch (e) { if (!e.status) console.error('instant:', e.message); all = e.status ? e.message : 'Something went wrong. Try again.'; await db.q('UPDATE mine.ask_turns SET text = $2 WHERE id = $1', [answer, all]); }
    await db.q('UPDATE mine.ask_chats SET last_at = now() WHERE id = $1', [id]); stream(res, null, [{ type: 'chat', chat: id, title, web: false, question, answer, instant: true }, { type: 'text', text: all }, { type: 'done', state: 'done' }]);
  }

  /** {text, chat?, model?} asks something. {chat, again: true, model?} answers the last question of a chat afresh. */
  async function send(req, res) {
    const b = await read(req), model = b.model ?? (await options()).model, again = b.again === true;
    if (!Object.hasOwn(MODELS, model)) throw bad('Choose Fast, Quick or Deeper.');
    let text = String(b.text ?? '').trim(), id = b.chat ? need(b.chat, 'chat') : null;
    if (!again && !text) throw bad('Type a question first.'); if (text.length > LONGEST) throw bad('That is too long. Shorten it a little.'); if (again && !id) throw bad('Which chat?');
    const s = await saved(), c = id ? await find(id) : null, web = c ? c.web : b.web === true;
    if (id && (live.has(id) || opening.has(id))) throw bad('It is still answering the last one.', 409);
    if (id) opening.add(id);
    try {
      const quick = !again && !web && await instant(text); if (quick) return await told(res, c, text, quick);
      if (!s) throw bad('Your assistant is not set up yet.', 409);
      let before = id ? await turns(id) : [], old = null;
      if (again) { const q = before.findLastIndex((t) => t.role === 'me'); if (q < 0) throw bad('There is nothing to ask again.'); text = before[q].text; old = before.slice(q + 1).findLast((t) => t.role === 'it')?.id ?? null; before = before.slice(0, q); }
      before = before.filter((t) => t.text);
      const abort = new AbortController(), reach = web ? { web } : (await options()).off.includes('web') ? {} : { search: true }, full = async () => ({ prompt: text, model: MODELS[model], ...reach, context: await context(before, id, web) });
      const session = !again && c?.session; // asking again starts afresh, so the old answer is not in the way
      const r = await open(s, session ? { prompt: text, model: MODELS[model], ...reach, session, context: await context(before.slice(before.findLastIndex((t) => t.role === 'it' && t.model !== 'instant') + 1), id, web) } : await full(), abort.signal);
      let title = c?.title, question = null;
      const job = { text: '', looked: [], abort, watching: new Set(), stopped: false, again: old };
      try {
        if (!id) { title = text.split('\n')[0].trim().slice(0, 80); [{ id }] = await db.q('INSERT INTO mine.ask_chats (title, web) VALUES ($1, $2) RETURNING id', [title, web]); }
        if (!again) [{ id: question }] = await db.q("INSERT INTO mine.ask_turns (chat_id, role, text) VALUES ($1, 'me', $2) RETURNING id", [id, text]);
        [{ id: job.turn }] = await db.q("INSERT INTO mine.ask_turns (chat_id, role, state, model, replaces) VALUES ($1, 'it', 'writing', $2, $3) RETURNING id", [id, model, old]);
        await db.q('UPDATE mine.ask_chats SET last_at = now() WHERE id = $1', [id]);
      } catch (e) { abort.abort(); throw e; }
      job.chat = id; live.set(id, job);
      stream(res, job, [{ type: 'chat', chat: id, title, web, question, answer: job.turn }]);
      write(job, r, async () => open(s, await full(), abort.signal)).catch((e) => console.error('ask:', e.message));
    } finally { if (id) opening.delete(id); }
  }

  /** Joins an answer that is being written, from its start. Says done straight away when there is none. */
  async function follow(req, res, url) {
    const id = need(from(url)('chat'), 'chat'); await find(id); const job = live.get(id);
    stream(res, job, job ? [...job.looked.slice(-1).map((t) => ({ type: 'tool', ...t })), ...(job.text ? [{ type: 'text', text: job.text }] : [])] : [{ type: 'done' }]);
  }

  const stop = (id) => { const job = live.get(id); if (job) { job.stopped = true; job.abort.abort(); } return { ok: true }; };

  return {
    api: {
      'GET /api/ask': async (_, url) => { const p = from(url); return p('only') === 'chats' ? { chats: await chats() } : p('check') ? { ...await state(true), chats: await chats() } : { ...await state(), chats: await chats() }; },
      'GET /api/ask/options': async () => ({ ...await options(), kinds: ALL_KINDS }), 'POST /api/ask/options': setOptions,
      'GET /api/ask/starters': async () => ({ starters: await starters() }),
      'GET /api/ask/chat': async (_, url) => chat(need(from(url)('id'))),
      'GET /api/ask/search': async (_, url) => search(from(url)('q')),
      'GET /api/ask/offers': async (_, url) => saves.list(need(from(url)('turn'), 'turn')),
      'POST /api/ask/save': async (b) => (b.undo === true ? saves.unsave : saves.save)(need(b.turn, 'turn'), need(b.n, 'n'), b.on),
      'POST /api/ask/settings': settings,
      'POST /api/ask/stop': async (b) => stop(need(b.chat, 'chat')),
      'POST /api/ask/rename': async (b) => { const id = need(b.id), title = String(b.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120); if (!title) throw bad('Give it a name.'); await find(id); return done(await edits.edit('Renamed a chat', (w) => w.update('ask_chats', id, { title }))); },
      'POST /api/ask/delete': async (b) => { const id = need(b.id); await find(id); stop(id); return done(await edits.edit('Deleted a chat', (w) => w.remove('ask_chats', id))); },
    },
    raw: { 'POST /api/ask/send': send, 'GET /api/ask/follow': follow },
  };
}

export default { name: 'ask', pages: ['/ask'], css: true, tables: ['ask_chats', 'ask_turns'], migrations: [MIGRATION, SAVED], make };
