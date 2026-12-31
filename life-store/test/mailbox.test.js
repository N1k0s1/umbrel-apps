import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { encrypt } from '../src/crypto.js';
import { addresses, compose } from '../src/features/mailbox.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

/** Google, made up. Everything the app asks of it is written down. */
const real = globalThis.fetch, G = { asked: [], mail: {}, scope: 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events', email: 'me@example.com', send: null };
const b64 = (s) => Buffer.from(s).toString('base64url'), letter = (id, thread, labelIds, { from = 'Ann Lee <ann@example.com>', to = 'me@example.com', subject = 'The plan', text = 'Are you coming on Saturday, and can you bring the bag?', at = Date.now() - 36e5 } = {}) => ({ id, threadId: thread, labelIds, internalDate: String(at), payload: { headers: [['From', from], ['To', to], ['Subject', subject], ['Message-ID', `<${id}@example.com>`]].map(([name, value]) => ({ name, value })), mimeType: 'text/plain', body: { data: b64(text) } } });
function google(url, o) {
  const u = new URL(url), body = o.body && !(o.body instanceof URLSearchParams) ? JSON.parse(o.body) : Object.fromEntries(o.body || []), path = u.pathname.replace('/gmail/v1/users/me', ''), m = (o.method || 'GET') + ' ' + path; G.asked.push([m, body, u.search]);
  if (u.host === 'oauth2.googleapis.com') return { access_token: body.code === 'other' ? 'other' : 'at', refresh_token: 'r2', expires_in: 3600, scope: G.scope };
  if (path === '/profile') return { emailAddress: o.headers.authorization === 'Bearer other' ? 'someone@else.example' : G.email };
  if (m === 'GET /labels') return { labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'L1', name: 'Sailing', type: 'user' }] };
  if (m === 'POST /labels') return { id: 'L2', name: body.name };
  if (m === 'POST /messages/send') { if (G.send) return G.send(); const t = body.threadId || 'tnew'; (G.mail[t] ||= []).push(letter('s1', t, ['SENT'], { from: 'Me <me@example.com>', to: 'ann@example.com', text: 'Yes, I will bring it along with me.', at: Date.now() })); return { id: 's1', threadId: t }; }
  const [, id, what] = path.match(/^\/threads\/([^/]+)(?:\/(\w+))?$/) || [];
  if (id && what) { for (const x of G.mail[id]) x.labelIds = what === 'trash' ? ['TRASH'] : [...new Set([...x.labelIds, ...(body.addLabelIds || [])])].filter((l) => !(body.removeLabelIds || []).includes(l)); return {}; }
  if (id) return { messages: G.mail[id] };
  if (path.endsWith('/calendarList')) return { items: [{ id: 'me@example.com', summary: 'Me', primary: true, backgroundColor: '#336699' }, { id: 'club', summary: 'Club' }] };
  if (/\/events$/.test(path)) return { id: 'ev1', status: 'confirmed', htmlLink: 'https://calendar.google.com/x', organizer: { self: true }, ...body, ...Object.fromEntries(['start', 'end'].filter((k) => body[k]?.dateTime).map((k) => [k, { ...body[k], dateTime: `${body[k].dateTime}+13:00` }])), attendees: [{ email: 'me@example.com', self: true, responseStatus: 'accepted' }, ...(body.attendees || [])] };
  if (/\/events\/ev1$/.test(path)) return o.method === 'DELETE' ? '' : { id: 'ev1', status: 'confirmed', summary: 'Lunch', start: { dateTime: '2027-02-02T12:00:00+13:00' }, end: { dateTime: '2027-02-02T13:00:00+13:00' }, ...body };
  throw new Error(`nobody asked for ${m}`);
}

