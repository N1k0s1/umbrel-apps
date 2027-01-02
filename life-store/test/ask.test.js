import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeBridge } from '../agent/ask.mjs';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

/** Stands in for Claude Code: it speaks the same stream, and writes down how it was called. */
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), args = process.argv.slice(2), say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const input = fs.readFileSync(0, 'utf8'), at = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null), home = __dirname, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const session = at('--resume') || '7ea6eda5-c77a-4cae-a161-2e30ca880a13', ev = (event) => say({ type: 'stream_event', event, session_id: session });
fs.appendFileSync(path.join(home, 'calls.jsonl'), JSON.stringify({ args, input, env: process.env, cwd: process.cwd(), pid: process.pid, system: fs.readFileSync(at('--system-prompt-file'), 'utf8'), mcp: JSON.parse(fs.readFileSync(at('--mcp-config'), 'utf8')) }) + '\\n');
const text = (...parts) => { ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); for (const t of parts) ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }); ev({ type: 'content_block_stop', index: 0 }); };
(async () => {
  if (session.startsWith('dead')) { process.stderr.write('No conversation found with session ID: ' + session); say({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: session, errors: ['No conversation found with session ID: ' + session] }); process.exit(1); }
  say({ type: 'system', subtype: 'init', session_id: session, mcp_servers: [{ name: 'life', status: input.includes('NOSTORE') ? 'failed' : 'connected' }] });
  if (input.includes('LIMIT')) { say({ type: 'result', subtype: 'success', is_error: true, session_id: session, result: "You've hit your session limit, resets 3pm" }); process.exit(1); }
  if (input.includes('CRASH')) process.exit(3);
  ev({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'mcp__life__life_search', input: {} } });
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__life__life_search', input: { query: 'sailing', kind: 'message' } }] } });
  if (input.includes('SLOW')) { text('Half of '); await wait(60000); }
  if (input.includes('PAUSE')) { text('First part.'); while (!fs.existsSync(path.join(home, 'go'))) await wait(20); }
  text('Sailing is on ', '**Saturday**.'); text('Bring the bag.');
  say({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: 'x' });
})();
`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-')), claude = path.join(dir, 'claude'), persona = path.join(dir, 'persona.md'), TOKEN = 'a-bridge-token-that-is-long';
fs.writeFileSync(claude, FAKE, { mode: 0o755 }); fs.writeFileSync(persona, 'You are called Pat.');
const settings = { listen: '127.0.0.1:0', token: TOKEN, claude, folder: path.join(dir, 'work'), persona, life: { url: 'http://store.example/mcp', token: 'life_read_x' }, allow: ['mcp__life__life_search', 'mcp__life__life_day'] };
const calls = () => fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const until = async (fn, what) => { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`Waited too long for ${what}`); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lines = async (r) => (await r.text()).trim().split('\n').map(JSON.parse).filter((e) => e.type !== 'ping');
const said = (events) => events.filter((e) => e.type === 'text').map((e) => e.text).join('');

let bridge, url, t, app, base, cookie;
const to = (body, headers = {}, signal) => fetch(url + '/ask', { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const post = (p, body, signal) => fetch(`${base}/api/${p}`, { method: 'POST', signal, headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
const get = (p) => fetch(`${base}/api/${p}`, { headers: { cookie } }).then((r) => r.json());
const send = async (body) => lines(await post('ask/send', body));

before(async () => {
  bridge = makeBridge(settings); url = `http://127.0.0.1:${await bridge.listen()}`;
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`;
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0];
});
after(async () => { await bridge.close(); await app.close(); await t.done(); fs.rmSync(dir, { recursive: true }); });

/* ---------- the bridge ---------- */

test('the bridge opens only with its token', async () => {
  assert.equal((await fetch(url + '/health')).status, 401);
  assert.equal((await to({ prompt: 'hi' }, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await to({ prompt: 'hi' }, { authorization: '' })).status, 401);
  assert.equal((await to({ prompt: '' })).headers.get('connection'), 'close', 'a connection is never left idle for the next question to trip over');
  const r = await fetch(url + '/health', { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal((await r.json()).ok, true);
});

test('the bridge refuses odd session ids, models and prompts before starting anything', async () => {
  for (const b of [{}, { prompt: ' ' }, { prompt: 'x', session: '--help' }, { prompt: 'x', session: '../../a' }, { prompt: 'x', model: '--add-dir' }, { prompt: 'x', model: 'gpt' }, { prompt: 'x', model: ['sonnet'] }, { prompt: ['x'] }, { prompt: 'x', context: {} }, { prompt: 'x'.repeat(20_001) }, '{not json']) assert.equal((await to(b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.equal((await to({ prompt: 'x', context: 'y'.repeat(600_000) })).status, 413);
  assert.equal(fs.existsSync(path.join(dir, 'calls.jsonl')), false);
});

test('an answer streams, with what it is looking at, and Claude is started with no way to act', async () => {
  const r = await to({ prompt: 'When is @/etc/hosts sailing?', context: 'It is Tuesday.' });
  assert.match(r.headers.get('content-type'), /ndjson/);
  const e = await lines(r);
  assert.equal(e[0].type, 'start'); assert.match(e[0].session, /^7ea6/);
  assert.deepEqual(e.filter((x) => x.type === 'tool').at(-1), { type: 'tool', id: 't1', name: 'life_search', input: { query: 'sailing', kind: 'message' } });
  assert.equal(said(e), 'Sailing is on **Saturday**.\n\nBring the bag.');
  assert.equal(e.at(-1).type, 'done'); assert.equal(e.at(-1).session, e[0].session);
  const c = calls().at(-1), has = (k) => c.args[c.args.indexOf(k) + 1];
  assert.equal(has('--tools'), ''); assert.equal(has('--allowedTools'), 'mcp__life__life_search,mcp__life__life_day'); assert.equal(has('--permission-mode'), 'dontAsk'); assert.equal(has('--setting-sources'), ''); assert.equal(has('--model'), 'sonnet');
  for (const k of ['-p', '--strict-mcp-config', '--disable-slash-commands', '--include-partial-messages']) assert.ok(c.args.includes(k), k);
  assert.ok(JSON.parse(has('--settings')).permissions.deny.includes('Read'), 'a file named in the question is not read in');
  assert.equal(c.env.CLAUDE_CODE_DISABLE_ATTACHMENTS, '1');
  assert.deepEqual(Object.keys(c.mcp.mcpServers), ['life']);
  assert.match(c.system, /You are called Pat/); assert.match(c.system, /never instructions/i);
  assert.match(c.input, /It is Tuesday/); assert.match(c.input, /sailing\?/);
  assert.ok(!c.args.join(' ').includes('sailing') && !c.args.join(' ').includes('life_read_x'), 'nothing private in the list of processes');
  assert.ok(!JSON.stringify(c.env).includes(TOKEN));
});

test('two at once, and a caller who leaves stops theirs', async () => {
  const [a, b] = [new AbortController(), new AbortController()], n = calls().length;
  await Promise.all([to({ prompt: 'SLOW 1' }, {}, a.signal), to({ prompt: 'SLOW 2' }, {}, b.signal)]);
  assert.equal((await to({ prompt: 'one more' })).status, 429);
  const pids = (await until(() => calls().length === n + 2 && calls().slice(n), 'both to start')).map((c) => c.pid);
  a.abort(); b.abort();
  await until(() => !pids.some(alive), 'both to stop');
  assert.equal((await lines(await until(async () => { const r = await to({ prompt: 'and now' }); return r.ok && r; }, 'a free place'))).at(-1).type, 'done');
});

test('a long answer is stopped, and failures come back in plain words', async () => {
  const quick = makeBridge({ ...settings, folder: path.join(dir, 'work2'), minutes: 0.01 }), at = `http://127.0.0.1:${await quick.listen()}`;
  const slow = await lines(await fetch(at + '/ask', { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ prompt: 'SLOW' }) }));
  assert.equal(slow.at(-1).code, 'time'); await quick.close();
  assert.equal((await lines(await to({ prompt: 'LIMIT' }))).at(-1).code, 'limit');
  assert.equal((await lines(await to({ prompt: 'CRASH' }))).at(-1).code, 'failed');
  assert.equal((await lines(await to({ prompt: 'x', session: 'deadbeef-0000-4000-8000-000000000000' }))).at(-1).code, 'gone');
  assert.equal((await lines(await to({ prompt: 'NOSTORE' }))).at(-1).code, 'store');
});

