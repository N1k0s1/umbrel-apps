import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { emailKeys, phoneKey } from '../src/keys.js';
import { normalise } from '../src/normalise.js';
import { makePeople } from '../src/people.js';
import { MIGRATIONS } from '../src/schema.js';
import { setup } from './helper.js';

let t, people, edits, n = 0;
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); people = makePeople(t.db, edits); });
afterEach(() => t.done());

const rec = (source, kind, payload, account = 'a') => ({ source, account, kind, id: payload.id || `r${++n}`, payload });
const card = (name, o = {}, source = 'contacts') => rec(source, 'contact', { name, ...o });
const text = (source, chat_id, chat, mine, at = '2026-12-01T00:00:00Z', o = {}) => rec(source, 'message', { chat, chat_id, from: mine ? null : chat, mine, text: 'hello', at, ...o });
const mail = (from, to, o = {}) => rec('gmail', 'email', { from, to, subject: 'Subject', text: 'Body', date: '2026-12-02T00:00:00Z', thread: 't1', labels: ['INBOX'], ...o });
const load = async (...records) => { await t.store.putRecords(records); return people.match(); };
const names = async (o) => (await people.list({ show: 'all', ...o })).people.map((p) => p.name).sort();
const byName = async (name) => (await people.list({ show: 'all' })).people.find((p) => p.name === name);

test('numbers and addresses are reduced to one form', () => {
  assert.equal(phoneKey('021 555 0101', '64'), 'phone:+64215550101');
  assert.equal(phoneKey('+64 21 555 0101', '64'), 'phone:+64215550101');
  assert.equal(phoneKey('0061 412 555 010', '64'), 'phone:+61412555010');
  assert.equal(phoneKey('(212) 555-0101', '1'), 'phone:+12125550101');
  assert.equal(phoneKey('3141', '64'), null);
  assert.deepEqual(emailKeys('"Doe, Ann" <Ann@Example.com>, bob@example.com'), [{ key: 'email:ann@example.com', name: 'Doe, Ann' }, { key: 'email:bob@example.com', name: null }]);
});

test('one person across contacts, texts, WhatsApp and email', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'], emails: ['ann@example.com'], birthday: '2008-03-04' }), text('imessage', '+64215550101', 'Ann Doe', false), text('whatsapp', '64215550101@s.whatsapp.net', 'Ann', true, '2026-12-03T00:00:00Z'), mail('Ann Doe <ann@example.com>', 'me@example.com'));
  assert.deepEqual(await names(), ['Ann Doe']);
  const p = await people.get((await byName('Ann Doe')).id);
  assert.equal(p.birthday, '2008-03-04');
  assert.equal(new Date(p.last_at).toISOString(), '2026-12-03T00:00:00.000Z');
  assert.deepEqual([p.messages, p.emails], [2, 1]);
});

test('a birthday without a year, which Apple writes as 1604, has no year', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'], birthday: '1604-09-22' }));
  const p = await byName('Ann Doe');
  assert.equal(p.birthday, '--09-22');
  assert.equal((await people.get(p.id)).birthday, '--09-22');
  assert.equal((await t.db.q('SELECT birthday FROM life.people'))[0].birthday, '--09-22');
});

test('matching again changes nothing', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), card('Ann Doe', { emails: ['ann@example.com'] }, 'personal-os'), text('imessage', '+64215550101', 'Ann Doe', true));
  const count = async () => (await t.db.q('SELECT (SELECT count(*) FROM mine.people) p, (SELECT count(*) FROM mine.identities) i, (SELECT count(*) FROM mine.matches) m'))[0];
  const before = await count(); await people.match();
  assert.deepEqual(await count(), before);
});

test('two people sharing a home number stay two people', async () => {
  await load(card('Ann Doe', { phones: ['09 555 0100'] }), card('Bob Doe', { phones: ['09 555 0100'] }));
  assert.deepEqual(await names(), ['Ann Doe', 'Bob Doe']);
});

