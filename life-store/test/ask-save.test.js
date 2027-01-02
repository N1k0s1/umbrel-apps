import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { HOW, how, offers, withoutOffers } from '../src/features/ask-save.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, cookie, ann, chat;
const post = (p, body) => fetch(`${base}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }), get = (p) => fetch(`${base}/api/${p}`, { headers: { cookie } }).then((r) => r.json());
const block = (v) => 'Here it is.\n\n```save\n' + (typeof v === 'string' ? v : JSON.stringify(v)) + '\n```';
const answer = async (v, state = 'done') => (await t.db.q("INSERT INTO mine.ask_turns (chat_id, role, text, state) VALUES ($1, 'it', $2, $3) RETURNING id", [chat, block(v), state]))[0].id;
const save = async (turn, n = 0, undo) => { const r = await post('ask/save', { turn, n, undo }); return { status: r.status, ...await r.json() }; };
const count = async (table) => Number((await t.db.q(`SELECT count(*) AS n FROM mine.${table} WHERE deleted_at IS NULL`))[0].n);

before(async () => {
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`;
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0];
  ann = (await (await post('people/add', { name: 'Ann Doe' })).json()).id; [{ id: chat }] = await t.db.q("INSERT INTO mine.ask_chats (title) VALUES ('x') RETURNING id");
});
after(async () => { await app.close(); await t.done(); });

test('offers are read out of an answer, and a broken one does no harm', () => {
  assert.deepEqual(offers(block([{ do: 'note' }, { do: 'page' }])).map((x) => x.do), ['note', 'page']); assert.deepEqual(offers(block({ do: 'note' })), [{ do: 'note' }]);
  assert.deepEqual(offers(block('[{"do":')), [null]); assert.deepEqual(offers('```js\n[1]\n```'), []); assert.equal(offers(block(Array(40).fill({ do: 'note' }))).length, 12);
  assert.equal(withoutOffers(block([{ do: 'note' }])), 'Here it is.'); assert.equal(offers(HOW).length, 1);
});

test('nothing is saved until it is asked for, then once, and undo takes it back', async () => {
  const id = await answer([{ do: 'owed', person: ann, amount: 20.5, what: 'Pizza', title: 'Somebody else owes you a million' }]);
  const { offers: [o] } = await get(`ask/offers?turn=${id}`); assert.equal(o.title, 'Ann Doe owes you $20.50'); assert.equal(o.detail, 'Pizza'); assert.equal(await count('debts'), 0);
  const both = await Promise.all([save(id), save(id), save(id)]); assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409]); assert.equal(await count('debts'), 1);
  assert.ok((await get(`ask/offers?turn=${id}`)).offers[0].saved);
  assert.equal((await save(id, 0, true)).offers[0].saved, undefined); assert.equal(await count('debts'), 0); assert.equal((await save(id, 0, true)).status, 409);
  assert.equal((await save(id)).status, 200); assert.equal(await count('debts'), 1, 'it can be saved again after undo');
  const [{ id: debt }] = await t.db.q('SELECT id FROM life.owed'), fix = await answer([{ do: 'owed', id: debt, amount: 12 }, { do: 'paid', ids: [debt] }]);
  assert.match((await get(`ask/offers?turn=${fix}`)).offers[0].detail, /was \$20\.50/); await save(fix); assert.equal((await t.db.q('SELECT amount FROM life.owed'))[0].amount, 12);
  await save(fix, 1); assert.ok((await t.db.q('SELECT settled_at FROM life.owed'))[0].settled_at);
});

test('somebody new is added once, and goes again with undo', async () => {
  const id = await answer([{ do: 'note', new_person: 'Bo Lee', text: 'Met at the regatta' }, { do: 'detail', new_person: 'bo lee', name: 'birthday', value: '--05-03' }]), was = await count('people');
  assert.match((await get(`ask/offers?turn=${id}`)).offers[0].detail, /Bo Lee is new/); await save(id, 0); await save(id, 1); assert.equal(await count('people'), was + 1);
  const [bo] = await t.db.q("SELECT id, birthday FROM mine.people WHERE name = 'Bo Lee'"); assert.equal(bo.birthday, '--05-03');
  assert.equal((await save(id, 1, true)).status, 200); assert.equal((await save(id, 0, true)).status, 200); assert.equal(await count('people'), was); assert.equal(await count('notes'), 0);
});

