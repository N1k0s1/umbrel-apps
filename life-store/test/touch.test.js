import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makePeople } from '../src/people.js';
import { makeTouch } from '../src/touch.js';
import { setup } from './helper.js';

let t, people, edits, touch, n = 0;
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); people = makePeople(t.db, edits); touch = makeTouch(t.db, edits); });
afterEach(() => t.done());

const ago = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const card = (name, phone, email) => ({ source: 'contacts', kind: 'contact', id: name, payload: { name, phones: phone ? [phone] : [], emails: email ? [email] : [] } });
const say = (phone, d, mine) => ({ source: 'imessage', kind: 'message', id: `t${++n}`, payload: { chat_id: phone, mine, text: 'hi', at: ago(d) } });
/** Both sides write on each of these days. */
const talk = (phone, ...days) => days.flatMap((d) => [say(phone, d, true), say(phone, d, false)]);
const load = async (...r) => { await t.store.putRecords(r.flat()); await people.match(); };
const idOf = async (name) => (await people.list({ show: 'all' })).people.find((p) => p.name === name).id;
const A = '+64215550101', B = '+64215550102', C = '+64215550103';
const every = (from, step, count) => Array.from({ length: count }, (_, i) => from + i * step);

test('due comes from the last real contact, with nothing to record', async () => {
  await load(card('Ann Doe', A), card('Bo Doe', B), talk(A, 20), talk(B, 3));
  await touch.set(await idOf('Ann Doe'), 14); await touch.set(await idOf('Bo Doe'), 14);
  let l = await touch.list();
  assert.deepEqual(l.people.map((p) => [p.name, p.every, p.due]), [['Ann Doe', 14, true], ['Bo Doe', 14, false]]);
  await load(say(A, 0.01, true));
  l = await touch.list();
  assert.deepEqual(l.people.map((p) => p.due), [false, false]);
});

test('someone never spoken to is due one round after they were added', async () => {
  const id = await people.add('Cy Doe');
  await touch.set(id, 7);
  assert.equal((await touch.list()).people[0].due, false);
  await t.db.q("UPDATE mine.rhythms SET created_at = now() - interval '8 days'");
  assert.equal((await touch.list()).people[0].due, true);
});

test('snooze hides it until then, and changing the rhythm clears it', async () => {
  await load(card('Ann Doe', A), talk(A, 50));
  const id = await idOf('Ann Doe');
  await assert.rejects(touch.snooze(id, ago(-5)), /Choose how often/);
  await touch.set(id, 30);
  await touch.snooze(id, ago(-5));
  assert.equal((await touch.list()).people[0].due, false);
  await assert.rejects(touch.snooze(id, ago(1)), /later than now/);
  await touch.set(id, 14);
  assert.equal((await touch.list()).people[0].due, true);
});

test('suggests people who went quiet, then people talked to often', async () => {
  await load(card('Quiet Doe', A), card('Often Doe', B), card('Rare Doe', C), talk(A, ...every(60, 5, 12)), talk(B, ...every(0.1, 5, 12)), talk(C, 5, 9));
  const { suggestions: s } = await touch.list();
  assert.deepEqual(s.map((p) => [p.name, p.why, p.every]), [['Quiet Doe', 'quiet', 14], ['Often Doe', 'often', 14]]);
});

test('does not suggest unnamed numbers, one-sided chats or people only emailed', async () => {
  const mail = (from, to, d, sent) => ({ source: 'gmail', kind: 'email', id: `m${++n}`, payload: { from, to, subject: 's', text: 'b', thread: `t${n}`, labels: [], date: ago(d), sent } });
  await load(card('Shop', B), card('Mail Doe', null, 'mail@example.com'), talk(A, ...every(1, 3, 12)), every(1, 3, 12).map((d) => say(B, d, false)),
    every(1, 3, 12).flatMap((d) => [mail('mail@example.com', 'me@example.com', d, false), mail('me@example.com', 'mail@example.com', d, true)]));
  assert.deepEqual((await touch.list()).suggestions, []);
});

test('a favourite is suggested even if they rarely talk', async () => {
  await load(card('Ann Doe', A), talk(A, 100));
  await people.change(await idOf('Ann Doe'), { favourite: true });
  assert.deepEqual((await touch.list()).suggestions.map((p) => [p.name, p.why, p.every]), [['Ann Doe', 'favourite', 90]]);
});

test('never stops the suggestion, clearing brings it back, and both undo', async () => {
  await load(card('Ann Doe', A), talk(A, ...every(1, 3, 12)));
  const id = await idOf('Ann Doe'), names = async () => { const l = await touch.list(); return [l.people.map((p) => p.name), l.suggestions.map((p) => p.name)]; };
  const { id: change } = await touch.set(id, 'never');
  assert.deepEqual(await names(), [[], []]);
  await edits.undo(change);
  assert.deepEqual(await names(), [[], ['Ann Doe']]);
  await touch.set(id, 7);
  assert.deepEqual(await names(), [['Ann Doe'], []]);
  const cleared = await touch.set(id, null);
  assert.deepEqual(await names(), [[], ['Ann Doe']]);
  await edits.undo(cleared.id);
  assert.deepEqual(await names(), [['Ann Doe'], []]);
});

test('hidden people leave the board, and a merge keeps one rhythm', async () => {
  const [a, b, c] = [await people.add('Ann Doe'), await people.add('Annie Doe'), await people.add('Cy Doe')];
  await touch.set(b, 30); await touch.set(c, 7);
  await people.change(c, { hidden: true });
  const { id } = await people.merge(a, b);
  assert.deepEqual((await touch.list()).people.map((p) => [p.id, p.every]), [[a, 30]]);
  await people.undo(id);
  assert.deepEqual((await touch.list()).people.map((p) => p.id), [b]);
  await touch.set(a, 7);
  await people.merge(a, b);
  assert.deepEqual((await touch.list()).people.map((p) => [p.id, p.every]), [[a, 7]]);
});

test('nonsense is refused', async () => {
  const id = await people.add('Ann Doe');
  await assert.rejects(touch.set(id, 3), /how often/i);
  await assert.rejects(touch.set(999, 7), /Nobody/);
  await assert.rejects(touch.set(id, null), /Nothing/);
});