test('a short name on one card and a full name on another are the same person when the address matches', async () => {
  await load(card('Sam', { phones: ['021 555 0102'], emails: ['sam@example.com'] }), card('Sam Smith', { emails: ['sam@example.com'] }, 'personal-os'));
  assert.deepEqual(await names(), ['Sam Smith']);
});

test('a matching name alone is only suggested', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), text('instagram', 'inbox/anndoe_1', 'Ann Doe', false), text('instagram', 'inbox/anndoe_1', 'Ann Doe', true, undefined, { from: 'Me' }));
  assert.deepEqual(await names(), ['Ann Doe', 'Ann Doe']);
  const [m] = await people.matches();
  assert.equal(m.reason, 'Same name');
  await people.decide(m.id, true);
  assert.deepEqual(await names(), ['Ann Doe']);
  assert.equal((await people.matches()).length, 0);
});

test('saying two people are different is remembered', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), card('Ann Doe', { phones: ['021 555 0199'] }));
  await people.decide((await people.matches())[0].id, false);
  await people.match();
  assert.equal((await people.matches()).length, 0);
  assert.equal((await names()).length, 2);
});

test('group chats, strangers and robots do not become people', async () => {
  await load(text('imessage', 'chat123', 'Crew', true), text('whatsapp', '120363@g.us', 'Crew', true), text('imessage', '+64215550177', '+64215550177', false),
    mail('no-reply@shop.example', 'me@example.com'), mail('Shop <news@shop.example>', 'me@example.com'), mail('Me <me@example.com>', 'no-reply@shop.example', { sent: true }));
  assert.deepEqual(await names(), []);
});

test('Discord channels and threads are not people, and ones already added are taken off', async () => {
  const dm = text('discord', '77', 'annie', true), room = text('discord', '88', 'Our Server #sponsors > Big Shop', true), hall = text('discord', '99', 'Our Server #general', true);
  await load(dm, room, hall);
  assert.deepEqual(await names(), ['annie']);
  // As an older version left them: one untouched, one the owner has written a note on.
  for (const [chat, name] of [['88', 'Our Server #sponsors > Big Shop'], ['99', 'Our Server #general']]) {
    const [{ id }] = await t.db.q('INSERT INTO mine.people (auto_name) VALUES ($1) RETURNING id', [name]);
    await t.db.q('INSERT INTO mine.identities (key, person_id) VALUES ($1, $2)', [`chat:discord:${chat}`, id]);
    await t.db.q("INSERT INTO life.links (raw_id, key, name, at, kind, source, mine) SELECT id, $1, $2, now(), 'message', 'discord', true FROM core.raw WHERE payload->>'chat_id' = $3", [`chat:discord:${chat}`, name, chat]);
    if (chat === '99') await people.addNote(id, 'Keep this');
  }
  await t.db.pool.query(MIGRATIONS.find((m) => /Channels and threads on Discord/.test(m))); await people.match();
  assert.deepEqual(await names(), ['Our Server #general', 'annie']);
});