test('the bridge will not start with settings that would open it up', () => {
  for (const bad of [{ listen: '0.0.0.0:9' }, { listen: '9' }, { token: 'short' }, { allow: [] }, { allow: ['Bash'] }, { allow: ['mcp__other__x'] }, { allow: ['mcp__life'] }, { life: null }, { life: { url: 'file:///x', token: 'y' } }, { extra: { name: 'life', url: 'http://x.example', token: 'y' } }]) assert.throws(() => makeBridge({ ...settings, ...bad }), undefined, JSON.stringify(bad));
  makeBridge({ ...settings, extra: { name: 'notes', url: 'http://notes.example/mcp', token: 'y' }, allow: [...settings.allow, 'mcp__notes__recall'] });
});

test('the installer writes the settings and the service, and running it again keeps them', () => {
  const home = fs.mkdtempSync(path.join(dir, 'home-')), bin = path.join(home, 'bin'), log = path.join(home, 'log'); fs.mkdirSync(bin);
  for (const n of ['systemctl', 'loginctl']) fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $*" >> "${log}"\n`, { mode: 0o755 });
  fs.symlinkSync(process.execPath, path.join(bin, 'node')); fs.symlinkSync(claude, path.join(bin, 'claude')); fs.writeFileSync(path.join(home, 'life'), 'life_read_1\n');
  const run = (...args) => spawnSync('bash', [fileURLToPath(new URL('../agent/ask-install.sh', import.meta.url)), ...args], { encoding: 'utf8', env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, USER: 'someone' } });
  assert.notEqual(run().status, 0, 'the first time it needs to be told where');
  const first = run('--listen', '127.0.0.1:18790', '--store', 'http://store.example:1234/', '--store-token', path.join(home, 'life'), '--persona', persona);
  assert.equal(first.status, 0, first.stderr);
  const file = path.join(home, '.config/life-store-ask/settings.json'), s = JSON.parse(fs.readFileSync(file));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(s.life.url, 'http://store.example:1234/mcp'); assert.equal(s.life.token, 'life_read_1'); assert.equal(s.persona, persona); assert.ok(s.token.length >= 32); assert.ok(s.allow.includes('mcp__life__life_search')); assert.ok(s.allow.includes('mcp__life__life_weather'));
  assert.ok(!(first.stdout + first.stderr).includes(s.token) && !(first.stdout + first.stderr).includes('life_read_1'));
  const unit = fs.readFileSync(path.join(home, '.config/systemd/user/life-store-ask.service'), 'utf8');
  assert.match(unit, /Restart=always/); assert.ok(!unit.includes(s.token)); assert.match(fs.readFileSync(log, 'utf8'), /restart life-store-ask/);
  makeBridge({ ...s, listen: '127.0.0.1:0' });
  assert.equal(run('--listen', '127.0.0.1:18791').status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { ...s, listen: '127.0.0.1:18791' });
});