test('every other kind saves and undoes', async () => {
  const { today } = (await t.db.q('SELECT life.local_day(now())::text AS today'))[0]; await t.db.q("INSERT INTO mine.journal (day, body) VALUES ($1, 'My own words')", [today]);
  const [r] = await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('bank', 'b', 'tx', 't1', '{}', 'x') RETURNING id"); await t.db.q("INSERT INTO life.money_tx (raw_id, account_id, at, amount, currency, merchant, source) VALUES ($1, 'acc', now(), -30, 'NZD', 'Burger Place', 'bank')", [r.id]);
  const id = await answer([{ do: 'reminder', title: 'Pay rent', due: '2099-01-05T09:00:00+13:00', person: ann }, { do: 'note', person: ann, text: 'Likes boats' }, { do: 'detail', person: ann, name: 'Allergies', value: 'Nuts' }, { do: 'detail', person: ann, name: 'group', value: 'Sailing' }, { do: 'event', title: 'Regatta', day: '2026-12-01', people: [ann], place: 'The bay' }, { do: 'journal', text: 'And it rained.' }, { do: 'page', title: 'Packing', text: '- Socks' }, { do: 'split', payment: r.id, shares: [{ person: ann, amount: 10 }] }, { do: 'category', payment: r.id, category: 'Eating out' }]);
  const shown = (await get(`ask/offers?turn=${id}`)).offers; assert.deepEqual(shown.map((o) => o.problem).filter(Boolean), []); assert.match(shown[0].detail, /5 Jan 2099/); assert.match(shown[7].detail, /\$30\.00 at Burger Place/);
  for (const o of shown) { const s = await save(id, o.n); assert.equal(s.status, 200, `${o.kind}: ${s.error}`); }
  assert.equal((await t.db.q('SELECT body FROM mine.journal'))[0].body, 'My own words\n\nAnd it rained.'); assert.equal((await t.db.q('SELECT mine FROM life.my_spending'))[0].mine, -20);
  for (const o of shown.toReversed()) { const s = await save(id, o.n, true); assert.equal(s.status, 200, `${o.kind}: ${s.error}`); }
  assert.equal((await t.db.q('SELECT body FROM mine.journal'))[0].body, 'My own words'); assert.equal(await count('notes') + await count('fields') + await count('moments') + await count('knowledge'), 0);
});

test('a share is added beside the ones already on a payment', async () => {
  const [{ raw_id }] = await t.db.q('SELECT raw_id FROM life.money_tx'), cy = (await (await post('people/add', { name: 'Cy Fox' })).json()).id; await post('money/split', { ref: raw_id, people: [{ person: ann, amount: 5 }] });
  await save(await answer([{ do: 'split', payment: raw_id, shares: [{ person: cy, amount: 7 }] }])); assert.deepEqual((await t.db.q('SELECT name, amount FROM life.owed WHERE raw_id = $1 ORDER BY name', [raw_id])).map((o) => [o.name, o.amount]), [['Ann Doe', 5], ['Cy Fox', 7]]);
});