test('part of life is guessed from the accounts, and can be chosen instead', async () => {
  const at = (area, i) => ({ ...text('imessage', '+64215550101', 'Ann Doe', i % 2 === 0, `2026-12-01T00:0${i}:00Z`), area });
  await load(card('Ann Doe', { phones: ['021 555 0101'], company: 'Acme' }), card('Bo Poe', { phones: ['021 555 0102'], company: 'acme' }), ...[0, 1, 2, 3].map((i) => at('work', i)), at('personal', 5));
  const ann = async () => (await people.list({ show: 'all', q: 'ann' })).people[0];
  assert.deepEqual([(await ann()).areas, (await ann()).guessed, (await ann()).phone], [['work'], true, '+64215550101']);
  assert.deepEqual(await names({ area: 'work' }), ['Ann Doe']);
  const { id } = await people.group([(await ann()).id, (await byName('Bo Poe')).id], { area: 'personal' });
  assert.deepEqual([(await ann()).areas, (await ann()).guessed], [['work', 'personal'], false]);
  assert.deepEqual(await names({ area: 'personal' }), ['Ann Doe', 'Bo Poe']);
  await people.undo(id);
  assert.equal((await ann()).guessed, true);
  await people.group([(await ann()).id, (await byName('Bo Poe')).id], { tag: 'Crew' });
  assert.deepEqual(await names({ tag: 'Crew' }), ['Ann Doe', 'Bo Poe']);
  await people.group([(await ann()).id], { tag: 'crew' });
  assert.deepEqual((await ann()).tags, ['Crew']);
  await people.group([(await ann()).id], { tag: 'Crew', on: false });
  assert.deepEqual(await names({ tag: 'Crew' }), ['Bo Poe']);
  const l = await people.list({ company: 'ACME' });
  assert.deepEqual(l.companies.map((c) => [c.company.toLowerCase(), c.n]), [['acme', 2]]);
  assert.deepEqual(l.areas.map((a) => a.id).sort(), ['personal', 'work']);
  await assert.rejects(people.group([], { tag: 'x' }), /some people/);
  await assert.rejects(people.group([1], {}), /group/);
});

test('one-use addresses and unnamed group chats are not people, and old ones are cleared', async () => {
  const junk = ['x1c3c480vk264vxrq54b7kllniypmlut1ldjl-me=example.com@bf05x.mail.example', '1b4v5cpoabr2pdzolbmbqbl62xedk5wvzaya2e35@unsubscribe2.mail.example', '1a773cb1-eb0c-4dd8-ab33-23de3850b003+60@mail.example', 'leave-fd541570-fe1b@mail.example', 'someone@unsubscribe.mail.example'];
  const real = ['bartholomew.featherstonehaugh-wilkinson@example.com', 'annedoe1998@example.com', 'team@parsefirst.example'];
  await load(...[...junk, ...real].map((to, i) => mail('Me <me@example.com>', to, { sent: true, thread: `s${i}` })), text('linkedin', 'g1', 'Ann Doe, Me Myself,Bo Poe', true), text('instagram', 'g2', 'Ann, Bo and Cy', true), text('linkedin', 'g3', 'Dee Roe, PhD', true));
  assert.deepEqual(await names(), ['Dee Roe, PhD', ...real].sort());
  const add = async (name, key) => { const [{ id }] = await t.db.q('INSERT INTO mine.people (auto_name) VALUES ($1) RETURNING id', [name]); await t.db.q('INSERT INTO mine.identities (key, person_id) VALUES ($1, $2)', [key, id]); return id; };
  await add(junk[0], 'email:' + junk[0]); await add('Ann, Bo and Cy', 'chat:instagram:g2'); const kept = await add('Ann Doe,Bo Poe', 'chat:linkedin:g9'); await people.addNote(kept, 'Keep');
  await people.match();
  assert.deepEqual(await names(), ['Ann Doe,Bo Poe', 'Dee Roe, PhD', ...real].sort());
});

test('a first name with an initial, or with the same birthday, is suggested, and only when it is clear', async () => {
  await load(card('Kyle Bendix', { phones: ['021 555 0101'] }), card('Kyle B', { emails: ['kb@example.com'] }), card('Rick', { phones: ['021 555 0103'], birthday: '1604-09-22' }), card('Rick Noon', { emails: ['rn@example.com'], birthday: '2008-09-22' }), card('Sam T', { emails: ['st@example.com'] }), card('Sam Tane', { emails: ['a@example.com'] }), card('Sam Toe', { emails: ['b@example.com'] }));
  assert.deepEqual((await people.matches()).map((m) => [[m.a_name, m.b_name].sort().join(' + '), m.reason]).sort(), [['Kyle B + Kyle Bendix', 'Same first name and initial'], ['Rick + Rick Noon', 'Same first name and birthday']]);
});

test('someone I email becomes a person, and I do not', async () => {
  await load(mail('Me <me@example.com>', 'Cat Poe <cat@example.com>', { sent: true }), mail('cat@example.com', 'me@example.com'));
  assert.deepEqual(await names(), ['Cat Poe']);
});

