/** Pure helpers for the Mac agent. No file or network access here, so all of it can be tested anywhere. */
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);
export const APPLE_EPOCH = 978307200;
export const appleTime = (s) => (s === null || s === undefined ? null : new Date((Number(s) + APPLE_EPOCH) * 1000).toISOString());

/* ---------- browsing ---------- */

const SEARCH = [[/(^|\.)google\.[a-z.]+$/, 'q', /^\/(search|maps|imghp)/], [/(^|\.)bing\.com$/, 'q', /^\/search/], [/(^|\.)duckduckgo\.com$/, 'q', /./], [/(^|\.)youtube\.com$/, 'search_query', /^\/results/], [/(^|\.)reddit\.com$/, 'q', /search/], [/(^|\.)github\.com$/, 'q', /^\/search/], [/(^|\.)amazon\.[a-z.]+$/, 'k', /^\/s/]];
const PRIVATE_HOST = /(^|[.-])(login|signin|auth|sso|oauth|accounts?|id|idp|secure|bank|banking|passwords?|vault|okta|1password|lastpass|bitwarden|vaultwarden)([.-]|$)/i;
const PRIVATE_PATH = /\/(log-?in|sign-?in|sign-?up|oauth2?|auth|sso|reset|password|verify|confirm|invite|magic|token|callback|unsubscribe)(\/|$|[-_])/i;

/** Drops sign-in and banking pages, and removes query strings, which can hold login tokens. Returns null to skip. */
export function cleanVisit(url, blocked = []) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username) return null;
  const host = u.hostname.toLowerCase();
  if (PRIVATE_HOST.test(host) || PRIVATE_PATH.test(u.pathname) || blocked.some((b) => host === b || host.endsWith('.' + b))) return null;
  const rule = SEARCH.find(([h, , p]) => h.test(host) && p.test(u.pathname));
  const search = rule ? u.searchParams.get(rule[1]) || undefined : undefined;
  const v = /(^|\.)youtube\.com$/.test(host) && u.searchParams.get('v');
  // Long random path parts are usually private share or session keys.
  const path = u.pathname.split('/').map((p) => (/^[\w-]{60,}$/.test(p) ? '...' : p)).join('/');
  return { url: `${u.origin}${path}${v ? `?v=${v}` : ''}`, search };
}

/* ---------- messages ---------- */

/** Newer iMessages keep their text in an archived NSAttributedString. The plain string follows the first NSString marker. */
export function attributedText(blob) {
  if (!blob) return null;
  const b = Buffer.from(blob);
  let i = b.indexOf('NSString');
  if (i < 0) return null;
  i = b.indexOf(0x2b, i + 8);
  if (i < 0) return null;
  let n = b[i + 1], at = i + 2;
  if (n === 0x81) { n = b.readUInt16LE(at); at += 2; } else if (n === 0x82) { n = b.readUInt32LE(at); at += 4; }
  return b.subarray(at, at + n).toString('utf8').replaceAll('\ufffc', '').trim() || null;
}

export const handleKey = (h) => (String(h).includes('@') ? String(h).trim().toLowerCase() : String(h).replace(/\D/g, '').slice(-8));

/* ---------- Apple Notes ---------- */

/** A note body is gzipped protobuf. The text sits at field 2, then 3, then 2. */
export function noteText(blob) {
  let b;
  try { b = zlib.gunzipSync(Buffer.from(blob)); } catch { return null; }
  for (const want of [2, 3, 2]) { b = field(b, want); if (!b) return null; }
  return b.toString('utf8').replaceAll('\ufffc', '').trim();
}
function field(b, want) {
  let i = 0;
  const varint = () => { let r = 0, m = 1, x; do { x = b[i++]; r += (x & 127) * m; m *= 128; } while (x > 127 && i < b.length); return r; };
  while (i < b.length) {
    const tag = varint(), type = tag & 7, no = Math.floor(tag / 8);
    if (type === 2) { const n = varint(); if (no === want) return b.subarray(i, i + n); i += n; } else if (type === 0) varint(); else if (type === 1) i += 8; else if (type === 5) i += 4; else return null;
  }
  return null;
}

