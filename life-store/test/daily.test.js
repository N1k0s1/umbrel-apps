import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, admin, phone, got, on, n = 0;
before(async () => { phone = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push(JSON.parse(b)); res.end('ok'); }); await new Promise((r) => phone.listen(0, '127.0.0.1', r)); on = `http://127.0.0.1:${phone.address().port}`; });
after(() => { phone.closeAllConnections(); phone.close(); });
beforeEach(async () => { got = []; t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 'test'); });
afterEach(async () => { await app.close(); await t.done(); });
const send = (path, body) => fetch(base + path, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` } });
const ok = async (path, body) => { const r = await send(path, body), j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };
const no = async (status, path, body) => assert.equal((await send(path, body)).status, status);

// Thursday 31 December 2026 in Auckland, which is 13 hours ahead.
const at = (time, day = '2026-12-31') => new Date(`${day}T${time}:00+13:00`);
const event = (summary, time, area, day = '2026-12-31') => ({ source: 'calendar', account: area, area, kind: 'event', id: `c${++n}`, payload: { calendar: 'c', summary, start: { dateTime: at(time, day).toISOString() }, end: { dateTime: new Date(+at(time, day) + 36e5).toISOString() } } });
const message = (chat, time, area, day = '2026-12-31') => ({ source: 'discord', account: area, area, kind: 'message', id: `m${++n}`, payload: { chat, chat_id: chat, from: 'Ann', text: 'private words', at: at(time, day).toISOString() } });

test('goals: add, count up, finish, bring back, take away and undo', async () => {
  assert.deepEqual((await ok('/api/goals')).goals, []);
  const { goal } = await ok('/api/goals/save', { title: ' Read ten books ', area: 'personal', due: '2027-02-01', target: 10 });
  await ok('/api/goals/save', { title: 'Launch the shop', area: 'work', due: '2027-01-10' }); await ok('/api/goals/save', { title: 'Someday' });
  const list = (await ok('/api/goals')).goals; assert.deepEqual(list.map((g) => g.title), ['Launch the shop', 'Read ten books', 'Someday']);
  assert.deepEqual([list[1].now, list[1].target, list[1].due, list[1].area], [0, 10, '2027-02-01', 'personal']);
  await ok('/api/goals/step', { id: goal, by: 1 }); const up = await ok('/api/goals/step', { id: goal, by: 2 }); const one = async () => (await ok('/api/goals')).goals.find((g) => g.id === goal);
  assert.equal((await one()).now, 3); await ok('/api/undo', { id: up.id }); assert.equal((await one()).now, 1); await ok('/api/goals/step', { id: goal, by: -5 }); assert.equal((await one()).now, 0);
  await ok('/api/goals/save', { id: goal, title: 'Read twelve books', target: 12 }); assert.deepEqual([(await one()).title, (await one()).due], ['Read twelve books', '2027-02-01']);
  await ok('/api/goals/done', { id: goal, done: true }); assert.ok((await one()).done_at); assert.equal((await ok('/api/goals')).goals.at(-1).id, goal); await ok('/api/goals/done', { id: goal, done: false }); assert.equal((await one()).done_at, null);
  const { id } = await ok('/api/goals/remove', { id: goal }); assert.equal(await one(), undefined); await ok('/api/undo', { id }); assert.ok(await one());
  for (const bad of [{ title: ' ' }, { title: 'x', due: '2027-02-31' }, { title: 'x', target: -1 }, { title: 'x', target: 'lots' }]) await no(400, '/api/goals/save', bad); await no(404, '/api/goals/step', { id: 999, by: 1 });
  assert.equal((await t.queries.sql('SELECT title FROM life.goals ORDER BY title')).rows.length, 3);
});

test('links: saved ones, and pages opened on many days are offered', async () => {
  const page = (url, title, day) => ({ source: 'browsing', account: 'mac', kind: 'visit', id: `p${++n}`, payload: { url, title, at: new Date(Date.now() - day * 864e5).toISOString() } });
  const days = [1, 2, 3, 4, 5];
  await t.store.putRecords([...days.flatMap((d) => [page('https://docs.example.com/u/2/d/abc/edit?tab=1#x', 'Team plan', d), page('https://www.google.com/url?q=x', 'Out', d), page('https://example.com/', 'Front', d), page('http://192.168.1.4/admin/thing', 'Router', d), page('https://shop.example.com/login', 'Sign in', d)]), page('https://docs.example.com/d/rare/edit', 'Rare', 1)]);
  const s = (await ok('/api/links')).suggested; assert.deepEqual(s.map((x) => [x.title, x.url, x.days]), [['Team plan', 'https://docs.example.com/d/abc/edit', 5]]);
  const { link } = await ok('/api/links/save', { title: 'Plan', url: s[0].url, area: 'work' }); let l = await ok('/api/links'); assert.deepEqual(l.suggested, []); assert.deepEqual(l.links.map((x) => [x.title, x.url, x.area]), [['Plan', s[0].url, 'work']]);
  await ok('/api/links/save', { url: 'example.org/thing' }); assert.deepEqual((await ok('/api/links')).links[1].title, 'example.org');
  await ok('/api/links/save', { id: link, title: 'The plan' }); assert.equal((await ok('/api/links')).links[0].title, 'The plan');
  const { id } = await ok('/api/links/remove', { id: link }); assert.equal((await ok('/api/links')).links.length, 1); await ok('/api/undo', { id }); assert.equal((await ok('/api/links')).links.length, 2);
  for (const url of ['javascript:alert(1)', 'data:text/html,x', '', 'http://']) await no(400, '/api/links/save', { title: 'x', url });
});

test('the briefing is split by part of life, and has all of it in one', async () => {
  await ok('/api/settings', { area_names: { work: 'The Shop' } }); await ok('/api/daily', { areas: ['work', 'personal'] });
  await t.store.putRecords([event('Stocktake', '09:00', 'work'), event('Dentist', '14:00', 'personal'), event('Old', '09:00', 'work', '2026-12-30'), event('Free - Leo', '11:00', 'work'),
    message('orders', '22:00', 'work', '2026-12-30'), message('orders', '23:00', 'work', '2026-12-30'), message('family', '07:00', 'personal'), message('orders', '12:00', 'work', '2026-12-29')]);
  await ok('/api/goals/save', { title: 'Sell 100', area: 'work' }); await ok('/api/goals/save', { title: 'Run 5k', area: 'personal' });
  await t.db.q("INSERT INTO mine.journal (day, body) VALUES ('2026-12-30', 'A good day.\n- Tomorrow''s one thing: ring the bank\n- More')");
  const get = (a) => app.daily.briefing({ area: a, now: at('08:00') });
  const all = await get(); assert.equal(all.today, '2026-12-31'); assert.deepEqual(all.areas, [{ id: 'work', name: 'The Shop' }, { id: 'personal', name: 'Personal' }]);
  assert.deepEqual(all.events.map((e) => e.title), ['Stocktake', 'Dentist']); assert.equal(all.one_thing, 'ring the bank'); assert.equal(all.goals.length, 2);
  assert.deepEqual(all.fresh.chats.map((c) => [c.name, c.n]), [['orders', 2], ['family', 1]]);
  const work = await get('work'); assert.deepEqual(work.events.map((e) => e.title), ['Stocktake']); assert.deepEqual(work.goals.map((g) => g.title), ['Sell 100']); assert.deepEqual(work.fresh.chats.map((c) => c.name), ['orders']); assert.equal(work.one_thing, null);
  assert.equal((await get('personal')).one_thing, 'ring the bank'); await no(400, '/api/briefing?for=nonsense');
});

test('one push in the morning and one in the evening, at the time asked for, where the owner is', async () => {
  await t.store.putRecords([event('Stocktake', '09:00', 'work')]);
  await app.daily.tick(at('19:31')); assert.equal(got.length, 0, 'nothing without an address');
  await ok('/api/alerts', { url: `${on}/push` }); await ok('/api/daily', { site: 'http://sauron.example/', morning: '08:00', evening: '19:30', outline: ['Best part', 'Tomorrow'] });
  await app.daily.tick(at('07:59')); assert.equal(got.length, 0); await app.daily.tick(at('08:01')); await app.daily.tick(at('08:02')); assert.equal(got.length, 1);
  assert.equal(got[0].url, 'http://sauron.example/briefing'); assert.match(got[0].message, /1 event/); assert.ok(!got[0].message.includes('Stocktake'), 'no titles leave the house');
  await app.daily.tick(at('19:29')); assert.equal(got.length, 1); await app.daily.tick(at('19:30')); await app.daily.tick(at('19:45')); assert.equal(got.length, 2);
  assert.equal(got[1].url, 'http://sauron.example/journal?outline=1'); assert.match(got[1].message, /Best part\n.*Tomorrow/);
  await t.db.q("INSERT INTO core.timezones VALUES ('2027-01-20T00:00:00Z', 'America/New_York')");
  await app.daily.tick(new Date('2027-01-21T12:30:00Z')); assert.equal(got.length, 2); await app.daily.tick(new Date('2027-01-21T13:01:00Z')); assert.equal(got.length, 3);
});

test('a push is not sent hours late, or once the day is written, and either can be turned off', async () => {
  await ok('/api/alerts', { url: `${on}/push` }); await ok('/api/daily', { site: 'http://s.example' });
  await app.daily.tick(at('13:00')); assert.equal(got.length, 0);
  await t.db.q("INSERT INTO mine.journal (day, body) VALUES ('2026-12-31', 'Wrote it at lunch')"); await app.daily.tick(at('19:30')); assert.equal(got.length, 0);
  await ok('/api/daily', { morning: '', evening: '' }); await app.daily.tick(at('08:00', '2027-01-01')); await app.daily.tick(at('19:30', '2027-01-01')); assert.equal(got.length, 0);
  const d = await ok('/api/daily'); assert.deepEqual([d.morning, d.evening, d.site], ['', '', 'http://s.example']); assert.ok(d.outline.length >= 4);
  await ok('/api/daily', { site: 'sauron://open' }); assert.equal((await ok('/api/daily')).site, 'sauron://open');
  for (const bad of [{ evening: '25:00' }, { morning: 'soon' }, { site: 'ftp://x' }, { outline: 'x' }]) await no(400, '/api/daily', bad);
});
