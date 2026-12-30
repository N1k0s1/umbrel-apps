import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import * as P from '../agent/parse.mjs';
import { normalise } from '../src/normalise.js';
import { parseCsv } from '../src/util.js';

test('browsing drops sign-in and bank pages, and strips tokens from addresses', () => {
  for (const u of ['https://accounts.google.com/o/oauth2', 'https://secure.mybank.com/home', 'https://site.com/login?next=x', 'https://site.com/reset/abc', 'chrome://settings', 'file:///etc/x', 'https://money.example.org/a', 'not a url', 'https://user:pw@x.com/']) assert.equal(P.cleanVisit(u, ['example.org']), null, u);
  assert.deepEqual(P.cleanVisit('https://site.com/page?token=secret#frag'), { url: 'https://site.com/page', search: undefined });
  assert.deepEqual(P.cleanVisit('https://www.google.com/search?q=flat+burlington&sid=1'), { url: 'https://www.google.com/search', search: 'flat burlington' });
  assert.equal(P.cleanVisit('https://www.youtube.com/watch?v=abc&t=5').url, 'https://www.youtube.com/watch?v=abc');
  assert.ok(P.cleanVisit('https://docs.google.com/document/d/123/edit'));
  assert.ok(P.cleanVisit('https://authory.com/authors/x'), 'only whole words count as private');
});

test('iMessage text is recovered from the archived form, short and long', () => {
  const make = (s) => { const t = Buffer.from(s), n = t.length < 128 ? Buffer.from([t.length]) : Buffer.from([0x81, t.length & 255, t.length >> 8]); return Buffer.concat([Buffer.from('\x04\x0bstreamtyped NSMutableString NSString\x01\x94\x84\x01+', 'latin1'), n, t, Buffer.from('\x86\x84', 'latin1')]); };
  assert.equal(P.attributedText(make('hey, you up? 🎉')), 'hey, you up? 🎉');
  assert.equal(P.attributedText(make('long '.repeat(100))), 'long '.repeat(100).trim());
  assert.equal(P.attributedText(null), null);
  assert.equal(P.attributedText(Buffer.from('junk')), null);
});

test('phone numbers match however they are written', () => {
  assert.equal(P.handleKey('+64 21 123 4567'), P.handleKey('021 1234567'));
  assert.equal(P.handleKey('Me@X.com'), 'me@x.com');
});

test('Apple Notes text is read from its packed form', () => {
  const f = (no, b) => Buffer.concat([Buffer.from([(no << 3) | 2, b.length]), b]);
  const blob = zlib.gzipSync(Buffer.concat([Buffer.from([0x08, 0x00]), f(2, f(3, f(2, Buffer.from('Shopping\nmilk'))))]));
  assert.equal(P.noteText(blob), 'Shopping\nmilk');
  assert.equal(P.noteText(Buffer.from('nope')), null);
});

test('secrets are removed from AI chats, ordinary words are not', () => {
  const s = P.redact('use sk-ant-REDACTED and ghp_abcdefghijklmnopqrstuvwxyz1234, DB_PASSWORD=hunter2hunter2 postgres://me:s3cretpw@host/db Authorization: Bearer abcdefghijklmnop1234');
  for (const x of ['api03', 'ghp_', 'hunter2', 's3cretpw', 'mnop1234']) assert.ok(!s.includes(x), x);
  assert.equal(P.redact('the password policy and token economy are fine'), 'the password policy and token economy are fine');
});

test('AI sessions keep the conversation and drop tool noise', () => {
  const l = (o) => JSON.stringify(o);
  const claude = [l({ type: 'custom-title', customTitle: 'Plan trip' }), l({ type: 'user', cwd: '/Users/x/proj', timestamp: '2026-12-01T00:00:00Z', message: { role: 'user', content: 'plan my trip<system-reminder>hidden</system-reminder>' } }), l({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'noise' }] } }), l({ type: 'assistant', timestamp: '2026-12-01T00:01:00Z', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Sure.' }] } }), 'broken line'].join('\n');
  const s = P.aiSession(claude);
  assert.deepEqual([s.title, s.project, s.text, s.messages], ['Plan trip', 'proj', 'Me: plan my trip\n\nAI: Sure.', 2]);
  const codex = [l({ type: 'session_meta', payload: { cwd: '/a/b' } }), l({ type: 'response_item', timestamp: 't', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment>x' }] } }), l({ type: 'response_item', timestamp: 't', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fix it' }] } })].join('\n');
  assert.equal(P.aiSession(codex).text, 'Me: fix it');
  assert.equal(P.aiSession(''), null);
});

