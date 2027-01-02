import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, token, cookie, ann;
const call = async (link, more = {}) => { const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'life_open', arguments: { link, ...more } } }) }), { result } = await r.json(); return { bad: !!result.isError, text: result.content[0].text }; };
before(async () => {
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(body) });
  cookie = (await post('/api/login', { password: 'setup-password' })).headers.get('set-cookie').split(';')[0]; ({ token } = await (await post('/api/tokens', { kind: 'read', name: 'x' })).json());
  const now = (d) => new Date(Date.now() - d * 864e5).toISOString();
  await t.store.putRecords([{ source: 'contacts', account: 'a', kind: 'contact', id: 'c1', payload: { name: 'Ann Doe', phones: ['021 555 0101'], emails: ['ann@example.com'] } },
    { source: 'imessage', account: 'a', kind: 'message', id: 'm1', payload: { chat: 'Ann Doe', chat_id: '+64215550101', from: 'Ann Doe', mine: false, text: 'the regatta is on saturday', at: now(2) } },
    { source: 'gmail', account: 'a', kind: 'email', id: 'e1', payload: { from: 'Ann <ann@example.com>', to: 'me@example.com', subject: 'Regatta form', text: 'Please sign the form.', thread: 't', date: now(3) } },
    { source: 'gmail', account: 'a', kind: 'email', id: 'e2', payload: { from: 'me@example.com', to: 'ann@example.com', subject: 'Re: Regatta form', text: 'Signed.', thread: 't', sent: true, date: now(1) } }]);
  await app.people.match(); ann = (await app.people.list({ q: 'Ann' })).people[0].id; await app.people.addNote(ann, 'Allergic to peanuts');
  await post('/api/journal', { day: '2026-12-01', body: 'Went sailing.' });
});
after(async () => { await app.close(); await t.done(); });

test('the link to a person opens everything about them, with or without the address in front', async () => {
  for (const link of [`http://192.168.1.5:9900/people/${ann}`, `/people/${ann}?tab=email`, `Ann Doe in Sauron: ${'http://x.local'}/people/${ann} (open it with the life_open tool)`]) { const { bad, text } = await call(link); assert.equal(bad, false, text); for (const words of ['# Ann Doe', 'Allergic to peanuts', 'regatta is on saturday', 'Please sign']) assert.ok(text.includes(words), `${link}: ${words}`); }
  assert.ok(!(await call(`/people/${ann}`, { days: 1 })).text.includes('regatta is on saturday'));
});

test('searches, emails and days open too', async () => {
  assert.match((await call('http://x/search?q=regatta')).text, /Search: regatta/);
  const [{ raw_id: ref }] = await t.db.q("SELECT raw_id FROM life.items WHERE title = 'Regatta form'"), mail = (await call(`/inbox?open=${ref}`)).text; assert.ok(mail.includes('Please sign the form.') && mail.includes('Signed.'), mail);
  assert.match((await call('/journal?day=2026-12-01')).text, /Went sailing/);
});

test('a link to nothing says so', async () => { for (const link of ['/people/99999', '/people', 'https://example.com/', 'nonsense', '/inbox?open=99999']) { const { bad, text } = await call(link); assert.ok(bad, `${link}: ${text}`); assert.match(text, /Error: /); } });