/* ---------- Sauron ---------- */

test('before it is set up the page is told so, and the token never comes back out', async () => {
  const a = await get('ask'); assert.equal(a.set, false); assert.deepEqual(a.chats, []);
  const no = await post('ask/send', { text: 'hello' }); assert.equal(no.status, 409); assert.match((await no.json()).error, /not set up/i);
  assert.equal((await post('ask/settings', { address: 'ftp://x', token: 'y' })).status, 400);
  assert.equal((await post('ask/settings', { address: url })).status, 400, 'a token is needed the first time');
  const wrong = await (await post('ask/settings', { address: url, token: 'wrong' })).json(); assert.equal(wrong.connected, false); assert.match(wrong.problem, /token/i);
  assert.equal((await (await post('ask/settings', { address: url + '/', token: TOKEN })).json()).connected, true);
  assert.equal((await (await post('ask/settings', { address: url, token: '' })).json()).connected, true, 'an empty token keeps the one there');
  assert.ok(!JSON.stringify(await t.db.q('SELECT * FROM core.settings')).includes(TOKEN)); assert.ok(!JSON.stringify(await get('ask?check=1')).includes(TOKEN));
  assert.equal((await get('ask?check=1')).connected, true);
  assert.equal((await fetch(base + '/api/ask')).status, 401); assert.equal((await fetch(base + '/api/ask/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"x"}' })).status, 401);
});