/** Voice Memos keeps its transcript as JSON inside the audio file, after a "tsrp" marker. */
export function memoTranscript(file) {
  const b = Buffer.from(file), i = b.lastIndexOf('tsrp');
  if (i < 0) return undefined;
  const from = b.indexOf('{', i);
  if (from < 0 || from - i > 64) return undefined;
  const end = i - 4 + b.readUInt32BE(i - 4);
  try { const runs = JSON.parse(b.subarray(from, end).toString('utf8')).attributedString; return (Array.isArray(runs) ? runs : runs?.runs || []).filter((x) => typeof x === 'string').join('').trim() || undefined; } catch { return undefined; }
}

/* ---------- AI chats ---------- */

const SECRETS = [/\b(sk|pk|rk)[-_](live|test|ant|proj|or)?[-_]?[\w-]{16,}/g, /\bgh[pousr]_\w{20,}/g, /\bgithub_pat_\w{20,}/g, /\bxox[abeprs]-[\w-]{10,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[\w-]{30,}/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g, /\blife_(ingest|read|admin)_[\w-]{20,}/g, /\b(app|user)_token_\w{12,}/g, /\bya29\.[\w-]{20,}/g, /\b1\/\/[\w-]{30,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, /(?<=\bBearer\s)[\w.~+/-]{16,}=*/g, /(?<=:\/\/[^\s:/@]{1,60}:)[^\s@/]{3,}(?=@)/g, /(?<=\b\w*(?:PASSWORD|SECRET|TOKEN|API_?KEY)\w*["']?\s*[=:]\s*["']?)[^\s"',;]{8,}/gi];
export const redact = (s) => SECRETS.reduce((t, re) => t.replace(re, '[secret removed]'), String(s));

const textOf = (c) => (typeof c === 'string' ? c : (c || []).filter((x) => ['text', 'input_text', 'output_text'].includes(x.type)).map((x) => x.text).join('\n'));
const strip = (s) => s.replace(/<(system-reminder|local-command-\w+|command-\w+|environment_context|user_instructions|INSTRUCTIONS)\b[^>]*>[\s\S]*?<\/\1>/g, '').trim();

/** One Claude Code or Codex session log into a readable conversation. Tool calls and output are left out. */
export function aiSession(jsonl) {
  const turns = [];
  let title, project, at, end;
  for (const line of jsonl.split('\n')) {
    if (!line) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.type === 'custom-title') title = d.customTitle;
    if (d.type === 'summary' && !title) title = d.summary;
    if (d.type === 'session_meta') project ||= d.payload?.cwd;
    project ||= d.cwd;
    const m = d.type === 'user' || d.type === 'assistant' ? (d.isMeta || d.isSidechain ? null : d.message) : d.type === 'response_item' && d.payload?.type === 'message' ? d.payload : null;
    if (!m || !['user', 'assistant'].includes(m.role)) continue;
    const text = strip(textOf(m.content));
    if (!text || (d.type === 'response_item' && m.role === 'user' && /^(<|# AGENTS\.md)/.test(text))) continue;
    at ||= d.timestamp; end = d.timestamp || end;
    turns.push(`${m.role === 'user' ? 'Me' : 'AI'}: ${text}`);
  }
  if (!turns.some((t) => t.startsWith('Me: '))) return null;
  const first = turns.find((t) => t.startsWith('Me: ')).slice(4);
  return { title: redact(title || first).replace(/\s+/g, ' ').slice(0, 120), project: project?.split('/').pop(), path: project, at, end, messages: turns.length, text: redact(turns.join('\n\n')).slice(0, 300_000) };
}

/* ---------- Markdown notes ---------- */

export function markdownNote(text, name) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const meta = Object.fromEntries((m?.[1] || '').split(/\r?\n/).map((l) => l.match(/^(\w[\w-]*):\s*(.*)$/)).filter(Boolean).map(([, k, v]) => [k.toLowerCase(), v.replace(/^["']|["']$/g, '')]));
  const body = m ? text.slice(m[0].length) : text;
  return { title: meta.title || body.match(/^#\s+(.+)$/m)?.[1] || name.replace(/\.md$/i, ''), text: body.trim(), at: meta.date && /^\d{4}-\d{2}-\d{2}/.test(meta.date) ? meta.date : undefined, folder: meta.folder };
}

/* ---------- one-off imports ---------- */

const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, k, v]) => [k, v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&')]));

/** Reads Apple's export.xml a line at a time, because it is often over a gigabyte. */
export async function* appleHealth(lines) {
  let w = null;
  for await (const line of lines) {
    const l = line.trimStart();
    if (l.startsWith('<Record ')) {
      const a = attrs(l);
      yield { kind: 'sample', id: hash([a.type, a.startDate, a.endDate, a.sourceName, a.value].join('|')), payload: { type: a.type, startDate: a.startDate, endDate: a.endDate, sourceName: a.sourceName, value: a.value, unit: a.unit } };
    } else if (l.startsWith('<Workout ')) {
      const { device, sourceVersion, ...a } = attrs(l);
      w = a;
      if (l.trimEnd().endsWith('/>')) { yield workout(w); w = null; }
    } else if (w && l.startsWith('<WorkoutStatistics ')) {
      const a = attrs(l);
      if (/ActiveEnergyBurned$/.test(a.type)) { w.totalEnergyBurned = a.sum; w.totalEnergyBurnedUnit = a.unit; }
      if (/Distance/.test(a.type)) { w.totalDistance = a.sum; w.totalDistanceUnit = a.unit; }
    } else if (w && l.startsWith('</Workout>')) { yield workout(w); w = null; }
  }
}
const workout = (w) => ({ kind: 'workout', id: hash([w.workoutActivityType, w.startDate, w.endDate].join('|')), payload: w });

export function parseDay(s, us = false) {
  const t = String(s || '').trim();
  let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/) || t.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) { const [d, mo] = us ? [m[2], m[1]] : [m[1], m[2]]; return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`; }
  m = t.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{2,4})/);
  if (m) { const i = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3; if (Number.isInteger(i) && i >= 0) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(i + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return null;
}

const money = (v) => { const s = String(v ?? '').trim(); if (!s) return null; const n = Number(s.replace(/[^\d.-]/g, '')); return Number.isFinite(n) && /\d/.test(s) ? (/^\(.*\)$/.test(s) ? -Math.abs(n) : n) : null; };
const find = (row, ...names) => { for (const n of names) for (const k of Object.keys(row)) if ((k === n || k.replace(/[^a-z ]/g, '').trim() === n) && row[k] !== '') return row[k]; return undefined; };

/** Any bank's CSV: finds the date, amount and description columns by their usual names. */
export function bankRows(rows, { account, currency, us }) {
  const seen = {};
  return rows.map((r) => {
    const day = parseDay(find(r, 'date', 'transaction date', 'trans date', 'date processed', 'posting date', 'created on', 'completed date'), us);
    let amount = money(find(r, 'amount', 'value', 'transaction amount', 'amount nzd'));
    if (amount === null) { const out = money(find(r, 'debit', 'debit amount', 'money out', 'withdrawal', 'withdrawals')), inn = money(find(r, 'credit', 'credit amount', 'money in', 'deposit', 'deposits')); amount = out ? -Math.abs(out) : inn; }
    if (!day || amount === null) return null;
    const merchant = find(r, 'payee', 'other party', 'merchant', 'name');
    const description = [merchant, find(r, 'description', 'details', 'memo', 'particulars', 'narrative'), find(r, 'reference'), find(r, 'code')].filter(Boolean).join(' ');
    const base = [account, day, amount, description].join('|');
    seen[base] = (seen[base] || 0) + 1; // two identical coffees on one day are two transactions
    return { kind: 'tx', id: hash(`${base}|${seen[base]}`), payload: { account, at: day, amount, currency: find(r, 'currency') || currency, description, merchant, category: find(r, 'category') } };
  }).filter(Boolean);
}

const emergeCol = (r) => (...n) => { for (const k of Object.keys(r)) if (n.some((x) => k.startsWith(x)) && r[k] !== '') return r[k]; };
const emergeDone = (col) => /completed|settled/i.test(col('state') || 'completed');
function emergeAt(col, tz) {
  const day = parseDay(col('transaction date')), t = String(col('transaction time') || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number), hour = t ? (Number(t[1]) % 12) + (/pm/i.test(t[3]) ? 12 : 0) : 12;
  return zoned(y, m - 1, d, hour, t ? Number(t[2]) : 0, tz);
}

/** One account's CSV from Emerge. Moves between your own accounts are marked, so they are not counted as spending. */
export function emergeRows(rows, { account, own = [], tz = 'Pacific/Auckland' }) {
  return rows.map((r) => {
    const col = emergeCol(r), day = parseDay(col('transaction date')), amount = money(col('billing amount')), at = emergeAt(col, tz);
    if (!at || amount === null || !emergeDone(col)) return null;
    const title = col('title/payee') || '', type = col('type') || '';
    return { kind: 'tx', id: hash([account, day, col('transaction time'), title, amount, col('bank account balance')].join('|')), payload: { account, at, amount, currency: col('billing currency') || 'NZD', description: [title, col('reference'), col('notes')].filter(Boolean).join(' '), merchant: title, category: col('purchase category') || type, transfer: /^(transfer|top_up)$/i.test(type) || own.some((o) => title.toLowerCase().includes(o.toLowerCase())), original: col('original currency') && `${col('original amount')} ${col('original currency')}` } };
  }).filter(Boolean);
}

/** The account itself, with its balance after the last payment in the file. It has the shape and kind of an Akahu account, so Money reads it the same way. */
export function emergeAccount(rows, { account, tz = 'Pacific/Auckland' }) {
  for (const r of [...rows].reverse()) {
    const col = emergeCol(r), at = emergeAt(col, tz), balance = money(col('bank account balance'));
    if (at && balance !== null && emergeDone(col)) return [{ kind: 'akahu/account', id: account, payload: { _id: account, name: account.replace(/^Emerge /, ''), connection: { name: 'Emerge' }, type: /saving/i.test(account) ? 'SAVINGS' : 'CHECKING', balance: { current: balance, currency: col('billing currency') || 'NZD' }, refreshed: { balance: at } } }];
  }
  return [];
}

const AIRPORT_TZ = { AKL: 'Pacific/Auckland', WLG: 'Pacific/Auckland', CHC: 'Pacific/Auckland', ZQN: 'Pacific/Auckland', DUD: 'Pacific/Auckland', NPE: 'Pacific/Auckland', NSN: 'Pacific/Auckland', TRG: 'Pacific/Auckland', KKE: 'Pacific/Auckland', SYD: 'Australia/Sydney', MEL: 'Australia/Melbourne', BNE: 'Australia/Brisbane', OOL: 'Australia/Brisbane', PER: 'Australia/Perth', NAN: 'Pacific/Fiji', HNL: 'Pacific/Honolulu', LAX: 'America/Los_Angeles', SFO: 'America/Los_Angeles', SEA: 'America/Los_Angeles', SAN: 'America/Los_Angeles', LAS: 'America/Los_Angeles', DEN: 'America/Denver', PHX: 'America/Phoenix', AUS: 'America/Chicago', DFW: 'America/Chicago', IAH: 'America/Chicago', ORD: 'America/Chicago', JFK: 'America/New_York', LGA: 'America/New_York', EWR: 'America/New_York', BOS: 'America/New_York', BTV: 'America/New_York', IAD: 'America/New_York', DCA: 'America/New_York', PHL: 'America/New_York', ATL: 'America/New_York', MIA: 'America/New_York', CLT: 'America/New_York', DTW: 'America/New_York', YYZ: 'America/Toronto', YUL: 'America/Toronto', YVR: 'America/Vancouver', LHR: 'Europe/London', LGW: 'Europe/London', CDG: 'Europe/Paris', AMS: 'Europe/Amsterdam', FRA: 'Europe/Berlin', SIN: 'Asia/Singapore', HKG: 'Asia/Hong_Kong', SZX: 'Asia/Shanghai', PVG: 'Asia/Shanghai', NRT: 'Asia/Tokyo', HND: 'Asia/Tokyo', ICN: 'Asia/Seoul', DXB: 'Asia/Dubai', DOH: 'Asia/Qatar' };

/** The Flighty app's export. Its times are local to each airport, with no zone given. */
export function flightRows(rows) {
  const when = (t, airport) => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? zoned(+m[1], m[2] - 1, +m[3], +m[4], +m[5], AIRPORT_TZ[airport] || 'UTC') : undefined; };
  return rows.filter((r) => r.date && r.flight).map((r) => {
    const g = (x, y) => r[`${x} (actual)`] || r[`${x} (scheduled)`] || r[`${y} (actual)`] || r[`${y} (scheduled)`];
    return { kind: 'note', id: `flight/${r['flight flighty id'] || hash(r.date + r.airline + r.flight)}`, payload: { title: `Flight ${r.airline} ${r.flight}, ${r.from} to ${r.to}${/true/i.test(r.canceled) ? ' (cancelled)' : ''}`, at: when(g('gate departure', 'take off'), r.from) || r.date, end: when(g('gate arrival', 'landing'), r.to), folder: 'Flights',
      text: [`${r.date}: ${r.airline} ${r.flight} from ${r.from} to ${r.to}`, r['aircraft type name'], r.seat && `Seat ${r.seat} ${r['seat type'] || ''} ${r['cabin class'] || ''}`.trim(), r['flight reason'], r.notes].filter(Boolean).join('\n') } };
  });
}

/** Statements from Dosh. Each wallet has its own statement, so moves between them, and top-ups from yourself, are marked. */
export function doshRows(rows, { account, own = [], tz = 'Pacific/Auckland' }) {
  return rows.map((r) => {
    const m = String(r.date || '').match(/(\d{2})\/(\d{2})\/(\d{4}).*?(\d{2}):(\d{2}):(\d{2})/), out = money(r['debit amount']) || 0, inn = money(r['credit amount']) || 0;
    if (!m || (!out && !inn) || !/completed/i.test(r['transaction status'] || '')) return null;
    const type = r['transaction type'] || '', name = r['sender name/receiver name'] || '', info = r['additional info'] || '', note = r['note to self'] || '';
    const mine = /- own$/i.test(type) || own.some((o) => `${name} ${info}`.toLowerCase().includes(o.toLowerCase()));
    // Refunds share the ID of the purchase. "Amount" lines only explain a top-up fee and never touch the balance.
    const line = String(r.description || 'Main transfer').toLowerCase();
    if (line === 'amount') return null;
    return { kind: 'tx', id: r['transaction id'] + (line === 'main transfer' ? '' : `/${line}/${m[0]}`), payload: { account, at: zoned(+m[3], m[2] - 1, +m[1], +m[4], +m[5], tz), amount: Math.round((inn - out) * 100) / 100, currency: 'NZD', description: [name, info, note].filter(Boolean).join(' '), merchant: /purchase/i.test(type) ? name : undefined, category: type, transfer: mine } };
  }).filter(Boolean);
}

export function ofxRows(text, { account, currency }) {
  const cur = text.match(/<CURDEF>([A-Z]{3})/)?.[1] || currency;
  return text.split(/<STMTTRN>/i).slice(1).map((t) => {
    const g = (k) => t.match(new RegExp(`<${k}>([^<\\r\\n]*)`, 'i'))?.[1].trim();
    const day = parseDay(g('DTPOSTED')), amount = money(g('TRNAMT'));
    return day && amount !== null ? { kind: 'tx', id: hash(`${account}|${g('FITID') || [day, amount, g('NAME')].join('|')}`), payload: { account, at: day, amount, currency: cur, description: [g('NAME'), g('MEMO')].filter(Boolean).join(' '), merchant: g('NAME') } } : null;
  }).filter(Boolean);
}

export function htmlTables(html) {
  const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
  return [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].flatMap(([t]) => {
    const rows = [...t.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].map(([r]) => [...r.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => text(c[1])));
    const head = rows.shift()?.map((h) => h.toLowerCase());
    return head?.length > 1 ? rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(r.map((c, i) => [head[i] || `col${i}`, c]))) : [];
  });
}

export function schoolRows(rows, type) {
  return rows.map((r) => {
    const title = find(r, 'title', 'assessment', 'standard', 'description', 'name', 'exam');
    const result = find(r, 'result', 'grade', 'mark', 'score', 'attendance', 'status');
    if (!title && !result) return null;
    return { kind: 'school', id: hash(`${type}|${JSON.stringify(r)}`), payload: { type, day: parseDay(find(r, 'date', 'day', 'due', 'published')), subject: find(r, 'subject', 'course', 'class'), title, result, credits: money(find(r, 'credits', 'credit')), meta: r } };
  }).filter(Boolean);
}

/** The offset of a named zone at a local wall-clock time. */
export function zoned(y, mo, d, h, mi, tz) {
  const utc = Date.UTC(y, mo, d, h, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(utc).map((x) => [x.type, +x.value]));
  return new Date(utc - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - utc)).toISOString();
}

/** Text exports shaped like "[Dec 16, 2026, 15:13] Name: message", with replies behind "    > ". */
export function slackText(text, channel, { tz = 'UTC', me } = {}) {
  const out = [], seen = {};
  const months = 'JanFebMarAprMayJunJulAugSepOctNovDec';
  for (const line of text.split('\n')) {
    const m = line.match(/^(\s*>\s)?\[([A-Z][a-z]{2}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d{2})\] (.+?): (.*)$/);
    if (m) out.push({ at: zoned(+m[4], months.indexOf(m[2]) / 3, +m[3], +m[5] % 24, +m[6], tz), from: m[7], text: m[8] });
    else if (out.length && line.trim() && !/^(members|messages|purpose|topic):/.test(line)) out.at(-1).text += '\n' + line.trim();
  }
  return out.filter((x) => !/has joined the channel$/.test(x.text)).map((x) => {
    const base = [channel, x.at, x.from, x.text].join('|');
    seen[base] = (seen[base] || 0) + 1;
    return { kind: 'message', id: hash(`${base}|${seen[base]}`), payload: { chat: `#${channel}`, chat_id: channel, from: x.from, mine: !!me && x.from.toLowerCase() === me.toLowerCase(), text: x.text.replace(/\s+\(\d+ replies, not expanded\)$/, ''), at: x.at } };
  });
}

/** Facebook and Instagram write UTF-8 text as if each byte were a character. */
export const metaText = (s) => { const t = String(s ?? ''); return /[\u0080-\u00ff]/.test(t) && !/[^\u0000-\u00ff]/.test(t) ? Buffer.from(t, 'latin1').toString('utf8') : t; };

/* ---------- Google Takeout ---------- */

const ZONES = { NZDT: 13, NZST: 12, AEDT: 11, AEST: 10, ACST: 9.5, AWST: 8, SGT: 8, HKT: 8, JST: 9, IST: 5.5, CEST: 2, CET: 1, BST: 1, GMT: 0, UTC: 0, EDT: -4, EST: -5, CDT: -5, CST: -6, MDT: -6, MST: -7, PDT: -7, PST: -8 };
/** Takeout prints every time in the zone of the day you exported, even for the other half of the year. So trust the label, not the date. */
export function takeoutTime(s) {
  const m = String(s).replace(/\s+/g, ' ').match(/(\d{1,2}) ([A-Z][a-z]{2})[a-z]* (\d{4}), (\d{1,2}):(\d{2}):(\d{2}) ?([AP]M)? ?([A-Z]{2,5})?/i);
  if (!m) return null;
  const mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3, h = m[7] ? (+m[4] % 12) + (/pm/i.test(m[7]) ? 12 : 0) : +m[4];
  if (!Number.isInteger(mo) || mo < 0 || !(m[8] in ZONES)) return null;
  return new Date(Date.UTC(+m[3], mo, +m[1], h, +m[5], +m[6]) - ZONES[m[8]] * 3_600_000).toISOString();
}

const plain = (h) => h.replace(/<(br|\/p|\/li|\/h\d|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;|&emsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[^\S\n]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
const WORTH = /^(Searched for|Visited|Watched|Viewed(?! an ad)|Directions to|Said|You asked|Asked|Prompted|Liked|Subscribed to|Translated|Listened to|Defined|Played|Shared|Read|Saved|Reviewed) /;

/** One "My Activity" or YouTube history page. Drops ads, app opens and other noise. */
export function takeoutActivity(html, { product, blocked = [] } = {}) {
  const out = [];
  for (const cell of html.split('<div class="outer-cell').slice(1)) {
    const app = plain(cell.match(/mdl-typography--title">([\s\S]*?)<\/p>/)?.[1] || product || ''), main = cell.match(/mdl-typography--body-1">([\s\S]*?)<\/div>\s*<div class="content-cell/)?.[1];
    if (!main || /From Google Ads/.test(cell)) continue;
    const t = main.match(/(?:^|<br>)\s*(\d{1,2}\s\w+\s\d{4},\s[\d:]+\s(?:[AP]M\s)?[A-Z]{2,5})\s*(?:<br>|$)/), at = t && takeoutTime(t[1]);
    if (!at) continue;
    const head = main.slice(0, t.index), rest = plain(main.slice(t.index + t[0].length)), line = plain(head.split('<br>')[0]).replace(/\n/g, ' ');
    const verb = `${line} `.match(WORTH)?.[1];
    if (!verb) continue;
    const what = line.slice(verb.length).trim(), href = head.match(/<a href="([^"]*)"/)?.[1]?.replace(/&amp;/g, '&');
    if (!what || /^https?:/.test(what) && verb === 'Watched') continue;
    const area = cell.match(/center=(-?[\d.]+)(?:,|%2C)(-?[\d.]+)/i), place = area && { lat: +area[1], lon: +area[2], at_place: plain(cell.match(/your places<\/a>\s*\(([^)]*)\)/)?.[1] || '') || undefined };
    const id = `${app}/${hash([at, line, href].join('|'))}`, details = head.split('<br>').slice(1).map(plain).filter(Boolean).join('\n') || undefined;
    if (verb === 'Prompted' || (app === 'AI Mode' && rest)) out.push({ source: 'ai-chats', kind: 'session', id: `google/${id}`, payload: { app: app === 'AI Mode' ? 'Google AI Mode' : 'Gemini', title: redact(what).slice(0, 120), at, messages: rest ? 2 : 1, text: redact(`Me: ${what}${rest ? `\n\nAI: ${rest.replace(/^Your prompt:[\s\S]*?Search.s response:\s*/, '')}` : ''}`).slice(0, 200_000) } });
    else if (verb === 'Watched') out.push({ source: 'youtube', kind: 'watched', id: `${at}/${href}`, payload: { title: what, url: href, detail: details, at, type: 'YouTube' } });
    else if (verb === 'Searched for') out.push({ kind: 'search', id, payload: { query: what, engine: app, at, ...place } });
    else {
      let url;
      if (href) { let to = href; try { const u = new URL(href); if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url') to = u.searchParams.get('q') || href; } catch { /* keep as it is */ } url = cleanVisit(to, blocked)?.url; if (!url && verb === 'Visited') continue; }
      if (verb === 'Visited' && what === app) continue;
      out.push({ kind: 'activity', id, payload: { title: line, app, url, detail: [details, rest].filter(Boolean).join('\n').slice(0, 4000) || undefined, at, ...place } });
    }
  }
  return out;
}

/* ---------- app use on the owner's other Apple devices ---------- */

/** One of Apple's SEGB files: the newest kind keeps an index at the end, saying where each record stops. Gives the bytes of every record still there. */
export function segb(b) {
  if (b.length < 32 || b.toString('latin1', 0, 4) !== 'SEGB') return [];
  const n = b.readInt32LE(4), index = b.length - 16 * n, out = []; if (n <= 0 || index < 32) return [];
  const ends = Array.from({ length: n }, (_, i) => ({ end: b.readInt32LE(index + i * 16), state: b.readInt32LE(index + i * 16 + 4) })).filter((x) => x.end > 0 && 32 + x.end <= index).sort((x, y) => x.end - y.end);
  let at = 32; for (const { end, state } of ends) { if (state === 1 && 32 + end > at + 8) out.push(b.subarray(at + 8, 32 + end)); at = (32 + end + 3) & ~3; }
  return out;
}
/** The numbered fields of a protobuf message, one deep. */
export function fields(b) {
  const out = {}; let i = 0; const varint = () => { let r = 0n, s = 0n, c; do { c = b[i++]; if (c === undefined) throw new Error('cut short'); r |= BigInt(c & 127) << s; s += 7n; } while (c > 127); return Number(r); };
  while (i < b.length) { const k = varint(), f = k >>> 3, w = k & 7; if (w === 0) out[f] = varint(); else if (w === 1) { out[f] = b.readDoubleLE(i); i += 8; } else if (w === 5) { out[f] = b.readFloatLE(i); i += 4; } else if (w === 2) { const n = varint(); out[f] = b.subarray(i, i += n); } else throw new Error('not a message'); }
  return out;
}
/** Not something anyone uses: the lock screen, the home screen, and things that sit on top of the app in front. */
const NOT_USE = /^com\.apple\.(springboard|SleepLockScreen|ScreenSaver|LocalAuthentication|LocalAuthenticationUIService|ScreenshotServicesService|SpringBoard\.|InCallService\.lock|PosterBoard|loginwindow|ClockAngel|AccessibilityUIServer|control-center|siri\.parsec)/i;
/** Which app was in front and for how long, from "came forward" and "went back" records: [{app, a, b}] in Apple's seconds. */
export function inFront(records) {
  const seen = records.flatMap((r) => { try { const f = fields(r); return f[4] && f[6] ? [{ at: f[4], app: f[6].toString('utf8'), on: f[3] === 1 }] : []; } catch { return []; } }).sort((x, y) => x.at - y.at || x.on - y.on), out = []; let now = null;
  const close = (at) => { if (now && at - now.at >= 1 && at - now.at < 4 * 3600 && !NOT_USE.test(now.app)) out.push({ app: now.app, a: now.at, b: at }); now = null; };
  for (const e of seen) { if (e.on) { if (now?.app === e.app) continue; close(e.at); now = e; } else if (now?.app === e.app) close(e.at); }
  return out;
}
export const PHONE_APPS = { 'com.burbn.instagram': 'Instagram', 'com.google.ios.youtube': 'YouTube', 'com.zhiliaoapp.musically': 'TikTok', 'com.toyopagroup.picaboo': 'Snapchat', 'net.whatsapp.WhatsApp': 'WhatsApp', 'com.apple.mobilesafari': 'Safari', 'com.apple.MobileSMS': 'Messages', 'com.apple.mobilephone': 'Phone', 'com.apple.InCallService': 'Phone', 'com.apple.mobileslideshow': 'Photos', 'com.apple.camera': 'Camera', 'com.apple.Preferences': 'Settings', 'com.apple.mobilenotes': 'Notes', 'com.apple.mobilemail': 'Mail', 'com.apple.mobilecal': 'Calendar', 'com.apple.Music': 'Music', 'com.apple.Maps': 'Maps', 'com.apple.AppStore': 'App Store', 'com.apple.reminders': 'Reminders', 'com.google.Gmail': 'Gmail', 'com.google.Maps': 'Google Maps', 'com.google.chrome.ios': 'Chrome', 'org.mozilla.ios.Firefox': 'Firefox', 'com.hammerandchisel.discord': 'Discord', 'com.tinyspeck.chatlyio': 'Slack', 'com.linkedin.LinkedIn': 'LinkedIn', 'com.atebits.Tweetie2': 'X', 'com.reddit.Reddit': 'Reddit', 'com.burbn.barcelona': 'Threads', 'com.apple.iBooks': 'Books', 'com.apple.sidecar': 'Sidecar', 'com.facebook.Facebook': 'Facebook', 'com.facebook.Messenger': 'Messenger', 'com.spotify.client': 'Spotify', 'com.openai.chat': 'ChatGPT', 'com.anthropic.claude': 'Claude', 'com.ubercab.UberClient': 'Uber', 'com.ubercab.UberEats': 'Uber Eats', 'com.netflix.Netflix': 'Netflix', 'io.robbie.HomeAssistant': 'Home Assistant', 'com.supercell.magic': 'Clash of Clans' };
export const phoneApp = (id) => PHONE_APPS[id] || id.split('.').filter((x) => !/^(ios|app|iphone|mobile|prod|release)$/i.test(x)).at(-1).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