test('merging keeps both histories, and undo puts them back', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), card('Annie D', { emails: ['annie@example.com'] }), text('imessage', '+64215550101', 'Ann Doe', true), mail('annie@example.com', 'me@example.com'));
  const a = (await byName('Ann Doe')).id, b = (await byName('Annie D')).id;
  await people.addNote(b, 'Met sailing');
  const { id: change } = await people.merge(a, b);
  assert.deepEqual(await names(), ['Ann Doe']);
  const p = await people.get(a);
  assert.deepEqual([p.messages, p.emails, p.notes.length], [1, 1, 1]);
  await people.match();
  assert.deepEqual(await names(), ['Ann Doe'], 'a later match does not split them');
  await people.undo(change);
  assert.deepEqual(await names(), ['Ann Doe', 'Annie D']);
  assert.equal((await people.get(b)).notes.length, 1);
});

test('an address moved off a person stays off', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'], emails: ['old@example.com'] }), mail('old@example.com', 'me@example.com'));
  const id = (await byName('Ann Doe')).id;
  const wrong = (await people.get(id)).identities.find((i) => i.key === 'email:old@example.com');
  await people.moveIdentity(wrong.id, null);
  await people.match();
  const p = await people.get(id);
  assert.ok(!p.identities.some((i) => i.key === 'email:old@example.com'));
  assert.equal(p.emails, 0);
});

test('my edits beat what is collected later', async () => {
  const c = card('Ann Doe', { id: 'c1', phones: ['021 555 0101'], birthday: '2008-03-04' });
  await load(c);
  const id = (await byName('Ann Doe')).id;
  await people.change(id, { name: 'Annie', birthday: '--03-05', tags: ['sailing', ' sailing '], favourite: true });
  await load({ ...c, payload: { ...c.payload, name: 'Ann Doe-Smith' } });
  const p = await people.get(id);
  assert.deepEqual([p.name, p.birthday, p.tags, p.favourite], ['Annie', '--03-05', ['sailing'], true]);
  await people.change(id, { name: '' });
  assert.equal((await people.get(id)).name, 'Ann Doe-Smith', 'clearing my name goes back to the collected one');
});

test('people survive a rebuild and keep their links', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), text('imessage', '+64215550101', 'Ann Doe', true));
  const id = (await byName('Ann Doe')).id;
  await t.store.rebuild(); await people.match();
  assert.equal((await people.get(id)).messages, 1);
});

test('the timeline has emails one by one and messages one line a day', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'], emails: ['ann@example.com'] }),
    text('imessage', '+64215550101', 'Ann Doe', true, '2026-12-05T00:00:00Z'), text('imessage', '+64215550101', 'Ann Doe', false, '2026-12-05T01:00:00Z', { text: 'latest' }), text('imessage', '+64215550101', 'Ann Doe', false, '2026-12-08T01:00:00Z'),
    mail('ann@example.com', 'me@example.com', { subject: 'First' }), mail('ann@example.com', 'me@example.com', { subject: 'Second', date: '2026-12-06T00:00:00Z' }));
  const id = (await byName('Ann Doe')).id;
  const all = await people.timeline(id);
  assert.deepEqual(all.entries.map((e) => [e.kind, e.count, e.title]), [['message', 1, 'Ann Doe'], ['email', 1, 'Second'], ['message', 2, 'Ann Doe'], ['email', 1, 'First']]);
  assert.equal(all.entries[2].snippet, 'latest');
  assert.deepEqual((await people.timeline(id, { kind: 'email' })).entries.map((e) => e.title), ['Second', 'First']);
  const page = await people.timeline(id, { limit: 2 });
  assert.equal(page.entries.length, 2);
  assert.deepEqual((await people.timeline(id, { limit: 2, offset: page.next })).entries.map((e) => e.title), ['Ann Doe', 'First']);
});