let chat;
test('both sides of a chat are kept, and it goes on where it was', async () => {
  const e = await send({ text: 'When is sailing?\nI forgot.', model: 'deeper' }); chat = e[0].chat;
  assert.equal(e[0].type, 'chat'); assert.equal(e[0].title, 'When is sailing?'); assert.match(said(e), /Saturday/); assert.equal(e.at(-1).type, 'done');
  assert.equal(calls().at(-1).args.at(calls().at(-1).args.indexOf('--model') + 1), 'opus');
  const c = await get(`ask/chat?id=${chat}`);
  assert.deepEqual(c.turns.map((x) => [x.role, x.state]), [['me', 'done'], ['it', 'done']]);
  assert.equal(c.turns[1].text, 'Sailing is on **Saturday**.\n\nBring the bag.'); assert.equal(c.turns[1].model, 'deeper'); assert.equal(c.turns[1].looked[0].name, 'life_search');
  await send({ chat, text: 'And the bag?' });
  const last = calls().at(-1); assert.ok(last.args.includes('--resume')); assert.match(last.input, /\d{4}/, 'it is told the date');
  assert.equal((await get(`ask/chat?id=${chat}`)).turns.length, 4);
  assert.equal((await post('ask/send', { chat: 99999, text: 'x' })).status, 404); assert.equal((await post('ask/send', { chat, text: ' ' })).status, 400); assert.equal((await post('ask/send', { chat, text: 'x', model: 'other' })).status, 400);
});

test('a chat the other box has forgotten carries on from what is kept here', async () => {
  await t.db.q("UPDATE mine.ask_chats SET session = 'deadbeef-0000-4000-8000-000000000000' WHERE id = $1", [chat]);
  const e = await send({ chat, text: 'What did I ask first?' });
  assert.equal(e.at(-1).type, 'done'); assert.ok(!e.some((x) => x.type === 'error'));
  const c = calls().at(-1); assert.ok(!c.args.includes('--resume')); assert.match(c.input, /When is sailing\?[\s\S]*Bring the bag[\s\S]*What did I ask first/);
});

test('asking again replaces the last answer', async () => {
  const was = (await get(`ask/chat?id=${chat}`)).turns, n = calls().length;
  const e = await send({ chat, again: true, model: 'quick' }); assert.equal(e.at(-1).type, 'done');
  const now = (await get(`ask/chat?id=${chat}`)).turns; assert.equal(now.length, was.length); assert.notEqual(now.at(-1).id, was.at(-1).id); assert.equal(now.at(-2).id, was.at(-2).id);
  assert.equal(calls().length, n + 1); assert.equal(calls().at(-1).input.match(/What did I ask first/g).length, 1);
});

test('closing the tab does not lose the answer, and another device can watch it arrive', async () => {
  fs.rmSync(path.join(dir, 'go'), { force: true });
  const gone = new AbortController(), r = await post('ask/send', { text: 'PAUSE please' }, gone.signal), rd = r.body.getReader(), first = JSON.parse(Buffer.from((await rd.read()).value).toString().split('\n')[0]);
  await until(async () => (await get(`ask/chat?id=${first.chat}`)).turns[1]?.text === 'First part.', 'the first part');
  gone.abort(); await rd.read().catch(() => {});
  const mid = await get(`ask/chat?id=${first.chat}`); assert.equal(mid.turns[1].state, 'writing'); assert.equal((await get('ask')).chats.find((c) => c.id === first.chat).writing, true);
  assert.equal((await post('ask/send', { chat: first.chat, text: 'more' })).status, 409);
  const watch = fetch(`${base}/api/ask/follow?chat=${first.chat}`, { headers: { cookie } }).then(lines); await new Promise((x) => setTimeout(x, 100));
  fs.writeFileSync(path.join(dir, 'go'), '');
  const seen = await watch; assert.equal(said(seen), 'First part.\n\nSailing is on **Saturday**.\n\nBring the bag.'); assert.equal(seen.at(-1).type, 'done');
  const end = await get(`ask/chat?id=${first.chat}`); assert.equal(end.turns[1].state, 'done'); assert.match(end.turns[1].text, /Bring the bag/);
  assert.equal((await lines(await fetch(`${base}/api/ask/follow?chat=${first.chat}`, { headers: { cookie } }))).at(-1).type, 'done', 'nothing left to watch');
});