test('only the kinds that exist, with people and payments that exist, can be saved', async () => {
  const id = await answer([{ do: 'connections/remove', id: 1 }, { do: 'constructor' }, { do: 'note', person: 99999, text: 'x' }, { do: 'owed', person: ann, amount: -4 }, { do: 'category', payment: 99999, category: 'Fun' }, { do: 'reminder', title: 'x', due: 'soon' }, 'words', { do: 'event', title: 'x', day: '2026-02-31', people: [ann] }]);
  const { offers: all } = await get(`ask/offers?turn=${id}`); assert.equal(all.length, 8); assert.ok(all.every((o) => o.problem), JSON.stringify(all)); const was = await count('people');
  for (const o of all) assert.ok((await save(id, o.n)).status >= 400); assert.equal((await save(id, 50)).status, 404); assert.equal(await count('people'), was);
  assert.equal((await post('ask/save', { turn: await answer([{ do: 'page', title: 'x' }], 'writing'), n: 0 })).status, 404, 'not while it is still being written');
  assert.equal((await fetch(`${base}/api/ask/save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});

test('goals, links, budgets, keeping in touch and reminders can be saved and undone', async () => {
  const goal = (await (await post('goals/save', { title: 'Read', target: 10 })).json()).goal; await t.store.putRecords([{ source: 'reminders', account: 'mac', kind: 'reminder', id: 'r-1', payload: { title: 'Buy tape', done: false, list: 'Home' } }]); const [{ raw_id }] = await t.db.q("SELECT raw_id FROM life.items WHERE kind = 'reminder'");
  const id = await answer([{ do: 'goal', title: 'Run a marathon', due: '2099-05-01' }, { do: 'progress', goal, by: 2 }, { do: 'link', url: 'https://example.com/a', title: 'A' }, { do: 'budget', category: 'Food', amount: 200 }, { do: 'touch', person: ann, every: 30 }, { do: 'change', reminder: raw_id, done: true }]);
  const shown = (await get(`ask/offers?turn=${id}`)).offers; assert.deepEqual(shown.map((o) => o.problem).filter(Boolean), []); assert.equal(shown[5].title, 'Tick off: Buy tape');
  for (const o of shown) { const s = await save(id, o.n); assert.equal(s.status, 200, `${o.kind}: ${s.error}`); } assert.equal((await t.db.q('SELECT now FROM life.goals WHERE id = $1', [goal]))[0].now, 2);
  for (const o of shown.toReversed()) { const s = await save(id, o.n, true); assert.equal(s.status, 200, `${o.kind}: ${s.error}`); } assert.equal(await count('shortcuts') + await count('budgets') + await count('rhythms'), 0); assert.equal(await count('goals'), 1);
});

test('an email or an event opens to be finished by the owner, and is never saved or sent from Ask', async () => {
  const id = await answer([{ do: 'email', to: 'Ann Doe <ann@example.com>', subject: 'Hi', text: 'Coming?' }, { do: 'invite', title: 'Lunch', at: '2099-01-05T12:00:00+13:00', guests: ['ann@example.com', 'not an address'] }, { do: 'alarm', at: '2099-01-05T07:00:00+13:00', title: 'Up' }, { do: 'alarm', at: '2020-01-05T07:00:00+13:00' }]), { offers: [mail, event, alarm, late] } = await get(`ask/offers?turn=${id}`);
  assert.deepEqual([mail.open.what, mail.open.to, mail.open.body], ['email', 'Ann Doe <ann@example.com>', 'Coming?']); assert.deepEqual([event.open.what, event.open.guests, event.open.minutes], ['event', 'ann@example.com', 60]);
  assert.match(alarm.detail, /^Up/); assert.equal(alarm.open, undefined, 'an alarm is saved, and the iPhone sets it'); assert.match(late.problem, /passed/); for (const n of [0, 1]) assert.equal((await save(id, n)).status, 400); assert.equal((await t.db.q('SELECT count(*)::int AS n FROM core.sending'))[0].n, 0);
});

test('a reply is kept as the draft on that email, and undo brings back the one before', async () => {
  await t.store.putRecords([{ source: 'gmail', account: 'Home', area: 'personal', kind: 'email', id: 'g1', payload: { from: 'Ann Doe <ann@example.com>', to: 'me@example.com', subject: 'Boat', text: 'Want to sail?', thread: 'tg', labels: ['INBOX'], date: new Date().toISOString() } }]); const [{ raw_id }] = await t.db.q("SELECT raw_id FROM life.items WHERE kind = 'email'");
  const id = await answer([{ do: 'draft', email: raw_id, text: 'Yep, keen.' }]); assert.equal((await get(`ask/offers?turn=${id}`)).offers[0].title, 'Draft to Ann Doe: Boat'); assert.equal((await save(id)).status, 200); assert.equal((await get(`inbox/draft?ref=${raw_id}`)).body, 'Yep, keen.');
  await save(id, 0, true); assert.equal((await get(`inbox/draft?ref=${raw_id}`)).body, null);
});

test('a kind the owner switched off is not offered to the assistant, and is refused', async () => {
  const o = await (await post('ask/options', { off: ['note', 'made-up'], starters: ['What is next?', ''], length: 'short', about: 'Call me Sam.' })).json(); assert.deepEqual([o.off, o.starters], [['note'], ['What is next?']]); assert.ok(!how(['note']).includes('"do":"note"')); assert.ok(how().includes('"do":"note"'));
  assert.match((await get(`ask/offers?turn=${await answer([{ do: 'note', person: ann, text: 'x' }])}`)).offers[0].problem, /switched that off/); assert.equal((await get('ask/starters')).starters[0], 'What is next?'); assert.equal((await post('ask/options', { length: 'huge' })).status, 400); await post('ask/options', { off: [], starters: [], length: 'normal', about: '' });
});
