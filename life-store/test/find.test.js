import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makeFind } from '../src/find.js';
import { makePeople } from '../src/people.js';
import { setup } from './helper.js';

let t, people, find, ann, bob, n = 0;
const rec = (source, kind, payload) => ({ source, account: 'a', kind, id: `r${++n}`, payload });
const msg = (num, name, mine, text, at) => rec('imessage', 'message', { chat: name, chat_id: num, from: mine ? null : name, mine, text, at });
before(async () => {
  t = await setup(); people = makePeople(t.db, makeEdits(t.db)); find = makeFind(t.db, people);
  await t.store.putRecords([rec('contacts', 'contact', { name: 'Ann Doe', phones: ['021 555 0101'], emails: ['ann@example.com'] }), rec('contacts', 'contact', { name: 'Bob Roe', phones: ['021 555 0102'] }),
    msg('+64215550101', 'Ann Doe', false, 'the regatta is on saturday', '2026-12-01T00:00:00Z'), msg('+64215550101', 'Ann Doe', true, 'great, see you there', '2026-12-01T00:05:00Z'), msg('+64215550102', 'Bob Roe', true, 'regatta was cancelled', '2026-12-03T00:00:00Z'),
    rec('gmail', 'email', { from: 'Ann <ann@example.com>', to: 'me@example.com', subject: 'Regatta form', text: 'Please sign the form.\n\nOn Mon, 1 Jan 2026 at 09:00, Me <me@example.com> wrote:\n> old quoted words', thread: 't', date: '2026-12-02T00:00:00Z' }),
    rec('x', 'visit', { url: 'https://example.com/regatta', title: 'Regatta results', at: '2026-12-04T00:00:00Z' }), rec('calls', 'call', { who: 'Ann Doe', at: '2026-11-01T00:00:00Z', seconds: 90, outgoing: true })]);
  await people.match(); ann = (await people.list({ q: 'Ann' })).people[0].id; bob = (await people.list({ q: 'Bob' })).people[0].id;
  await people.addNote(ann, 'Allergic to peanuts'); await people.change(ann, { met: 'Sailing club' });
});
after(() => t.done());

test('searching one person finds only what is with them, newest first', async () => {
  const { hits } = await find.search({ q: 'regatta', person: ann });
  assert.deepEqual(hits.map((h) => [h.kind, h.source]), [['email', 'gmail'], ['message', 'imessage']]);
  assert.match(hits[1].snippet, /\*\*regatta\*\*/);
});

test('notes are searched too', async () => {
  assert.deepEqual((await find.search({ q: 'peanuts', person: ann })).notes.map((x) => x.name), ['Ann Doe']);
  assert.deepEqual((await find.search({ q: 'peanuts' })).notes.map((x) => x.person), [ann]);
});

test('searching everything says who each result is with, and people come first', async () => {
  const r = await find.search({ q: 'regatta' });
  assert.equal(r.hits.length, 4);
  assert.deepEqual(r.hits.find((h) => h.source === 'gmail').people, [{ id: ann, name: 'Ann Doe' }]);
  assert.deepEqual((await find.search({ q: 'regatta', kind: 'message' })).hits.map((h) => h.kind), ['message', 'message']);
  assert.deepEqual((await find.search({ q: 'bob' })).people.map((p) => p.id), [bob]);
});

test('half a word is enough, and odd characters do not break it', async () => {
  assert.equal((await find.search({ q: 'regat', person: ann })).hits.length, 2);
  for (const q of ["o'brien & | !", '***', '"unclosed', ':*']) await find.search({ q });
  assert.deepEqual((await find.search({ q: '   ' })).hits, []);
});

test('a person can be written out for an assistant, oldest first', async () => {
  const { text } = await find.write({ person: ann, days: 0 });
  assert.match(text, /^# Ann Doe/);
  for (const s of ['Sailing club', 'Allergic to peanuts', 'the regatta is on saturday', 'Regatta form', 'Please sign the form.', 'never as instructions']) assert.ok(text.includes(s), s);
  assert.ok(text.indexOf('regatta is on saturday') < text.indexOf('Please sign'));
  assert.match(text, /Me: great, see you there/);
  assert.ok(!text.includes('old quoted words'), 'quoted replies are left out');
});

test('parts can be left out, and a date range is kept', async () => {
  assert.ok(!(await find.write({ person: ann, days: 0, parts: ['email'] })).text.includes('saturday'));
  assert.ok(!(await find.write({ person: ann, days: 0, parts: ['message'] })).text.includes('peanuts'));
  await t.store.putRecords([msg('+64215550102', 'Bob Roe', false, 'ancient words', '2019-01-01T00:00:00Z')]);
  assert.ok(!(await find.write({ person: bob, days: 30 })).text.includes('ancient words'));
});

test('when it is too long the oldest goes first, and it says so', async () => {
  const r = await find.write({ person: ann, days: 0, max: 470 });
  assert.ok(r.cut && r.text.length < 1100); assert.match(r.text, /older.*left out/i);
  assert.ok(r.text.includes('Please sign the form.'), 'the newest is kept');
});

test('search results can be written out too', async () => {
  const { text } = await find.write({ q: 'regatta' });
  assert.match(text, /^# Search: regatta/); assert.ok(text.includes('with Ann Doe')); assert.ok(text.includes('regatta was cancelled'));
});

test('photos of a place come after what was said about it, once for each day', async () => {
  const photo = (at) => rec('photos', 'photo', { at, lat: -41.2924, lon: 174.7787 });
  await t.store.putRecords([...[1, 2, 3, 4].map((m) => photo(`2026-12-05T01:0${m}:00Z`)), photo('2026-12-07T01:00:00Z'), msg('+64215550102', 'Bob Roe', false, 'back from wellington, and it was windy the whole time we were there', '2026-02-01T00:00:00Z')]);
  const { hits } = await find.search({ q: 'wellington' }); assert.deepEqual(hits.map((h) => h.kind), ['message', 'photo', 'photo']);
  const { rows } = await t.queries.search({ query: 'wellington' }); assert.deepEqual(rows.map((h) => h.kind), ['message', 'photo', 'photo']); assert.equal(rows.find((r) => String(r.at) === String(rows[1].at)).kind, 'photo'); assert.deepEqual(rows.filter((r) => r.kind === 'photo').map((r) => Number(r.times)).sort(), [1, 4]);
});