test('Apple Health export: samples, sleep and workouts', async () => {
  const xml = ['<HealthData>', ' <Record type="HKQuantityTypeIdentifierStepCount" sourceName="Tom &amp; Watch" unit="count" startDate="2020-01-01 09:00:00 +1300" endDate="2020-01-01 09:10:00 +1300" value="120"/>', ' <Workout workoutActivityType="HKWorkoutActivityTypeRunning" device="&lt;x&gt;" startDate="2020-01-02 09:00:00 +1300" endDate="2020-01-02 09:30:00 +1300">', '  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" sum="5.1" unit="km"/>', ' </Workout>'];
  const out = [];
  for await (const r of P.appleHealth(xml)) out.push(r);
  assert.deepEqual(out.map((r) => r.kind), ['sample', 'workout']);
  assert.equal(out[0].payload.sourceName, 'Tom & Watch');
  assert.equal(out[1].payload.totalDistance, '5.1');
});

test('bank files: day-first dates, separate debit columns, and repeated purchases', () => {
  const o = { account: 'a', currency: 'NZD' };
  const a = P.bankRows(parseCsv('Date,Amount,Other Party,Description\n03/12/2026,-4.50,Cafe,Flat white\n03/12/2026,-4.50,Cafe,Flat white\n'), o);
  assert.equal(a.length, 2); assert.notEqual(a[0].id, a[1].id);
  assert.equal(a[0].payload.at, '2026-12-03');
  const b = P.bankRows(parseCsv('Transaction Date,Details,Debit,Credit\n2026-12-01,Rent,"1,250.00",\n2026-12-02,Pay,,99\n'), o);
  assert.deepEqual(b.map((r) => r.payload.amount), [-1250, 99]);
  assert.equal(P.bankRows(parseCsv('Date,Amount\n12/03/2026,-1\n'), { ...o, us: true })[0].payload.at, '2026-12-03');
  assert.equal(P.ofxRows('<CURDEF>USD<STMTTRN><DTPOSTED>20261201<TRNAMT>-5.00<FITID>9<NAME>Shop</STMTTRN>', o)[0].payload.currency, 'USD');
});

test('school pages, chat exports and markdown notes', () => {
  const [r] = P.schoolRows(P.htmlTables('<table><tr><th>Subject</th><th>Standard</th><th>Grade</th><th>Credits</th><th>Date</th></tr><tr><td>Maths</td><td>91578 Calculus</td><td>Merit</td><td>6</td><td>12 Aug 2026</td></tr></table>'), 'results');
  assert.deepEqual([r.payload.subject, r.payload.title, r.payload.result, r.payload.credits, r.payload.day], ['Maths', '91578 Calculus', 'Merit', 6, '2026-08-12']);
  const s = P.slackText('# #gap\nmembers: 3\n\n[Dec 16, 2026, 15:13] Zed: snow!\n    (a lot)  (3 replies, not expanded)\n    > [Dec 16, 2026, 15:20] Me: cool: yes\n[Dec 16, 2026, 15:21] X: X has joined the channel', 'gap', { tz: 'America/New_York', me: 'me' });
  assert.deepEqual(s.map((m) => [m.payload.from, m.payload.text, m.payload.mine, m.payload.at]), [['Zed', 'snow!\n(a lot)', false, '2026-12-16T20:13:00.000Z'], ['Me', 'cool: yes', true, '2026-12-16T20:20:00.000Z']]);
  assert.deepEqual(P.markdownNote('---\ntitle: "Call"\ndate: 2026-04-22\n---\n\n# Other\nhi', 'x.md'), { title: 'Call', text: '# Other\nhi', at: '2026-04-22', folder: undefined });
  assert.equal(P.metaText('caf\u00c3\u00a9'), 'café');
});

test('voice memo transcripts are found inside the audio file', () => {
  const j = Buffer.from(JSON.stringify({ attributedString: { runs: ['Buy ', 0, 'milk', 1], attributeTable: [] } })), len = Buffer.alloc(4); len.writeUInt32BE(j.length + 8);
  assert.equal(P.memoTranscript(Buffer.concat([Buffer.from('audio'), len, Buffer.from('tsrp'), j, Buffer.from('more')])), 'Buy milk');
  assert.equal(P.memoTranscript(Buffer.from('just audio')), undefined);
});

test('Emerge exports keep the time and set aside moves between your own accounts', () => {
  const r = P.emergeRows(parseCsv('Custom list\nFilters \nTransaction date (DD/MM/YYYY),Transaction time,Type,Title/Payee,State,Billing currency,Billing amount (and direction),Original currency,Original amount (and direction),Bank account balance,Purchase category\n16/01/2026,11:45 PM,purchase,Cafe,completed,NZD,-24.00,NZD,-24.00,17.50,Eats\n03/08/2026,08:53 AM,transfer,From: Primary,completed,NZD,30.00,,,30.00,\n02/01/2026,11:15 AM,bank,From: Smith A B,completed,NZD,40.00,,,41.50,\n02/01/2026,11:16 AM,purchase,Declined,failed,NZD,-9.00,,,41.50,\n'), { account: 'E', own: ['smith a b'] });
  assert.deepEqual(r.map((x) => [x.payload.at, x.payload.amount, x.payload.transfer]), [['2026-01-16T10:45:00.000Z', -24, false], ['2026-08-02T20:53:00.000Z', 30, true], ['2026-01-01T22:15:00.000Z', 40, true]]);
});

