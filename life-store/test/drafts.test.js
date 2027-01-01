import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { safeLinks } from '../src/features/drafts.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, cookie, n = 0, round = 0; // a job that was handed out stays taken for a while, so each test has conversations of its own
const post = async (p, body) => { const r = await fetch(`${base}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }), j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; }, get = (p) => fetch(`${base}/api/${p}`, { headers: { cookie } }).then((r) => r.json());
const mail = (account, thread, text, { from = 'Ann Lee <ann@example.com>', to = 'me@example.com', subject = 'The plan', labels = ['INBOX'], hours = 2, sent = false } = {}) => ({ source: 'gmail', account, area: account.toLowerCase(), kind: 'email', id: `m${++n}`, payload: { from, to, subject, text, thread: `${round}${thread}`, labels, sent, date: new Date(Date.now() - hours * 36e5).toISOString(), message_id: `<${n}@example.com>` } });
const put = async (...rows) => { await t.store.putRecords(rows); }, refOf = async (thread) => (await t.db.q("SELECT raw_id FROM life.items WHERE meta->>'thread' = $1 ORDER BY at DESC LIMIT 1", [`${round}${thread}`]))[0].raw_id;
const next = async () => { const j = await post('ai/next', { only: 'drafts' }); return j.id ? j : null; }, done = (j, draft, more = {}) => post('ai/done', { id: j.id, result: { answer: true, draft, note: '', ...more } });
const drain = async () => { const all = []; for (let j; (j = await next());) { all.push(j); await done(j, 'Hey Ann,\n\nYep.\n\nSam'); } return all; };

before(async () => {
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`;
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0];
  for (const label of ['Personal', 'Work']) await t.db.q("INSERT INTO core.connections (source, label, area) VALUES ('gmail', $1, $2)", [label, label.toLowerCase()]);
});
beforeEach(async () => { round++; await t.db.q('DELETE FROM core.drafts'); await t.db.q("DELETE FROM core.settings WHERE key = 'drafts'"); await t.db.q("DELETE FROM core.raw"); await t.db.q('DELETE FROM life.items'); });
after(async () => { await app.close(); await t.done(); });
const on = (more = {}) => post('inbox/drafts', { on: true, accounts: [{ name: 'Personal', voice: 'home' }, { name: 'Work', voice: 'work', wish: 'Always offer a call.' }], ...more });

test('nothing is drafted until it is switched on', async () => { await put(mail('Personal', 'a', 'Are you coming on Saturday?')); assert.equal(await next(), null); await on(); assert.ok(await next()); });

test('each email in the main list gets one draft, in the voice of its account', async () => {
  await on(); await put(mail('Personal', 'a', 'Are you coming on Saturday?'), mail('Work', 'b', 'Can we meet?', { subject: 'Meeting', hours: 1 }), mail('Work', 'c', 'Sale!', { labels: ['INBOX', 'CATEGORY_PROMOTIONS'] }), mail('Work', 'd', 'Done.', { labels: [] }), mail('Personal', 'e', 'Old', { hours: 24 * 9 }), mail('Personal', 'f', 'Thanks!', { sent: true, from: 'me@example.com', to: 'ann@example.com', labels: ['INBOX', 'SENT'] }));
  const jobs = await drain(); assert.deepEqual(jobs.map((j) => j.voice), ['work', 'home']); assert.match(jobs[0].prompt, /Always offer a call/); assert.ok(!jobs[1].prompt.includes('Always offer')); assert.equal(await next(), null, 'once each');
  const list = (await get('inbox?view=drafts')).threads; assert.deepEqual(list.map((x) => x.title), ['Meeting', 'The plan']); assert.ok(list.every((x) => x.draft)); const d = await get(`inbox/draft?ref=${await refOf('a')}`); assert.equal(d.state, 'ready'); assert.match(d.body, /Yep/); assert.equal(d.voice, 'home');
  const f = await get('inbox/accounts'); assert.deepEqual(f.drafts.sort((a, b) => a.account.localeCompare(b.account)), [{ account: 'Personal', n: 1 }, { account: 'Work', n: 1 }]);
});

test('what the writer sees of other accounts is nothing, and of the calendar only when', async () => {
  await on(); const soon = new Date(Date.now() + 864e5);
  await put(mail('Work', 'w0', 'The work secret is blue.', { sent: true, from: 'me@example.com', to: 'ann@example.com', hours: 90, labels: ['SENT'] }), mail('Personal', 'p0', 'See you there, mate.', { sent: true, from: 'me@example.com', to: 'ann@example.com', hours: 80, labels: ['SENT'] }), mail('Personal', 'a', 'Free tomorrow?'), { source: 'calendar', account: 'Work', area: 'work', kind: 'event', id: 'c1', payload: { calendar: 'c', summary: 'Doctor about the knee', start: { dateTime: soon.toISOString() }, end: { dateTime: new Date(+soon + 36e5).toISOString() } } });
  const j = await next(); assert.ok(!/work secret|knee|Doctor/.test(j.prompt), j.prompt); assert.match(j.prompt, /WHEN THE OWNER IS BUSY/); assert.match(j.prompt, /Free tomorrow\?/);
});