let t, app, base, admin, cookie;
before(async () => {
  globalThis.fetch = async (url, o = {}) => { if (String(url).startsWith('http://127.0.0.1')) return real(url, o); let r = google(String(url), o); const status = r?.status_ || 200; if (r?.status_) r = r.body; return new Response(typeof r === 'string' ? r : JSON.stringify(r), { status, headers: { 'content-type': 'application/json' } }); };
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 'test'); cookie = (await real(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0];
  const secrets = (scope) => encrypt(t.config.encryptionKey, { client_id: 'c', client_secret: 's', refresh_token: 'r', scope });
  for (const [label, area, scope] of [['Personal', 'personal', G.scope], ['Work', 'work', 'https://www.googleapis.com/auth/gmail.readonly']]) { const [l] = await t.db.q("INSERT INTO core.logins (provider, label, secrets) VALUES ('google', $1, $2) RETURNING id", [label, secrets(scope)]); for (const s of ['gmail', 'calendar']) await t.db.q('INSERT INTO core.connections (source, label, area, login_id) VALUES ($1, $2, $3, $4)', [s, label, area, l.id]); }
  const mail = (id, account, thread, subject, labels, hours, more = {}) => ({ source: 'gmail', account, area: account.toLowerCase(), kind: 'email', id, payload: { from: 'Ann Lee <ann@example.com>', to: 'me@example.com', subject, text: 'Are you coming on Saturday?', thread, labels, date: new Date(Date.now() - hours * 36e5).toISOString(), message_id: `<${id}@example.com>`, ...more } });
  await t.store.putRecords([mail('m1', 'Personal', 't1', 'The plan', ['INBOX', 'UNREAD'], 5), mail('m2', 'Personal', 't1', 'Re: The plan', ['SENT'], 4, { sent: true, from: 'Me <me@example.com>' }), mail('m3', 'Work', 't2', 'Invoice', ['INBOX'], 3), mail('m4', 'Personal', 't3', 'Big sale', ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'], 1), mail('m5', 'Personal', 't4', 'Old thing', ['Sailing'], 90)]);
  G.mail.t1 = [letter('m1', 't1', ['INBOX', 'UNREAD']), letter('m2', 't1', ['SENT'])];
});
after(async () => { await app.close(); await t.done(); globalThis.fetch = real; });
beforeEach(() => { G.asked = []; G.send = null; });
const call = async (path, body, as = { cookie }) => { const r = await real(`${base}/api/${path}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', ...as } }); return [r.status, await r.json()]; };
const ok = async (...a) => { const [status, j] = await call(...a); assert.equal(status, 200, JSON.stringify(j)); return j; };
const titles = async (q = '') => (await ok(`inbox${q}`)).threads.map((x) => x.title), refOf = async (thread) => (await ok('inbox?view=all')).threads.find((x) => x.title.includes(thread)).ref;

test('one inbox for every account, or one at a time, without the noise', async () => {
  assert.deepEqual(await titles(), ['Invoice', 'Re: The plan'], 'conversations, by their newest email, with no promotions'); assert.deepEqual(await titles('?account=Work'), ['Invoice']); assert.deepEqual(await titles('?view=promotions'), ['Big sale']); assert.deepEqual(await titles('?view=sent'), ['Re: The plan']); assert.deepEqual(await titles('?label=Sailing'), ['Old thing']); assert.deepEqual(await titles('?q=invoice'), ['Invoice']);
  const [, plan] = (await ok('inbox')).threads; assert.deepEqual([plan.n, plan.unread, plan.account], [2, true, 'Personal']); assert.deepEqual((await ok('inbox/labels')).labels, [{ name: 'Sailing', n: 1 }]);
  const f = await ok('inbox/accounts'); assert.deepEqual(f.accounts.map((a) => [a.name, a.can.mail, a.unread]), [['Personal', true, 1], ['Work', false, 0]]); assert.ok(!JSON.stringify(f).includes('refresh'));
});

test('no token can send, sort or invite, only the owner signed in', async () => {
  const token = { authorization: `Bearer ${admin}` }; assert.equal((await call('inbox', null, token))[0], 200, 'reading is fine');
  for (const p of ['inbox/send', 'inbox/do', 'inbox/back', 'calendar/save', 'calendar/remove', 'calendar/answer', 'google/widen', 'google/finish']) assert.equal((await call(p, { account: 'Personal', to: 'a@example.com', body: 'x' }, token))[0], 403, p); assert.equal(G.asked.length, 0);
});

test('sorting goes to Gmail first, and then shows here', async () => {
  const ref = await refOf('The plan'); await ok('inbox/do', { ref, do: 'archive' }); assert.deepEqual(G.asked.find(([m]) => m === 'POST /threads/t1/modify')[1], { addLabelIds: [], removeLabelIds: ['INBOX'] }); assert.deepEqual(await titles('?account=Personal'), []);
  await ok('inbox/do', { ref: await refOf('The plan'), do: 'label', label: 'Sailing' }); assert.ok((await titles('?label=Sailing')).some((x) => x.includes('plan'))); await ok('inbox/do', { ref: await refOf('The plan'), do: 'label', label: 'New one' }); assert.ok(G.asked.some(([m, b]) => m === 'POST /labels' && b.name === 'New one'));
  assert.equal((await call('inbox/do', { ref: await refOf('Invoice'), do: 'archive' }))[0], 403, 'an account that was never widened stays read only'); assert.equal((await call('inbox/do', { ref: await refOf('The plan'), do: 'explode' }))[0], 400);
});

test('an email waits, can be taken back, and is sent once', async () => {
  const mail = { account: 'Personal', to: 'Ann Lee <ann@example.com>', subject: 'Hello', body: 'Kia ora\nSee you there' }, sends = () => G.asked.filter(([m]) => m === 'POST /messages/send');
  const a = await ok('inbox/send', mail); assert.equal(sends().length, 0); assert.equal((await ok('inbox/back', { id: a.sending })).mail.subject, 'Hello'); await app.mailbox.go(a.sending); assert.equal(sends().length, 0, 'taken back means it never goes'); assert.equal((await call('inbox/back', { id: a.sending }))[0], 409);
  const b = await ok('inbox/send', { ...mail, answers: await refOf('The plan'), subject: '' }); await Promise.all([app.mailbox.go(b.sending), app.mailbox.go(b.sending)]); assert.equal(sends().length, 1); const [, sent] = sends()[0], text = Buffer.from(sent.raw, 'base64url').toString();
  assert.equal(sent.threadId, 't1'); assert.match(text, /^To: "Ann Lee" <ann@example\.com>\r\n/); assert.match(text, /\r\nSubject: Re: The plan\r\n/); assert.match(text, /\r\nIn-Reply-To: <m\d@example\.com>\r\n/); assert.equal(Buffer.from(text.split('\r\n\r\n')[1], 'base64').toString(), 'Kia ora\r\nSee you there');
  assert.equal((await ok(`inbox/sending?id=${b.sending}`)).status, 'sent'); assert.ok((await titles('?view=sent')).length);
  for (const bad of [{ to: 'nobody' }, { to: '' }, { to: 'a@example.com', body: ' ', subject: '' }, { to: 'a@example.com', account: 'Work' }, { to: 'a@example.com', account: 'Nope' }]) assert.ok((await call('inbox/send', { ...mail, ...bad }))[0] >= 400, JSON.stringify(bad));
});

test('one that may have gone is never sent again by itself', async () => {
  const mail = { account: 'Personal', to: 'ann@example.com', subject: 'Once', body: 'Only once' };
  G.send = () => ({ status_: 500, body: { error: 'oops' } }); const a = await ok('inbox/send', mail); await app.mailbox.go(a.sending); assert.equal((await ok(`inbox/sending?id=${a.sending}`)).status, 'unsure'); G.send = null; await app.mailbox.catchUp(); assert.equal(G.asked.filter(([m]) => m === 'POST /messages/send').length, 1);
  G.send = () => ({ status_: 400, body: { error: 'no' } }); const b = await ok('inbox/send', mail); await app.mailbox.go(b.sending); assert.equal((await ok(`inbox/sending?id=${b.sending}`)).status, 'failed'); assert.equal((await ok('inbox/accounts')).sending.length, 2);
});

test('nothing typed can add a header', () => {
  const text = compose({ to: [{ name: '', address: 'a@example.com' }], subject: 'Hi\r\nBcc: spy@example.com', body: 'x' }); assert.ok(!/^Bcc:/m.test(text)); assert.match(text, /^Subject: Hi Bcc: spy@example\.com\r$/m);
  assert.deepEqual(addresses('"Lee, Ann" <ann@example.com>; bo@example.com, BO@example.com').list, [{ name: 'Lee, Ann', address: 'ann@example.com' }, { name: '', address: 'bo@example.com' }]); assert.equal(addresses('ann@example.com, what').bad, 'what'); assert.equal(addresses('a@example.com\r\nBcc: x@example.com').bad?.includes('Bcc'), true);
  assert.match(compose({ to: [{ name: 'Tāne', address: 'a@example.com' }], subject: 'Kia ora e Tāne', body: 'x' }), /Subject: =\?UTF-8\?B\?/);
});

test('allowing changes keeps to the same account', async () => {
  const w = await ok('google/widen', { name: 'Work' }); assert.match(w.url, /gmail\.modify/); assert.match(w.url, /calendar\.events/); assert.match(w.url, /login_hint=me%40example\.com/); const back = (code) => `http://127.0.0.1:8085/?state=${w.state}&code=${code}`;
  const [status, j] = await call('google/finish', { state: w.state, pasted: back('other') }); assert.equal(status, 400); assert.match(j.error, /someone@else\.example.*Nothing was changed/); assert.equal((await ok('google/accounts')).find((a) => a.name === 'Work').can.mail, false);
  assert.deepEqual((await ok('google/finish', { state: w.state, pasted: back('good') })).can, { mail: true, calendar: true }); assert.equal((await ok('google/accounts')).find((a) => a.name === 'Work').can.mail, true);
});

test('events: a month at a time, invite people, move it, answer, and call it off', async () => {
  assert.deepEqual((await ok('calendar/calendars')).calendars.filter((c) => c.account === 'Personal').map((c) => [c.name, c.main]), [['Me', true], ['Club', false]]);
  const e = { account: 'Personal', calendar: 'club', title: 'Lunch', start: '2027-02-02T12:00', end: '2027-02-02T13:00', guests: 'Ann <ann@example.com>', place: 'The wharf' }, made = await ok('calendar/save', e); assert.equal(made.invited, 1);
  const [, body, query] = G.asked.find(([m]) => m.endsWith('/calendars/club/events')); assert.match(query, /sendUpdates=all/); assert.deepEqual(body.start, { dateTime: '2027-02-02T12:00:00', timeZone: 'Pacific/Auckland' }); assert.deepEqual(body.attendees, [{ email: 'ann@example.com', displayName: 'Ann' }]);
  const month = async () => (await ok('calendar?from=2027-02-01&to=2027-02-28')).events; const [x] = await month(); assert.deepEqual([x.title, x.calendar, x.from], ['Lunch', 'Club', '2027-02-02']);
  const d = await ok(`calendar/event?ref=${x.ref}`); assert.deepEqual(d.guests.map((g) => [g.email, g.me]), [['me@example.com', true], ['ann@example.com', false]]); assert.equal(d.can, true);
  await ok('calendar/save', { ...e, ref: x.ref, title: 'Long lunch', end: '2027-02-02T15:00' }); assert.equal((await month())[0].title, 'Long lunch'); const patch = G.asked.findLast(([m]) => m.startsWith('PATCH'))[1]; assert.equal(patch.attendees.length, 2);
  await ok('calendar/answer', { ref: x.ref, answer: 'maybe' }); assert.equal(G.asked.findLast(([m]) => m.startsWith('PATCH'))[1].attendees[0].responseStatus, 'tentative'); await ok('calendar/remove', { ref: x.ref }); assert.deepEqual(await month(), []);
  for (const bad of [{ title: ' ' }, { end: '2027-02-02T11:00' }, { guests: 'nobody' }, { calendar: 'elsewhere' }, { repeat: 'hourly' }]) assert.equal((await call('calendar/save', { ...e, ...bad }))[0], 400, JSON.stringify(bad)); assert.equal((await call('calendar?from=2027-01-01&to=2028-01-01'))[0], 400);
});
