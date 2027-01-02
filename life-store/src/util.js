/** Make text safe for Postgres: no null bytes, no broken surrogate pairs. */
export function cleanText(s, max = 200_000) {
  if (s === null || s === undefined) return null;
  let t = String(s).slice(0, max);
  if (t.includes('\u0000')) t = t.replaceAll('\u0000', '');
  return t.toWellFormed();
}

/** The same, for a whole JSON value. Keys are sorted so the hash is stable. */
export function cleanJson(v) {
  if (typeof v === 'string') return cleanText(v, 2_000_000);
  if (Array.isArray(v)) return v.map(cleanJson);
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[cleanText(k)] = cleanJson(v[k]);
    return out;
  }
  if (typeof v === 'number' && !Number.isFinite(v)) return null;
  if (typeof v === 'bigint') return v.toString();
  return v ?? null;
}

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(typeof v === 'string' ? v.replace(/[, ]/g, '') : v);
  return Number.isFinite(n) ? n : null;
}

let zones = [{ from: 0, tz: 'UTC' }];
/** Where the owner lives over time, oldest first. A date with no time means midnight there. */
export function setZones(rows) { zones = rows.map((r) => ({ from: new Date(r.from_ts).getTime(), tz: r.tz })).sort((a, b) => a.from - b.from); }

function localMidnight(day) {
  const utc = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(utc)) return null;
  const tz = (zones.findLast((z) => z.from <= utc) || zones[0]).tz;
  const offset = (t) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(t).map((x) => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t; };
  return new Date(utc - offset(utc - offset(utc)));
}

/** Parse most date shapes, including Apple's "2026-11-13 07:12:00 +1300". Returns a Date or null. */
export function toDate(s) {
  if (s === null || s === undefined || s === '') return null;
  if (s instanceof Date) return Number.isNaN(s.getTime()) ? null : s;
  if (typeof s === 'number') return new Date(s < 1e11 ? s * 1000 : s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return localMidnight(s);
  const m = String(s).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*([+-]\d{2}):?(\d{2})$/);
  const d = new Date(m ? `${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}${m[3]}:${m[4]}` : s);
  const y = d.getUTCFullYear();
  return Number.isNaN(d.getTime()) || y < 1900 || y > 2200 ? null : d;
}

export const iso = (s) => toDate(s)?.toISOString() ?? null;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...' };

export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ' '; })
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/[\u200b-\u200f\u034f\ufeff\u00ad]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const sleep = (ms, signal) => new Promise((res, rej) => {
  if (signal?.aborted) return rej(signal.reason);
  const t = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(signal.reason); }, { once: true });
});

/** Run fn over items, a few at a time. */
export async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const n = i++; out[n] = await fn(items[n], n); }
  }));
  return out;
}

export const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
export const list = (s) => (Array.isArray(s) ? s : String(s || '').split(/[,\n]/)).map((x) => String(x).trim()).filter(Boolean);

/** RFC 4180 CSV into objects keyed by lower-cased header. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const src = String(text).replace(/^\ufeff/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  const full = rows.filter((r) => r.some((c) => c.trim()));
  if (!full.length) return [];
  // Bank files often start with a few summary lines, so the header is the first row with most of the columns.
  const width = Math.max(...full.map((r) => r.length));
  const at = Math.max(0, full.findIndex((r) => r.length >= Math.max(2, width - 1) && r.filter((c) => c.trim()).length >= Math.min(2, width)));
  const head = full[at].map((h) => h.trim().toLowerCase());
  return full.slice(at + 1).map((r) => Object.fromEntries(head.map((h, i) => [h || `col${i}`, (r[i] ?? '').trim()])));
}

/** Keeps the answer to a question that is slow to ask and seldom changes. One that came back quickly is asked again every time, so nothing small is ever out of date. */
export function unhurried(ask, { ms = 10 * 60_000, slow = 50, clock = () => performance.now() } = {}) {
  let kept = null;
  return async (key = '') => {
    if (kept && kept.key === key && clock() - kept.at < ms) return kept.answer;
    const began = clock(), answer = await ask(); kept = clock() - began > slow ? { key, at: clock(), answer } : null; return answer;
  };
}
