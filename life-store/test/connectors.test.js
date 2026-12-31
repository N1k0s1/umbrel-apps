import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { CONNECTORS } from '../src/connectors/index.js';
import { gmailPayload } from '../src/connectors/google.js';
import { parseIcs } from '../src/connectors/work.js';
import { AuthError } from '../src/http.js';
import { normalise } from '../src/normalise.js';
import { parseCsv } from '../src/util.js';

// Every connector talks through fetch, so a routing table stands in for the outside world.
const real = globalThis.fetch;
let routes, log;
before(() => {
  globalThis.fetch = async (url, o = {}) => {
    log.push(`${o.method || 'GET'} ${url}`);
    for (const [re, fn] of routes) if (re.test(url)) { const r = await fn(new URL(url), o); return r instanceof Response ? r : Response.json(r); }
    return new Response('no route ' + url, { status: 404 });
  };
});
after(() => { globalThis.fetch = real; });
beforeEach(() => { routes = []; log = []; });

function run(id, { secrets = {}, config = {}, state = {} } = {}) {
  const ctx = { label: 'test', config, state, secrets, records: [], notices: [], notice(text) { ctx.notices.push(text); }, async put(r) { ctx.records.push(...r); }, async saveState(s) { ctx.state = s; }, async saveSecrets(p) { Object.assign(ctx.secrets, p); } };
  return CONNECTORS[id].sync(ctx).then(() => ctx);
}
const rows = (id, r) => normalise({ id: 1, source: id, account: 'a', area: 'personal', kind: r.kind, payload: JSON.parse(JSON.stringify(r.payload)) });
const b64 = (s) => Buffer.from(s).toString('base64url');
const google = { client_id: 'c', client_secret: 's', refresh_token: 'r' };
const token = [/oauth2.googleapis.com\/token/, () => ({ access_token: 'at', expires_in: 3600 })];
const mail = (id, subject, labelIds = ['INBOX']) => ({ id, threadId: 't' + id, labelIds, internalDate: '1790000000000', payload: { mimeType: 'multipart/mixed', headers: [{ name: 'Subject', value: subject }, { name: 'From', value: 'a@b.c' }], parts: [{ mimeType: 'text/plain', body: { data: b64(`Body of ${subject}, long enough to be used as the text of it`) } }, { filename: 'secret.pdf', mimeType: 'application/pdf', body: { attachmentId: 'x' } }] } });

test('Gmail pages through everything, then only asks for what is new', async () => {
  const box = { 1: mail(1, 'One'), 2: mail(2, 'Two'), 3: mail(3, 'Safeguarding report'), 4: mail(4, 'Junk', ['SPAM']), 5: mail(5, 'Five', ['SENT']) };
  routes = [token, [/\/labels$/, () => ({ labels: [] })], [/\/profile$/, () => ({ historyId: '10' })],
    [/\/messages\?/, (u) => (u.searchParams.get('pageToken') ? { messages: [{ id: 3 }, { id: 4 }] } : { messages: [{ id: 1 }, { id: 2 }], nextPageToken: 'p2' })],
    [/\/messages\/\d/, (u) => box[u.pathname.split('/').pop()]],
    [/\/history\?startHistoryId=10&/, () => ({ historyId: '11', history: [{ messagesAdded: [{ message: { id: 5 } }] }] })], [/\/history\?startHistoryId=11&/, () => ({ historyId: '11' })]];
  const first = await run('gmail', { secrets: { ...google }, config: { skip_words: 'safeguarding' } });
  assert.deepEqual(first.records.map((r) => r.id), [1, 2, 5]);
  assert.equal(first.records[2].payload.sent, true);
  assert.deepEqual(first.records[0].payload.attachments, ['secret.pdf']);
  log = [];
  const next = await run('gmail', { secrets: first.secrets, state: first.state });
  assert.equal(next.records.length, 0);
  assert.ok(!log.some((l) => /messages/.test(l)));
});