test('machines, and words to leave alone, are never sent to a model', async () => {
  await on({ leave: 'safeguarding, custody' }); await put(mail('Personal', 'r', 'Your code', { from: 'Shop <no-reply@shop.example>' }), mail('Work', 's', 'A Safeguarding matter came up.')); assert.equal(await next(), null);
  assert.match((await get(`inbox/draft?ref=${await refOf('s')}`)).note, /mentions safeguarding/); assert.match((await get(`inbox/draft?ref=${await refOf('r')}`)).note, /machine/);
});

test('no reply wanted is kept as that, and a newer email is looked at again', async () => {
  await on(); await put(mail('Personal', 'a', 'Just so you know.')); const j = await next(); await done(j, '', { answer: false, note: 'Only telling you.' }); const d = await get(`inbox/draft?ref=${await refOf('a')}`); assert.deepEqual([d.state, d.note, d.body], ['none', 'Only telling you.', null]);
  await put(mail('Personal', 'a', 'Actually, can you come?', { hours: 0.1 })); assert.equal((await get(`inbox/draft?ref=${await refOf('a')}`)).state, null, 'the old answer does not show under the new email'); assert.match((await next()).prompt, /Actually, can you come/);
});

test('asked for again with a wish, which works when it is switched off too', async () => {
  await put(mail('Personal', 'a', 'Are you coming on Saturday?')); const ref = await refOf('a'), w = await post('inbox/draft/write', { ref, wish: 'Say no, kindly' }); assert.equal(w.writing, true);
  const j = await next(); assert.match(j.prompt, /Say no, kindly/); await done(j, 'Hey Ann, sorry, I can\u2019t.'); const d = await get(`inbox/draft?ref=${ref}`); assert.deepEqual([d.state, d.writing], ['ready', false]); assert.equal(await next(), null);
  await post('inbox/draft/write', { ref, wish: 'Shorter' }); const k = await next(); assert.match(k.prompt, /draft they want changed:\nHey Ann, sorry/); await done(k, 'Sorry, no.');
  await post('inbox/draft/bin', { ref }); assert.equal((await get(`inbox/draft?ref=${ref}`)).body, null); await on(); assert.equal(await next(), null, 'binned stays binned');
});

test('a draft is made safe to show: no dashes, and no address from nowhere', async () => {
  await on(); await put(mail('Personal', 'a', 'The form is at https://form.example/x')); await done(await next(), 'Done \u2014 I used https://form.example/x. Also see https://evil.example/steal?x=1'); assert.equal((await get(`inbox/draft?ref=${await refOf('a')}`)).body, 'Done, I used https://form.example/x. Also see [link]');
  assert.equal(safeLinks('www.bad.example.', 'x'), '[link]');
});

test('settings are checked', async () => {
  for (const bad of [{ accounts: [{ name: 'Nobody' }] }, { accounts: [{ name: 'Work', voice: '../../etc' }] }]) assert.notEqual((await fetch(`${base}/api/inbox/drafts`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(bad) })).status, 200);
  assert.deepEqual((await on({ days: 99 })).accounts.map((a) => [a.name, a.voice]), [['Personal', 'home'], ['Work', 'work']]); assert.equal((await get('inbox/drafts')).days, 30);
});

test('an email passed on is read with what was passed on, and an answer without what it quotes', async () => {
  await on(); await put(mail('Personal', 'a', 'Sent from my iPhone\n\nBegin forwarded message:\n\nFrom: Bo <bo@example.com>\nDate: 1 May\n\nThe list has nine architects on it.')); const j = await next(); assert.match(j.prompt, /nine architects/); await done(j, 'Thanks.');
  await put(mail('Personal', 'b', 'Yes, that all sounds right to me, and I will bring the tape and the signs along on the day.\n\nOn Mon, 4 May, Me wrote:\n> an old thing')); assert.ok(!(await next()).prompt.includes('an old thing'));
});

test('once it is answered, a draft is no longer counted or listed', async () => {
  await on(); await put(mail('Personal', 'a', 'Are you coming on Saturday?')); await done(await next(), 'Yep.'); assert.equal((await get('inbox?view=drafts')).threads.length, 1);
  await put(mail('Personal', 'a', 'Yes I am.', { sent: true, from: 'me@example.com', to: 'ann@example.com', hours: 0.1, labels: ['SENT'] })); assert.equal((await get('inbox?view=drafts')).threads.length, 0); assert.deepEqual((await get('inbox/accounts')).drafts, []);
});