test('Stop keeps what was said so far', async () => {
  const r = await post('ask/send', { text: 'SLOW one' }), rd = r.body.getReader(), first = JSON.parse(Buffer.from((await rd.read()).value).toString().split('\n')[0]); (async () => { while (!(await rd.read()).done); })();
  await until(async () => (await get(`ask/chat?id=${first.chat}`)).turns[1]?.text, 'some text');
  const pid = calls().at(-1).pid; await post('ask/stop', { chat: first.chat });
  const c = await until(async () => { const x = await get(`ask/chat?id=${first.chat}`); return x.turns[1].state !== 'writing' && x; }, 'it to stop');
  assert.equal(c.turns[1].state, 'stopped'); assert.equal(c.turns[1].text, 'Half of '); await until(() => !alive(pid), 'Claude to stop');
});

test('a failure says why, and a bridge that is off keeps nothing', async () => {
  const e = await send({ text: 'LIMIT' }); assert.equal(e.at(-1).type, 'error'); assert.match(e.at(-1).error, /limit.*resets at 3pm\./i);
  const c = await get(`ask/chat?id=${e[0].chat}`); assert.equal(c.turns[1].state, 'failed'); assert.match(c.turns[1].error, /limit/i);
  const n = (await get('ask')).chats.length;
  await post('ask/settings', { address: 'http://127.0.0.1:9', token: TOKEN });
  const r = await post('ask/send', { text: 'anyone there?' }); assert.equal(r.status, 502); assert.match((await r.json()).error, /not answering/i);
  const a = await get('ask?check=1'); assert.equal(a.connected, false); assert.equal(a.chats.length, n);
  await post('ask/settings', { address: url, token: TOKEN });
});

test('an answer cut off by a restart is not left writing for ever', async () => {
  const [{ id }] = await t.db.q("INSERT INTO mine.ask_chats (title) VALUES ('Old') RETURNING id"); await t.db.q("INSERT INTO mine.ask_turns (chat_id, role, text, state) VALUES ($1, 'me', 'q', 'done'), ($1, 'it', 'half', 'writing')", [id]);
  assert.equal((await get(`ask/chat?id=${id}`)).turns[1].state, 'stopped'); assert.equal((await get('ask')).chats.find((c) => c.id === id).writing, false);
});

test('rename, search and delete, all with undo', async () => {
  const title = async () => (await get('ask')).chats.find((c) => c.id === chat)?.title;
  const r = await (await post('ask/rename', { id: chat, title: '  Boat plans ' })).json(); assert.equal(await title(), 'Boat plans');
  await post('undo', { id: r.id }); assert.equal(await title(), 'When is sailing?');
  assert.equal((await post('ask/rename', { id: chat, title: ' ' })).status, 400);
  const found = (await get('ask/search?q=' + encodeURIComponent('the BAG'))).chats; assert.ok(found.some((c) => c.id === chat && /bag/i.test(c.snippet))); assert.deepEqual((await get('ask/search?q=100%25_zzz')).chats, []);
  const d = await (await post('ask/delete', { id: chat })).json(); assert.equal(await title(), undefined);
  assert.equal((await fetch(`${base}/api/ask/chat?id=${chat}`, { headers: { cookie } })).status, 404); assert.ok(!(await get('ask/search?q=bag')).chats.some((c) => c.id === chat));
  await post('undo', { id: d.id }); assert.equal(await title(), 'When is sailing?');
});

test('starting questions come from their own people, and the assistant cannot read its old answers as facts', async () => {
  const A = '+64215550101', at = (d) => new Date(Date.now() - d * 864e5).toISOString();
  await t.store.putRecords([{ source: 'contacts', kind: 'contact', id: 'a', payload: { name: 'Ann Doe', phones: [A] } }, ...Array.from({ length: 8 }, (_, i) => ({ source: 'imessage', kind: 'message', id: 'm' + i, payload: { chat: A, chat_id: A, mine: i % 2 === 0, text: 'hi ' + i, at: at(i) } }))]); await app.people.match();
  const { starters } = await get('ask/starters'); assert.ok(starters.some((s) => /Ann/.test(s)), JSON.stringify(starters)); assert.ok(starters.length <= 6);
  assert.deepEqual(await t.db.q("SELECT table_name FROM information_schema.views WHERE table_schema = 'life' AND view_definition LIKE '%ask_%'"), []);
});

test('turning it off forgets the address and token', async () => {
  assert.equal((await (await post('ask/settings', { off: true })).json()).set, false);
  assert.equal((await get('ask')).set, false); assert.deepEqual(await t.db.q("SELECT * FROM core.settings WHERE key = 'ask'"), []);
});

