import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makePeople } from '../src/people.js';
import { makeReplies } from '../src/replies.js';
import { setup } from './helper.js';

let t, people, replies, edits, n = 0;
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); people = makePeople(t.db, edits); replies = makeReplies(t.db, edits); });
afterEach(() => t.done());
const ago = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const mail = (thread, from, to, d, o = {}, account = 'a', area = 'personal') => ({ source: 'gmail', account, area, kind: 'email', id: `m${++n}`, payload: { from, to, subject: `About ${thread}`, text: 'Can you make it?', thread, labels: ['INBOX'], date: ago(d), ...o } });
const ann = { source: 'contacts', kind: 'contact', id: 'c1', payload: { name: 'Ann Doe', emails: ['ann@example.com'] } };
const load = async (...r) => { await t.store.putRecords([ann, ...r]); await people.match(); };
const A = 'Ann <ann@example.com>', ME = 'Me <me@example.com>';
const titles = async (o) => (await replies.list(o)).threads.map((x) => x.title);

test('a thread waits when they wrote last, and not once I have answered', async () => {
  await load(mail('open', A, ME, 3), mail('answered', A, ME, 5), mail('answered', ME, A, 4, { sent: true }), mail('back', ME, A, 6, { sent: true }), mail('back', A, ME, 2, { labels: ['INBOX', 'UNREAD'] }));
  const { threads } = await replies.list();
  assert.deepEqual(threads.map((x) => [x.title, x.unread, x.name]), [['About back', true, 'Ann Doe'], ['About open', false, 'Ann Doe']]);
});

test('strangers, robots, promotions, big lists and binned mail do not wait', async () => {
  const crowd = Array.from({ length: 14 }, (_, i) => `p${i}@example.com`).join(', ');
  await load(mail('stranger', 'x@shop.example', ME, 1), mail('robot', 'no-reply@example.com', ME, 1), mail('promo', A, ME, 1, { labels: ['INBOX', 'CATEGORY_PROMOTIONS'] }), mail('list', A, crowd, 1), mail('bin', A, ME, 1, { labels: ['TRASH'] }), mail('old', A, ME, 200));
  assert.deepEqual(await titles(), []);
});

test('someone I have written to counts even without a contact card', async () => {
  await load(mail('first', ME, 'Bo <bo@example.com>', 9, { sent: true }), mail('second', 'Bo <bo@example.com>', ME, 1));
  assert.deepEqual(await titles(), ['About second']);
});

test('answering from another account counts', async () => {
  await load(mail('k1', A, 'work@example.com', 3, { subject: 'Venue' }, 'b'), mail('p9', ME, A, 2, { subject: 'Re: Venue', sent: true }));
  assert.deepEqual(await titles(), []);
});

test('done stays done until they write again, and can be undone', async () => {
  await load(mail('open', A, ME, 3));
  const [x] = (await replies.list()).threads, { id } = await replies.mark(x.ref, 'done');
  assert.deepEqual(await titles(), []);
  await edits.undo(id);
  assert.deepEqual(await titles(), ['About open']);
  await replies.mark(x.ref, 'done');
  await load(mail('open', A, ME, 0.01));
  assert.deepEqual(await titles(), ['About open']);
});

test('snoozed threads come back on their day', async () => {
  await load(mail('open', A, ME, 3));
  const [x] = (await replies.list()).threads;
  await replies.mark(x.ref, 'snooze', new Date(Date.now() + 86_400_000).toISOString());
  assert.deepEqual(await titles(), []);
  await t.db.q("UPDATE mine.threads SET until = now() - interval '1 minute'");
  assert.deepEqual(await titles(), ['About open']);
  await assert.rejects(replies.mark(x.ref, 'snooze', ago(1)), /later than now/);
});

test('a sender can be left out for good', async () => {
  await load(mail('one', A, ME, 3), mail('two', A, ME, 2));
  await replies.never((await replies.list()).threads[0].ref);
  assert.deepEqual(await titles(), []);
});

test('it can be narrowed to one person or one part of life', async () => {
  await load(mail('home', A, ME, 3), mail('work', ME, 'Bo <bo@example.com>', 9, { sent: true }, 'b', 'work'), mail('work2', 'Bo <bo@example.com>', ME, 1, {}, 'b', 'work'));
  assert.deepEqual(await titles({ area: 'work' }), ['About work2']);
  assert.deepEqual(await titles({ person: (await people.list({ q: 'Ann' })).people[0].id }), ['About home']);
  assert.deepEqual((await replies.list({ area: 'work' })).areas, ['personal', 'work']);
});

test('automatic mail does not wait, but the same words from a person do', async () => {
  const robots = ['Accepted: Interview @ Sat 9 Jan', 'Declined: Lunch', 'Tentatively Accepted: Lunch', 'Cancelled event: Lunch @ Fri', 'Automatic reply: Venue', 'Out of office: back Monday', 'Enter your 6-digit code to finish logging in', 'Your verification code is 123456', 'Finish verifying your email address with us', 'Your Send It order confirmation (order abc123)', 'Thank you for your recent purchase from Shop', 'Appointment booked: Office hours'];
  const real = ['Invitation: Lunch @ Fri', 'Re: Your order confirmation', 'Can you accept the invite?', 'Code review for the app', 'Out of office space, can you help?', 'Invoice for December', 'Order of service for Saturday', 'Accepted students evening'];
  await load(...[...robots, ...real].map((subject, i) => mail(`s${i}`, A, ME, 1 + i / 100, { subject })));
  assert.deepEqual((await titles()).sort(), real.sort());
});