test('Gmail falls back to recent mail when its history has expired', async () => {
  routes = [token, [/\/labels$/, () => ({})], [/\/profile$/, () => ({ historyId: '99' })], [/\/history/, () => new Response('gone', { status: 404 })], [/\/messages\?.*newer_than/, () => ({ messages: [{ id: 1 }] })], [/\/messages\/1/, () => mail(1, 'Back')]];
  const r = await run('gmail', { secrets: { ...google }, state: { done: true, history: '1' } });
  assert.equal(r.records.length, 1); assert.equal(r.state.history, '99');
});

test('Gmail notices mail being read, and keeps trashed mail marked as trash', async () => {
  let asked;
  const box = { 1: mail(1, 'Read now', ['INBOX']), 2: mail(2, 'Binned', ['TRASH']), 3: mail(3, 'New junk', ['SPAM']) };
  routes = [token, [/\/labels$/, () => ({ labels: [] })], [/\/messages\/\d/, (u) => box[u.pathname.split('/').pop()]],
    [/\/history\?/, (u) => { asked = u.searchParams.getAll('historyTypes'); return { historyId: '12', history: [{ labelsRemoved: [{ message: { id: 1 } }] }, { labelsAdded: [{ message: { id: 2 } }] }, { messagesAdded: [{ message: { id: 3 } }], labelsAdded: [{ message: { id: 3 } }] }] }; }]];
  const r = await run('gmail', { secrets: { ...google }, state: { done: true, history: '11', labels: true } });
  assert.deepEqual(asked, ['messageAdded', 'labelAdded', 'labelRemoved']);
  assert.deepEqual(r.records.map((x) => [x.id, x.payload.labels]), [[1, ['INBOX']], [2, ['TRASH']]]);
});

test('Gmail refreshes recent mail once, because older versions never saw it being read', async () => {
  routes = [token, [/\/labels$/, () => ({ labels: [] })], [/\/history\?/, () => ({ historyId: '11' })], [/\/messages\?.*newer_than/, () => ({ messages: [{ id: 1 }] })], [/\/messages\/1/, () => mail(1, 'Old', ['INBOX'])]];
  const r = await run('gmail', { secrets: { ...google }, state: { done: true, history: '11' } });
  assert.deepEqual(r.records.map((x) => x.id), [1]); assert.equal(r.state.labels, true);
  assert.equal((await run('gmail', { secrets: { ...google }, state: r.state })).records.length, 0);
});

test('an expired Google sign-in is reported as such', async () => {
  routes = [[/token/, () => new Response('{"error":"invalid_grant"}', { status: 400 })]];
  await assert.rejects(run('gmail', { secrets: { ...google } }), AuthError);
});

test('an HTML-only email is stored as text', () => {
  const p = gmailPayload({ id: 1, internalDate: '1790000000000', payload: { mimeType: 'text/html', headers: [], body: { data: b64('<style>x{}</style><p>Hi&nbsp;there</p><script>bad()</script>') } } });
  assert.equal(p.text, 'Hi there');
});

test('Calendar keeps only titles where asked, and drops cancelled and declined events', async () => {
  const ev = (id, o) => ({ id, summary: 'Plan ' + id, description: 'private', start: { dateTime: '2026-12-01T10:00:00+13:00' }, end: { dateTime: '2026-12-01T11:00:00+13:00' }, ...o });
  routes = [token, [/calendarList/, () => ({ items: [{ id: 'a', summary: 'Mine' }, { id: 'b', summary: 'Work Meetings' }, { id: 'c', summary: 'Holidays' }] })],
    [/calendars\/a\/events/, () => ({ items: [ev(1), ev(2, { status: 'cancelled' }), ev(3, { attendees: [{ self: true, responseStatus: 'declined' }] })] })], [/calendars\/b\/events/, () => ({ items: [ev(4)] })]];
  const r = await run('calendar', { secrets: { ...google }, config: { titles_only: 'work', skip_calendars: 'holidays' } });
  assert.equal(r.records.length, 4);
  assert.equal(r.records[3].payload.description, undefined);
  assert.deepEqual(r.records.map((x) => rows('calendar', x).length), [1, 0, 0, 1]);
});