test('an email opens as its whole conversation, and a day of messages as a chat', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'], emails: ['ann@example.com'] }), mail('ann@example.com', 'me@example.com', { text: 'Question?' }), mail('me@example.com', 'ann@example.com', { sent: true, text: 'Answer.', date: '2026-12-03T00:00:00Z' }),
    text('imessage', '+64215550101', 'Ann Doe', false), text('imessage', '+64215550101', 'Ann Doe', true, '2026-12-01T00:01:00Z'));
  const { entries } = await people.timeline((await byName('Ann Doe')).id);
  const mailEntry = entries.find((e) => e.kind === 'email'), chat = entries.find((e) => e.kind === 'message');
  assert.deepEqual((await people.thread(mailEntry.ref)).map((m) => m.body), ['Question?', 'Answer.']);
  assert.deepEqual((await people.chat(chat.ref)).messages.map((m) => m.mine), [false, true]);
});

test('the list searches, filters by tag, and hides people never spoken to', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), card('Bob Roe', { phones: ['021 555 0102'] }), text('imessage', '+64215550101', 'Ann Doe', true));
  assert.deepEqual((await people.list({})).people.map((p) => p.name), ['Ann Doe']);
  assert.deepEqual(await names({ q: 'roe' }), ['Bob Roe']);
  await people.change((await byName('Bob Roe')).id, { tags: ['school'] });
  assert.deepEqual(await names({ tag: 'school' }), ['Bob Roe']);
  assert.deepEqual((await people.list({})).people.map((p) => p.name).sort(), ['Ann Doe', 'Bob Roe'], 'someone I have edited always shows');
});

test('notes, details and relationships can be added, changed and removed', async () => {
  const a = await people.add('Ann Doe'), b = await people.add('Bob Roe');
  const note = await people.addNote(a, 'Likes tea');
  await people.changeNote(note, 'Likes coffee');
  const f = await people.setField(a, null, 'Boat', 'Starling');
  await people.relate(a, b, 'Brother');
  let p = await people.get(a);
  assert.deepEqual([p.notes[0].body, p.fields[0].value, p.relationships[0].name, p.relationships[0].type], ['Likes coffee', 'Starling', 'Bob Roe', 'Brother']);
  assert.equal((await people.get(b)).relationships[0].name, 'Ann Doe');
  await people.changeNote(note, null); await people.setField(a, f, 'Boat', '');
  p = await people.get(a);
  assert.deepEqual([p.notes, p.fields], [[], []]);
});

test('Henry can read people through the read-only role, but not deleted or merged ones', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'] }), card('Annie D', { emails: ['annie@example.com'] }), text('imessage', '+64215550101', 'Ann Doe', true));
  await people.merge((await byName('Ann Doe')).id, (await byName('Annie D')).id);
  const { rows } = await t.queries.sql('SELECT name, last_at FROM life.people');
  assert.deepEqual(rows.map((r) => r.name), ['Ann Doe']); assert.ok(rows[0].last_at);
});

test('a mass email links only its sender', () => {
  const to = Array.from({ length: 30 }, (_, i) => `p${i}@example.com`).join(', ');
  const links = normalise({ id: 1, source: 'gmail', account: '', area: 'personal', kind: 'email', payload: { from: 'x@example.com', to, date: '2026-12-01T00:00:00Z' } }).filter(([tb]) => tb === 'links');
  assert.deepEqual(links.map(([, r]) => r.key), ['email:x@example.com']);
});

const day = 86_400_000, ahead = (d) => new Date(Date.now() + d * day).toISOString();
const event = (id, d, o = {}) => rec('calendar', 'event', { id, summary: 'Catch up', start: { dateTime: ahead(d) }, end: { dateTime: ahead(d + 0.04) }, attendees: [{ email: 'ann@example.com' }], ...o });
const repeat = (id, from, to, step) => { const out = []; for (let d = from; d <= to; d += step) out.push(event(`${id}_${ahead(d).slice(0, 19).replace(/[-:]/g, '')}Z`, d, { summary: 'Weekly plan' })); return out; };