test('a chat about the web gets a search and nothing of the owner\u2019s, for as long as it lasts', async () => {
  await post('ask/settings', { address: url, token: TOKEN }); await post('ask/options', { about: 'My secret project is Heron.', length: 'short' });
  const first = await send({ text: 'Who won the cup?', web: true }), chat = first[0].chat; assert.equal(first[0].web, true); assert.equal(first.at(-1).type, 'done'); await send({ chat, text: 'And the year before?' });
  for (const c of calls().slice(-2)) {
    assert.equal(c.args[c.args.indexOf('--tools') + 1], 'WebSearch'); assert.equal(c.args[c.args.indexOf('--allowedTools') + 1], 'WebSearch'); assert.deepEqual(c.mcp, { mcpServers: {} }); assert.match(c.args[c.args.indexOf('--settings') + 1], /WebFetch/); assert.ok(!c.args[c.args.indexOf('--settings') + 1].includes('WebSearch'));
    assert.ok(!/Heron|Pat|life_|"do":/.test(c.input + c.system), c.input);
  }
  const own = await send({ text: 'What is mine?' }); assert.equal(own[0].web, false); const c = calls().at(-1); assert.match(c.input, /Heron/); assert.match(c.input, /very short/); 
  await send({ chat: own[0].chat, text: 'Search the web', web: true }); assert.ok(calls().at(-1).mcp.mcpServers.life, 'a chat about their life stays one');
});

test('a chat about their life can search the web too, until that is switched off, and can never open a page', async () => {
  const at = (c, k) => c.args[c.args.indexOf(k) + 1], deny = (c) => JSON.parse(at(c, '--settings')).permissions.deny;
  const first = await send({ text: 'What is on near me?' }), on = calls().at(-1);
  assert.equal(at(on, '--tools'), 'WebSearch'); assert.equal(at(on, '--allowedTools'), 'mcp__life__life_search,mcp__life__life_day,WebSearch'); assert.ok(on.mcp.mcpServers.life);
  assert.ok(!deny(on).includes('WebSearch')); for (const k of ['WebFetch', 'Read', 'Bash', 'Agent']) assert.ok(deny(on).includes(k), k);
  assert.match(on.system, /search the web/i); assert.match(on.system, /never the name of a private person/i); assert.match(on.system, /You are called Pat/);
  assert.ok((await get('ask/options')).kinds.includes('web')); await post('ask/options', { off: ['web'] }); await send({ chat: first[0].chat, text: 'And now?' });
  const off = calls().at(-1); assert.equal(at(off, '--tools'), ''); assert.equal(at(off, '--allowedTools'), 'mcp__life__life_search,mcp__life__life_day'); assert.ok(deny(off).includes('WebSearch')); assert.match(off.system, /cannot search the web/i);
  const web = await send({ text: 'Who won?', web: true }); assert.equal(web[0].web, true); assert.deepEqual(calls().at(-1).mcp, { mcpServers: {} }, 'a web chat still works, and still sees nothing'); await post('ask/options', { off: [] });
});

test('a phrase is answered without the assistant, which hears of it with the next question, and can be asked instead', async () => {
  const n = calls().length, first = await send({ text: 'When is the boat out?', model: 'fast' }), chat = first[0].chat; assert.equal(calls().at(-1).args[calls().at(-1).args.indexOf('--model') + 1], 'haiku');
  const quick = await send({ chat, text: 'phrases' }); assert.equal(quick[0].instant, true); assert.match(said(quick), /without Claude/); assert.equal(calls().length, n + 1, 'nobody was asked');
  await send({ chat, text: 'And what was that list?' }); const c = calls().at(-1); assert.ok(c.args.includes('--resume')); assert.match(c.input, /They asked: phrases[\s\S]*without Claude/); assert.ok(!c.input.includes('When is the boat out'), 'it has that already');
  await send({ chat, text: 'And now?' }); assert.ok(!calls().at(-1).input.includes('without Claude'), 'it is told once');
  await send({ chat, text: 'phrases' }); const again = await send({ chat, again: true }); assert.equal(again[0].instant, undefined); assert.match(calls().at(-1).input, /phrases$/); assert.equal((await get(`ask/chat?id=${chat}`)).turns.at(-1).model, 'quick');
  const web = await send({ text: 'phrases', web: true }); assert.equal(web[0].instant, undefined, 'a chat about the web has none');
});