test('Drive stores the text of Docs and removes trashed files', async () => {
  routes = [token, [/\/export/, () => new Response('The doc text')], [/drive\/v3\/files\?/, () => ({ files: [{ id: 1, name: 'Doc', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-01T00:00:00Z' }, { id: 2, name: 'Old', trashed: true }] })]];
  const r = await run('drive', { secrets: { ...google } });
  assert.equal(rows('drive', r.records[0])[0][1].body, 'The doc text');
  assert.equal(rows('drive', r.records[1]).length, 0);
  assert.ok(r.state.since);
});

test('GitHub collects commits, issues, PRs, comments and stars', async () => {
  const none = { pageInfo: { hasNextPage: false }, nodes: [], edges: [] };
  const node = { id: 'n', title: 'A bug', body: 'b', url: 'u', state: 'OPEN', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', repository: { nameWithOwner: 'me/app' } };
  routes = [[/\/user$/, () => ({ login: 'me' })], [/user\/repos/, () => [{ full_name: 'me/app', pushed_at: '2026-12-01T00:00:00Z' }, { full_name: 'org/hidden', pushed_at: '2026-12-01T00:00:00Z' }]],
    [/repos\/me\/app\/commits/, () => [{ sha: 'abc', html_url: 'u', commit: { message: 'Fix it\n\nBecause', author: { name: 'me', date: '2026-12-01T00:00:00Z' } } }]],
    [/graphql/, (_, o) => ({ data: { viewer: /starred/.test(o.body) ? { starredRepositories: { ...none, edges: [{ starredAt: '2026-11-01T00:00:00Z', node: { nameWithOwner: 'x/y', url: 'u' } }] } } : /issueComments/.test(o.body) ? { issueComments: none } : /pullRequests/.test(o.body) ? { pullRequests: none } : { issues: { ...none, nodes: [node] } } } })]];
  const r = await run('github', { secrets: { token: 'x' }, config: { skip: 'org' } });
  assert.deepEqual(r.records.map((x) => x.kind), ['commit', 'issue', 'star']);
  assert.ok(!log.some((l) => /hidden/.test(l)));
  assert.equal(rows('github', r.records[0])[0][1].title, 'Fix it');
});

test('Slack resolves names, reads threads, and reports a dead token', async () => {
  const ok = (o) => ({ ok: true, response_metadata: {}, ...o });
  routes = [[/auth.test/, () => ok({ user_id: 'U1', url: 'https://x.slack.com/' })], [/users.list/, () => ok({ members: [{ id: 'U1', name: 'me' }, { id: 'U2', name: 'zed' }] })], [/users.conversations/, () => ok({ channels: [{ id: 'C1', name: 'general' }, { id: 'C2', name: 'noise' }] })],
    [/history/, () => ok({ messages: [{ ts: '1790000000.000100', user: 'U2', text: 'hi <@U1> &amp; all', reply_count: 1 }, { ts: '1780000000.0', subtype: 'channel_join', user: 'U2', text: 'joined' }] })], [/replies/, () => ok({ messages: [{ ts: '1790000001.0', user: 'U1', text: 'yo' }] })]];
  const r = await run('slack', { secrets: { token: 'x' }, config: { skip: 'noise' } });
  assert.deepEqual(r.records.map((x) => [x.payload.from, x.payload.text, x.payload.mine]), [['zed', 'hi @me & all', false], ['me', 'yo', true]]);
  routes = [[/auth.test/, () => ({ ok: false, error: 'token_revoked' })]];
  await assert.rejects(run('slack', { secrets: { token: 'x' } }), AuthError);
});

test('Granola honours folder rules', async () => {
  const n = (id, ...f) => ({ id, title: id, created_at: '2026-12-01T00:00:00Z', summary_markdown: 's', folder_membership: f.map((name) => ({ name })), transcript: [{ speaker: { attribution: 'me' }, text: 'hello', start_time: '2026-12-01T00:00:00Z', end_time: '2026-12-01T00:10:00Z' }] });
  const all = { a: n('a', 'Life'), b: n('b', 'Work Secret'), c: n('c') };
  routes = [[/notes\?/, () => ({ notes: Object.keys(all).map((id) => ({ id })), hasMore: false })], [/notes\/\w/, (u) => all[u.pathname.split('/').pop()]]];
  assert.deepEqual((await run('granola', { secrets: { key: 'k' }, config: { only_folders: 'Life' } })).records.map((r) => r.id), ['a']);
  all.d = n('d'); all.d.folder_membership = [{ id: 'fol_kid', name: 'Child', parent_folder_id: 'fol_Secret' }];
  const r = await run('granola', { secrets: { key: 'k' }, config: { skip_folders: 'work, fol_secret', areas: 'Life=personal' } });
  assert.deepEqual(r.records.map((x) => x.area), ['personal', undefined]);
  assert.deepEqual(r.records.map((x) => x.id), ['a', 'c']);
  assert.match(rows('granola', r.records[0])[0][1].body, /Me: hello/);
});

test('Akahu and Wise give signed amounts in the right currency', async () => {
  routes = [[/refresh/, () => new Response('', { status: 403 })], [/v1\/accounts/, () => ({ success: true, items: [{ _id: 'a1', name: 'Spend', balance: { current: 5, currency: 'USD' } }] })], [/v1\/transactions/, (u) => ({ success: true, items: [{ _id: u.searchParams.get('cursor') || 't1', _account: 'a1', date: '2026-12-01T00:00:00Z', amount: -11.35, description: 'UBER' }], cursor: { next: u.searchParams.get('cursor') ? null : 't2' } })],
    [/v2\/profiles/, () => [{ id: 7 }]], [/balances/, () => [{ id: 1, currency: 'USD', type: 'STANDARD', amount: { value: 3 } }]], [/activities/, () => ({ activities: [{ id: 'w1', type: 'CARD_PAYMENT', title: '<strong>Cafe</strong>', primaryAmount: '1,204.50 USD', status: 'COMPLETED', createdOn: '2026-12-01T00:00:00Z' }, { id: 'w2', type: 'TRANSFER', title: 'Pay', primaryAmount: '<positive>+ 50 NZD</positive>', status: 'COMPLETED', createdOn: '2026-12-01T00:00:00Z' }, { id: 'w3', status: 'CANCELLED', primaryAmount: '9 USD', createdOn: '2026-12-01T00:00:00Z' }] })]];
  const a = await run('akahu', { secrets: { app_token: 'a', user_token: 'u' } });
  assert.deepEqual(a.records.filter((r) => r.kind === 'tx').map((r) => r.id), ['t1', 't2']);
  assert.equal(rows('akahu', a.records[1])[0][1].currency, 'USD');
  const w = await run('wise', { secrets: { token: 't' } });
  assert.deepEqual(w.records.filter((r) => r.kind === 'tx').flatMap((r) => rows('wise', r).map((x) => [x[1].amount, x[1].currency, x[1].merchant])), [[-1204.5, 'USD', 'Cafe'], [50, 'NZD', 'Pay']]);
});

test('Uber receipts come out of email, and only from Uber', () => {
  const m = (from, text, subject = 'Your Tuesday trip with Uber') => rows('gmail', { kind: 'email', payload: { from, subject, text, date: '2026-12-01T00:00:00Z' } }).filter((r) => r[0] === 'receipts').map((r) => [r[1].total, r[1].currency, r[1].meta.type]);
  assert.deepEqual(m('Uber Receipts <noreply@uber.com>', 'Thanks\nTotal\nNZ$14.16\nTrip fare'), [[14.16, 'NZD', 'trip']]);
  assert.deepEqual(m('Uber <noreply@uber.com>', 'Total: $1,020.00', 'Your order receipt'), [[1020, null, 'food']]);
  assert.deepEqual(m('Fake <x@notuber.com>', 'Total $5.00'), []);
});

test('calendar feeds handle folded lines, time zones and escapes', () => {
  const { events } = parseIcs('BEGIN:VCALENDAR\r\nX-WR-CALNAME:School\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART;TZID=Pacific/Auckland:20260615T090000\r\nDTEND;TZID=Pacific/Auckland:20260615T100000\r\nSUMMARY:Maths\\, room\r\n  4\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:2\r\nDTSTART;VALUE=DATE:20260616\r\nSUMMARY:Holiday\r\nEND:VEVENT\r\nEND:VCALENDAR');
  assert.deepEqual([events[0].title, events[0].start, events[1].allDay], ['Maths, room 4', '2026-06-14T21:00:00.000Z', true]);
});

test('Home Assistant records changes, not the state it started with', async () => {
  const h = (state, t) => ({ entity_id: 'person.me', state, last_changed: t, attributes: { friendly_name: 'Me' } });
  routes = [[/api\/states/, () => [{ entity_id: 'person.me' }, { entity_id: 'light.x' }]], [/history/, () => [[h('home', '2026-12-01T00:00:00Z'), h('not_home', '2026-12-01T01:00:00Z'), h('unavailable', '2026-12-01T02:00:00Z')]]]];
  const r = await run('home-assistant', { secrets: { url: 'http://ha/', token: 't' } });
  assert.deepEqual(r.records.map((x) => rows('home-assistant', x)[0][1].title), ['Me: not_home']);
});

test('bank CSVs with summary lines and quotes are read', () => {
  const r = parseCsv('Account,12-34\nBalance,5\n\nDate,Amount,Payee,Memo\n01/12/2026,-4.50,"Cafe, The","say ""hi"""\n');
  assert.deepEqual(r, [{ date: '01/12/2026', amount: '-4.50', payee: 'Cafe, The', memo: 'say "hi"' }]);
});

test('Personal OS people carry their notes, and only changed ones are read again', async () => {
  const tools = { os_api: (a) => (a.path === 'people' ? { people: [{ id: 'p1', name: 'Zed', company: 'Acme', tags: ['x'], updated_at: '2026-12-01T00:00:00Z', created_at: '2026-11-01T00:00:00Z' }] } : { reminders: [{ id: 'r1', text: 'Call Zed', due_at: '2026-12-05T00:00:00Z' }] }), get_person: () => ({ timeline: [{ day: '2026-12-01', text: 'Talked boats' }] }), get_gap_year_plan: () => ({ title: 'Plan', goal: { text: 'Ship' }, months: [{ label: 'Jan', life: [{ text: 'Fly' }] }] }) };
  routes = [[/api\/mcp/, (_, o) => { const { params } = JSON.parse(o.body); return { result: { content: [{ text: JSON.stringify(tools[params.name](params.arguments)) }] } }; }]];
  const r = await run('personal-os', { secrets: { url: 'https://os.example/', key: 'k' } });
  assert.deepEqual(r.records.map((x) => x.kind), ['contact', 'reminder', 'note']);
  assert.match(rows('personal-os', r.records[0])[0][1].body, /Talked boats/);
  assert.match(r.records[2].payload.text, /Ship[\s\S]*Jan[\s\S]*life: Fly/);
  assert.deepEqual((await run('personal-os', { secrets: r.secrets, state: r.state })).records.map((x) => x.kind), ['reminder', 'note']);
});

test('Zepp finds the right server, and turns a watch day into sleep, steps and heart rate', async () => {
  const summary = { stp: { ttl: 6548, dis: 4644 }, slp: { st: 1790000000, ed: 1790025200, dp: 60, lt: 200, rhr: 57, ss: 77, stage: [{ start: 1471, stop: 1530, mode: 4 }, { start: 1531, stop: 1590, mode: 5 }, { start: 1591, stop: 1600, mode: 7 }] } };
  const hr = Buffer.alloc(1440); hr[0] = 60; hr[1] = 70; hr[2] = 255;
  routes = [[/us2.*band_data/, () => new Response('no', { status: 401 })], [/us3.*band_data/, () => ({ code: 1, data: [{ date_time: '2026-12-20', device_id: 'w', summary: Buffer.from(JSON.stringify(summary)).toString('base64'), data_hr: hr.toString('base64') }] })],
    [/all_day_stress/, () => ({ items: [{ timestamp: 1790000000001, avgStress: '43' }] })], [/run\/history/, () => ({ data: { summary: [{ trackid: '1790000000', end_time: '1790001800', dis: '5000', calorie: '300', type: 1 }] } })]];
  const r = await run('zepp', { secrets: { token: 't', user_id: '1' }, config: { from: '2026-12-20' } });
  assert.equal(r.state.host, 'api-mifit-us3.zepp.com');
  const day = rows('zepp', r.records.find((x) => x.kind === 'watch-day')).map((x) => [x[1].metric, Math.round(x[1].value * 100) / 100]);
  assert.deepEqual(day, [['step_count', 6548], ['walking_running_distance', 4.64], ['sleep_total', 2], ['sleep_stage_core', 1], ['sleep_stage_deep', 1], ['sleep_stage_awake', 0.17], ['sleep_score', 77], ['resting_heart_rate', 57], ['heart_rate', 65]]);
  const w = rows('zepp', r.records.find((x) => x.kind === 'workout'))[0][1];
  assert.deepEqual([w.minutes, w.distance_km, Math.round(w.energy_kj)], [30, 5, 1255]);
  routes = [[/band_data/, () => new Response('no', { status: 401 })]];
  await assert.rejects(run('zepp', { secrets: { token: 'old', user_id: '1' } }), AuthError);
});

test('Discord reads channels and threads, removes secrets, and only fetches what is new', async () => {
  const m = (id, content, o) => ({ id, type: 0, content, timestamp: '2026-12-20T00:00:00Z', author: { id: 'u1', username: 'zed' }, ...o });
  const box = { 10: [m('1000', 'hi <@u2>, see <#10>'), m('1001', 'the password: hunter2hunter2', { author: { id: 'u2', username: 'Me' } }), m('1002', '', { type: 7 })], 30: [m('1005', 'in a thread', { attachments: [{ filename: 'a.png' }] })] };
  box[10][0].content = 'hi <@222>, see <#10>';
  routes = [[/@me\/guilds/, () => [{ id: '1', name: 'Crew' }, { id: '2', name: 'Other' }]], [/guilds\/1\/channels/, () => [{ id: '10', type: 0, name: 'general', last_message_id: '1002' }, { id: '11', type: 0, name: 'secret', last_message_id: '9' }, { id: '12', type: 15, name: 'ideas' }]],
    [/members/, () => [{ user: { id: '222', username: 'x' }, nick: 'Ana' }]], [/threads\/active/, () => ({ threads: [] })], [/channels\/12\/threads\/archived\/public/, () => ({ threads: [{ id: '30', parent_id: '12', name: 'Plan', last_message_id: '1005' }] })], [/archived/, () => ({ threads: [] })],
    [/channels\/(\d+)\/messages/, (u) => { const after = BigInt(u.searchParams.get('after')); return box[u.pathname.split('/')[4]].filter((x) => BigInt(x.id) > after).reverse(); }]];
  const r = await run('discord', { secrets: { token: 't' }, config: { servers: 'crew', skip: '#secret', me: 'me' } });
  assert.deepEqual(r.records.map((x) => [x.payload.chat, x.payload.mine]), [['Crew #general', true], ['Crew #general', false], ['Crew #ideas > Plan', false]]);
  assert.equal(r.records[1].payload.text, 'hi @Ana, see #general');
  assert.ok(!r.records[0].payload.text.includes('hunter2'));
  log = [];
  assert.equal((await run('discord', { secrets: { token: 't' }, config: { servers: 'crew', skip: 'secret' }, state: r.state })).records.length, 0);
  assert.ok(!log.some((l) => /channels\/(10|30)\/messages|archived/.test(l)));
  routes = [[/guilds/, () => new Response('{}', { status: 401 })]];
  await assert.rejects(run('discord', { secrets: { token: 'bad' } }), AuthError);
});

test('a business account can be left out of spending', async () => {
  routes = [[/refresh/, () => ({ success: true })], [/v1\/accounts/, () => ({ success: true, items: [{ _id: 'a', name: 'Spend' }, { _id: 'b', name: 'Business Current' }] })], [/v1\/transactions/, () => ({ success: true, items: [{ _id: '1', _account: 'a', date: '2026-12-01T00:00:00Z', amount: -5 }, { _id: '2', _account: 'b', date: '2026-12-01T00:00:00Z', amount: -9000 }, { _id: '3', _account: 'a', date: '2026-12-01T00:00:00Z', amount: -50, description: 'Bill payment SMITH A B' }], cursor: {} })]];
  const r = await run('akahu', { secrets: { app_token: 'a', user_token: 'u' }, config: { not_spending: 'business', own_transfers: 'smith a b' } });
  assert.deepEqual(r.records.filter((x) => x.kind === 'tx').map((x) => rows('akahu', x)[0][1].is_transfer), [false, true, true]);
});

test('a bank that stopped refreshing is named, though Akahu itself is fine', async () => {
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString(), bank = (_id, name, days, more) => ({ _id, name: _id, connection: { name }, refreshed: { balance: ago(days) }, ...more });
  const items = [bank('Everyday', 'Kea Bank', 20), bank('Savings', 'Kea Bank', 30), bank('Spend', 'Tui Bank', 0.1), bank('Business', 'Moa Bank', 40), { _id: 'Old', name: 'Old', connection: { name: 'Weka Bank' } }];
  routes = [[/refresh/, () => ({ success: true })], [/v1\/accounts/, () => ({ success: true, items })], [/v1\/transactions/, () => ({ success: true, items: [], cursor: {} })]];
  const r = await run('akahu', { secrets: { app_token: 'a', user_token: 'u' }, config: { not_spending: 'business' } });
  assert.deepEqual(r.notices, [`Kea Bank has not updated since ${ago(20).slice(0, 10)}`]);
});

test('coding time says when nothing has been recorded for days', async () => {
  const iso = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
  const days = (busy) => [[/summaries/, (u) => { const out = []; for (let t = Date.parse(u.searchParams.get('start')); t <= Date.parse(u.searchParams.get('end')); t += 864e5) { const day = new Date(t).toISOString().slice(0, 10); out.push({ range: { date: day }, projects: busy.includes(day) ? [{ name: 'boat', total_seconds: 600 }] : [] }); } return { data: out }; }]];
  routes = days([iso(8), iso(6)]); let r = await run('coding', { secrets: { key: 'k' } });
  assert.deepEqual(r.notices, [`nothing recorded since ${iso(6)}`]);
  // The next run only asks for the last few days, and still remembers.
  r = await run('coding', { secrets: { key: 'k' }, state: r.state }); assert.deepEqual(r.notices, [`nothing recorded since ${iso(6)}`]);
  routes = days([iso(1)]); r = await run('coding', { secrets: { key: 'k' }, state: r.state }); assert.deepEqual(r.notices, []);
  routes = days([]); assert.deepEqual((await run('coding', { secrets: { key: 'k' } })).notices, []);
});

test('Instagram: reads the export Meta leaves in Google Drive, only from its own folder, and only what is new', async () => {
  const at = (s) => Date.parse(s) / 1000, bent = Buffer.from('Zoë 🎉').toString('latin1'), label = (l, value) => ({ label: l, value });
  const files = {
    chat: ['message_1.json', 'inbox1', { participants: [{ name: 'Alex Roe' }, { name: bent }], title: bent, thread_path: 'inbox/zoe_1', messages: [
      { sender_name: 'Alex Roe', timestamp_ms: at('2027-01-02T03:00:00Z') * 1000, content: 'on my way' },
      { sender_name: bent, timestamp_ms: at('2027-01-02T02:00:00Z') * 1000, content: `${bent} sent an attachment.`, share: { link: 'https://www.instagram.com/reel/x/', share_text: 'Ten knots' } },
      { sender_name: bent, timestamp_ms: at('2027-01-02T01:00:00Z') * 1000, photos: [{ uri: 'a.jpg' }] },
      { sender_name: bent, timestamp_ms: at('2026-12-20T01:00:00Z') * 1000, content: 'already here' }] }],
    likes: ['liked_posts.json', 'act', [{ timestamp: at('2027-01-02T04:00:00Z'), label_values: [label('URL', 'https://www.instagram.com/p/abc/'), label('Caption', 'Good and tasty'), { title: 'Owner', dict: [{ dict: [label('Name', 'Cafe'), label('Username', 'cafe.nz')] }] }] }]],
    saved: ['saved_posts.json', 'act', { saved_saved_media: [{ title: 'boat.shop', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/reel/s/', timestamp: at('2027-01-02T05:00:00Z') } } }] }],
    said: ['post_comments_1.json', 'act', [{ string_map_data: { Comment: { value: 'nice one' }, 'Media Owner': { value: 'cafe.nz' }, Time: { timestamp: at('2027-01-02T06:00:00Z') } } }]],
    fans: ['followers_1.json', 'act', [{ string_list_data: [{ value: 'a.b', timestamp: at('2027-01-02T07:00:00Z') }] }]],
    follows: ['following.json', 'act', { relationships_following: [{ title: 'a.b', string_list_data: [{ href: 'https://www.instagram.com/_u/a.b', timestamp: at('2027-01-02T08:00:00Z') }] }] }],
    other: ['message_1.json', 'club', { title: 'Not mine', thread_path: 'inbox/no_1', messages: [{ sender_name: 'Someone', timestamp_ms: at('2027-01-02T03:00:00Z') * 1000, content: 'private to them' }] }],
    ads: ['ads_viewed.json', 'act', []], broken: ['reposts.json', 'act', 'not json'],
  }, parents = { inbox1: ['zoe', 'act'], act: ['your_instagram_activity', 'mine'], mine: ['instagram-alex.roe-2027-01-02-Ab', 'meta'], club: ['instagram-the.club-2027-01-02-Cd', 'meta'], meta: ['meta-2027-Jan-02'] };
  let asked; routes = [token,
    [/\/files\/[^?]+\?alt=media/, (u) => { const f = files[u.pathname.split('/').pop()]; return new Response(typeof f[2] === 'string' ? f[2] : JSON.stringify(f[2])); }],
    [/\/files\/[^?]+\?fields=/, (u) => { const [name, parent] = parents[u.pathname.split('/').pop()]; return { name, ...(parent && { parents: [parent] }) }; }],
    [/\/files\?/, (u) => { asked = u.searchParams.get('q'); return { files: Object.entries(files).map(([id, [name, parent]]) => ({ id, name, parents: [parent], size: '900', modifiedTime: '2027-01-03T00:00:00.000Z' })) }; }]];
  const config = { me: 'alex roe', folder: 'instagram-alex.roe', after: '2026-12-27T12:19:00Z' }, r = await run('instagram', { secrets: { ...google }, config }), of = (kind) => r.records.filter((x) => x.kind === kind).map((x) => x.payload).sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(of('message').map((p) => [p.chat, p.chat_id, p.from, p.mine, p.text, p.attachment]), [['Zoë 🎉', 'inbox/zoe_1', 'Zoë 🎉', false, undefined, 'photo'], ['Zoë 🎉', 'inbox/zoe_1', 'Zoë 🎉', false, 'https://www.instagram.com/reel/x/\nTen knots', undefined], ['Zoë 🎉', 'inbox/zoe_1', 'Alex Roe', true, 'on my way', undefined]]);
  assert.deepEqual(of('activity').map((p) => [p.title, p.url, p.detail]), [['Liked a post by Cafe @cafe.nz', 'https://www.instagram.com/p/abc/', 'Good and tasty'], ['Saved a post by @boat.shop', 'https://www.instagram.com/reel/s/', undefined], ["Commented on @cafe.nz's post: nice one", undefined, 'nice one']]);
  assert.deepEqual(of('connection').map((p) => [p.name, p.note, p.at]), [['a.b', 'Instagram: follow each other', '2027-01-02T07:00:00.000Z']]);
  assert.match(asked, /modifiedTime > '2026-12-27T12:19:00\.000Z'/); assert.equal(log.some((l) => l.includes('/files/ads')), false, 'only the files it wants are opened'); assert.equal(log.some((l) => l.includes('/files/other?alt')), false, 'another account is never opened');
  assert.deepEqual(rows('instagram', r.records.find((x) => x.payload.text === 'on my way')).filter(([table]) => table === 'items').map(([, i]) => i.title), ['Zoë 🎉']);
  const again = await run('instagram', { secrets: { ...google }, config, state: r.state }); assert.deepEqual(again.records.map((x) => x.id).sort(), r.records.filter((x) => x.kind !== 'connection').map((x) => x.id).sort(), 'the same things keep the same ids'); assert.notEqual(r.state.since, undefined);
});