test('an Emerge export also gives the account, with the balance after its last finished payment', () => {
  const rows = parseCsv('Transaction date (DD/MM/YYYY),Transaction time,Type,Title/Payee,State,Billing currency,Billing amount (and direction),Bank account balance\n16/01/2026,11:45 PM,purchase,Cafe,completed,NZD,-24.00,17.50\n03/08/2026,08:53 AM,transfer,From: Primary,completed,NZD,30.00,47.50\n04/08/2026,09:00 AM,purchase,Shop,declined,NZD,-90.00,null\n');
  const [r, ...rest] = P.emergeAccount(rows, { account: 'Emerge Savings' });
  assert.equal(rest.length, 0);
  assert.deepEqual(normalise({ id: 7, source: 'emerge', kind: r.kind, payload: r.payload }), [['money_accounts', { raw_id: 7, account_id: 'Emerge Savings', name: 'Savings', institution: 'Emerge', type: 'SAVINGS', balance: 47.5, currency: 'NZD', updated_at: '2026-08-02T20:53:00.000Z', source: 'emerge' }]]);
  assert.equal(P.emergeAccount(rows, { account: 'Emerge Primary' })[0].payload.type, 'CHECKING');
  assert.deepEqual(P.emergeAccount([], { account: 'Emerge Primary' }), []);
});

test('Dosh statements: signs, times, and moves between your own money', () => {
  const h = '"Transaction ID","Date","Transaction Type","Sender/Receiver","Sender name/Receiver name","Additional Info","Note to Self","Description","Transaction status","Debit Amount","Credit Amount","Balance before","Balance after"\n';
  const r = P.doshRows(parseCsv('\ufeff' + h + '"T1","Date:23/01/2026 : Time:18:23:21","Purchase - Card","X","Burgers","","","Main transfer","Completed","8.50","0.00","1","0"\n"T2","Date:22/01/2026 : Time:18:36:31","Wallet to Wallet - Own","X","Me","From A To B","","Main transfer","Completed","100.00","0.00","1","0"\n"T3","Date:01/05/2024 : Time:22:00:09","Money added - Bank","X","","Account holder name: Smith A B; Account number: 1","","Main transfer","Completed","0.00","1.00","0","1"\n"T4","Date:01/05/2024 : Time:22:00:09","Money added - Bank","X","","Account holder name: Jones C; Account number: 1","","Main transfer","Completed","0.00","9.00","0","1"\n'), { account: 'D', own: ['smith a b'] });
  assert.deepEqual(r.map((x) => [x.id, x.payload.amount, x.payload.transfer]), [['T1', -8.5, false], ['T2', -100, true], ['T3', 1, true], ['T4', 9, false]]);
  assert.equal(r[0].payload.at, '2026-01-23T05:23:00.000Z');
  const pair = P.doshRows(parseCsv(h + '"T5","Date:29/05/2024 : Time:10:06:33","Purchase - Card","X","Bus","","","Reversed transfer","Completed","0.00","0.10","0","1"\n"T5","Date:29/05/2024 : Time:10:05:40","Purchase - Card","X","Bus","","","Main transfer","Completed","0.10","0.00","1","0"\n"T6","Date:29/05/2024 : Time:10:05:40","Money added","X","","","","Amount","Completed","-0.70","0.00","0","0"\n'), { account: 'D' });
  assert.deepEqual(pair.map((x) => x.payload.amount), [0.1, -0.1]);
  assert.equal(new Set(pair.map((x) => x.id)).size, 2);
});

test('flights use the local time of each airport', () => {
  const [f] = P.flightRows(parseCsv('Date,Airline,Flight,From,To,Canceled,Gate Departure (Scheduled),Gate Departure (Actual),Gate Arrival (Scheduled),Gate Arrival (Actual),Seat\n2025-02-28,AAL,82,AKL,LAX,false,2025-02-28T15:50,2025-02-28T15:38,2025-02-28T06:55,2025-02-28T07:32,14B\n'));
  assert.deepEqual([f.payload.at, f.payload.end], ['2025-02-28T02:38:00.000Z', '2025-02-28T15:32:00.000Z']);
});