test('a repeating event is one entry that says how often, not one for every week', async () => {
  await load(card('Ann Doe', { emails: ['ann@example.com'] }), ...repeat('series1', -21, 400, 7));
  const { entries, coming } = await people.timeline((await byName('Ann Doe')).id);
  assert.deepEqual(entries.map((e) => [e.title, e.repeats, e.count]), [['Weekly plan', 'Every week', 4]]);
  assert.deepEqual(coming.map((e) => [e.title, e.repeats]), [['Weekly plan', 'Every week']]);
  assert.ok(new Date(coming[0].at) > new Date() && new Date(coming[0].at) < new Date(ahead(8)), 'only the next one');
});

test('how often is worked out from the gaps, and one changed occurrence stays with its series', async () => {
  await load(card('Ann Doe', { emails: ['ann@example.com'] }), ...repeat('daily', -3, -1, 1), ...repeat('fortnight_R20260101T000000', -40, -12, 14), ...repeat('odd', -30, -8, 11));
  const { entries } = await people.timeline((await byName('Ann Doe')).id);
  assert.deepEqual(entries.map((e) => e.repeats), ['Every day', 'Repeats', 'Every two weeks']);
});

test('what is coming up is kept apart, and only looks two months ahead', async () => {
  await load(card('Ann Doe', { emails: ['ann@example.com'] }), event('soon', 10, { summary: 'Dinner' }), event('far', 300, { summary: 'Next year' }), event('past', -5, { summary: 'Lunch' }));
  const id = (await byName('Ann Doe')).id, { entries, coming } = await people.timeline(id);
  assert.deepEqual([entries.map((e) => e.title), coming.map((e) => e.title)], [['Lunch'], ['Dinner']]);
  assert.deepEqual((await people.timeline(id, { kind: 'email' })).coming, []);
  assert.deepEqual((await people.timeline(id, { offset: 1 })).coming, []);
});

test('a calendar entry is not being in touch', async () => {
  await load(card('Ann Doe', { phones: ['021 555 0101'], emails: ['ann@example.com'] }), text('imessage', '+64215550101', 'Ann Doe', true, '2026-12-01T00:00:00Z'), event('e1', -1));
  const p = await people.get((await byName('Ann Doe')).id);
  assert.deepEqual([p.last_source, p.meetings], ['imessage', 1]);
});

test('saying someone is me takes them off the list, and can be undone', async () => {
  await load(card('Old Me', { emails: ['old@example.com'] }), mail('old@example.com', 'x@example.com'));
  const id = (await byName('Old Me')).id, { id: change } = await people.change(id, { is_me: true });
  await people.match();
  assert.deepEqual(await names(), []);
  assert.deepEqual(await names({ show: 'hidden' }), ['Old Me']);
  assert.equal((await t.queries.sql('SELECT * FROM life.people')).rows.length, 0);
  await people.undo(change);
  assert.deepEqual(await names(), ['Old Me']);
});

test('several people merge in one go, and one undo brings them all back', async () => {
  await load(card('Ann Doe', { emails: ['ann@example.com'] }), card('Annie', { phones: ['021 555 0101'] }), card('A Doe-Smith', { emails: ['ads@example.com'] }));
  const before = await names(), [a, b, c] = await Promise.all(['Ann Doe', 'Annie', 'A Doe-Smith'].map(byName));
  await people.addNote(c.id, 'Met sailing');
  const { id } = await people.merge(a.id, [b.id, c.id, c.id]);
  assert.deepEqual(await names(), ['Ann Doe']); const one = await people.get(a.id);
  assert.equal(one.identities.length, 3); assert.equal(one.notes.length, 1);
  await people.undo(id); assert.deepEqual(await names(), before); assert.equal((await people.get(c.id)).notes.length, 1);
  assert.throws(() => people.merge(a.id, []), /up to ten/);
  await assert.rejects(people.merge(a.id, [b.id, a.id]), /different/); assert.deepEqual(await names(), before, 'a merge that fails changes nothing');
});