test('Google Takeout: times, places, AI answers, and no ads', () => {
  assert.equal(P.takeoutTime('16 Aug 2026, 12:43:56\u202fNZDT'), '2026-08-15T23:43:56.000Z');
  assert.equal(P.takeoutTime('1 Sept 2026, 09:00:00 NZST'), '2026-08-31T21:00:00.000Z');
  const cell = (app, main, foot = '') => `<div class="outer-cell mdl"><div class="g"><div class="header-cell"><p class="mdl-typography--title">${app}<br></p></div><div class="content-cell mdl-typography--body-1">${main}</div><div class="content-cell mdl-typography--body-1 r"></div><div class="content-cell c">${foot}</div></div></div>`;
  const T = '28 Dec 2026, 01:49:58\u202fNZDT';
  const r = P.takeoutActivity([cell('Search', `Searched for\u00a0<a href="https://www.google.com/search?q=a">good &amp; coffee</a><br>${T}<br>`, 'At <a href="https://www.google.com/maps/@?api=1&amp;center=-36.8,174.8&amp;zoom=12">this area</a> - From <a href="x">your places</a> (Home)'),
    cell('Search', `Visited <a href="https://www.google.com/url?q=https://site.com/p?t=secret&amp;x=1">Site</a><br>${T}<br>`), cell('Search', `Visited <a href="https://www.google.com/url?q=https://accounts.google.com/x">Sign in</a><br>${T}<br>`),
    cell('YouTube', `Watched <a href="https://www.youtube.com/watch?v=1">Boats</a><br><a href="c">Channel</a><br>${T}<br>`), cell('YouTube', `Watched <a href="y">Ad</a><br>${T}<br>`, 'Details: From Google Ads'), cell('Maps', `Used Maps<br>${T}<br>`), cell('Maps', `Viewed<br>${T}<br>`),
    cell('Gemini Apps', `Prompted what is 2+2<br>${T}<br><p>It is 4.</p>`)].join(''));
  assert.deepEqual(r.map((x) => [x.source, x.kind]), [[undefined, 'search'], [undefined, 'activity'], ['youtube', 'watched'], ['ai-chats', 'session']]);
  assert.deepEqual([r[0].payload.query, r[0].payload.lat, r[0].payload.at_place, r[0].payload.at], ['good & coffee', -36.8, 'Home', '2026-12-27T12:49:58.000Z']);
  assert.equal(r[1].payload.url, 'https://site.com/p'); assert.equal(r[2].payload.detail, 'Channel'); assert.equal(r[3].payload.text, 'Me: what is 2+2\n\nAI: It is 4.');
});

test('app use from a phone: records are read out of the file, and the time in front is worked out', () => {
  const varint = (n) => { const o = []; do { o.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return Buffer.from(o); }, dbl = (x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b; };
  const rec = (app, on, at) => Buffer.concat([varint(3 << 3), varint(on ? 1 : 0), varint(4 << 3 | 1), dbl(at), varint(6 << 3 | 2), varint(app.length), Buffer.from(app)]);
  const file = (recs) => { const head = Buffer.alloc(32); head.write('SEGB'); head.writeInt32LE(recs.length, 4); const body = [], index = []; let at = 0; for (const [r, state] of recs) { const x = Buffer.concat([Buffer.alloc(8), r]), end = at + x.length, pad = (4 - (end % 4)) % 4, t = Buffer.alloc(16); t.writeInt32LE(end, 0); t.writeInt32LE(state, 4); index.unshift(t); body.push(x, Buffer.alloc(pad)); at = end + pad; } return Buffer.concat([head, ...body, Buffer.alloc(64), ...index]); };
  const f = file([[rec('com.burbn.instagram', true, 100), 1], [rec('com.example.gone', true, 105), 3], [rec('com.burbn.instagram', false, 160), 1], [rec('com.apple.springboard', true, 160), 1], [rec('com.example.ios.TideTimes', true, 170), 1], [rec('com.burbn.instagram', true, 200), 1], [rec('com.burbn.instagram', false, 200.4), 1], [rec('com.example.left', true, 300), 1], [rec('com.example.left', false, 300 + 5 * 3600), 1]]);
  assert.equal(P.segb(f).length, 8); assert.deepEqual(P.inFront(P.segb(f)), [{ app: 'com.burbn.instagram', a: 100, b: 160 }, { app: 'com.example.ios.TideTimes', a: 170, b: 200 }]);
  assert.deepEqual(P.segb(Buffer.from('nothing like it')), []); assert.deepEqual(P.segb(f.subarray(0, 60)), []); assert.deepEqual(P.inFront([Buffer.from([255])]), []);
  assert.deepEqual(['com.burbn.instagram', 'com.example.ios.TideTimes'].map(P.phoneApp), ['Instagram', 'Tide Times']);
});
