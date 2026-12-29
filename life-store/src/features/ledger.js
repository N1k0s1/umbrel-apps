const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const MAX = 12 * 1024 * 1024, DAY = 86_400_000;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/**
 * What goes with a payment: who shares it, what people owe, and its receipts.
 * A share is a debt that belongs to a payment. life.my_spending takes shares off, so mine is what the owner really spent.
 * Money that settles a debt is not income either. The bytes of a receipt are in a table of their own, so nothing loads them by accident.
 */
const SQL = `
CREATE TABLE mine.debts (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, raw_id bigint, amount numeric NOT NULL CHECK (amount > 0), currency text NOT NULL, i_owe boolean NOT NULL DEFAULT false, note text, day date NOT NULL, settled_at timestamptz, paid_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.debts (raw_id, person_id) WHERE raw_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ON mine.debts (person_id);
CREATE TABLE mine.receipt_files (id bigserial PRIMARY KEY, bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mine.receipts (
  id bigserial PRIMARY KEY, raw_id bigint NOT NULL, file_id bigint REFERENCES mine.receipt_files, email bigint, name text NOT NULL, type text NOT NULL, size int,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.receipts (raw_id);
-- Suggestions the owner said no to.
CREATE TABLE mine.skips (id bigserial PRIMARY KEY, key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE VIEW life.my_spending AS
  SELECT s.*, coalesce(o.amount, 0) AS theirs, s.amount + coalesce(o.amount, 0) - least(greatest(s.amount, 0), coalesce(p.amount, 0)) AS mine FROM life.spending s
  LEFT JOIN (SELECT raw_id, sum(amount) AS amount FROM mine.debts WHERE deleted_at IS NULL AND NOT i_owe AND raw_id IS NOT NULL GROUP BY 1) o ON o.raw_id = s.raw_id
  LEFT JOIN (SELECT paid_by, sum(amount) AS amount FROM mine.debts WHERE deleted_at IS NULL AND NOT i_owe AND paid_by IS NOT NULL AND settled_at IS NOT NULL GROUP BY 1) p ON p.paid_by = s.raw_id;
CREATE OR REPLACE VIEW life.budgets AS
  SELECT m.month, b.category, b.amount AS budget, coalesce((SELECT -sum(s.mine) FROM life.my_spending s WHERE s.month = m.month AND s.category = b.category AND s.counts AND s.currency = coalesce((SELECT value #>> '{}' FROM core.settings WHERE key = 'currency'), 'NZD')), 0) AS spent
  FROM mine.budgets b, (SELECT DISTINCT month FROM life.spending) m WHERE b.deleted_at IS NULL;
CREATE VIEW life.owed AS
  WITH RECURSIVE who AS (SELECT p.id AS was, p.id, p.merged_into FROM mine.people p WHERE p.id IN (SELECT person_id FROM mine.debts) UNION ALL SELECT w.was, p.id, p.merged_into FROM who w JOIN mine.people p ON p.id = w.merged_into)
  SELECT d.id, p.id AS person_id, coalesce(p.name, p.auto_name) AS name, d.amount, d.currency, d.i_owe, coalesce(d.note, (SELECT coalesce(nullif(t.merchant, ''), t.description) FROM life.money_tx t WHERE t.raw_id = d.raw_id LIMIT 1)) AS what, d.day, d.raw_id, d.settled_at, d.paid_by
  FROM mine.debts d JOIN who w ON w.was = d.person_id AND w.merged_into IS NULL JOIN mine.people p ON p.id = w.id WHERE d.deleted_at IS NULL;
`;

const plain = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
/** Banks write "M TANE", "Tane Mia J" or just "Mia". A surname alone could be anyone in the family. */
export function nameFits(line, name) {
  const words = plain(line), all = plain(name), first = all[0], last = all.length > 1 && all.at(-1);
  if (!first) return false;
  return (first.length > 2 && words.includes(first)) || (!!last && words.includes(last) && words.includes(first[0]));
}

/** What a file is, by its first bytes. Its name proves nothing. */
export function fileType(b) {
  const s = b.toString('latin1', 0, 16);
  if (s.startsWith('\xff\xd8\xff')) return 'image/jpeg'; if (s.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'; if (s.startsWith('%PDF-')) return 'application/pdf';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'image/webp'; if (s.slice(4, 8) === 'ftyp' && /^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(s.slice(8, 12))) return 'image/heic';
  return null;
}

const totalsOf = (items) => { const by = new Map(); for (const x of items.toReversed()) by.set(x.currency, (by.get(x.currency) || 0) + (x.i_owe ? -x.amount : x.amount)); return [...by].map(([currency, amount]) => ({ currency, amount: cents(amount) })).filter((x) => x.amount); };
const item = (x) => ({ id: x.id, amount: x.amount, currency: x.currency, i_owe: x.i_owe, what: x.what, day: x.day, ref: x.raw_id });
const openDebts = (db, person) => db.q('SELECT * FROM life.owed WHERE settled_at IS NULL AND ($1::bigint IS NULL OR person_id = $1) ORDER BY day DESC, id DESC', [person ?? null]);
/** What one person owes: {totals: [{currency, amount}], items}. Below zero is what the owner owes them. */
export async function owedBy(db, person) { const items = (await openDebts(db, person)).map(item); return { totals: totalsOf(items), items }; }

const STEPS = { week: [6, 8, 4, 52 / 12], month: [26, 35, 3, 1], year: [351, 379, 2, 1 / 12] };
const near = (a, b, by = 0.06) => Math.abs(a - b) <= Math.max(a, b) * by;
/** The same day next month, or the last day of a shorter one. */
const later = (day, every) => { const d = new Date(day); if (every === 'week') d.setUTCDate(d.getUTCDate() + 7); else { const want = d.getUTCDate(); d.setUTCMonth(d.getUTCMonth() + (every === 'year' ? 12 : 1)); if (d.getUTCDate() !== want) d.setUTCDate(0); } return d.toISOString().slice(0, 10); };
/**
 * Payments that come round: the same shop, a steady gap, and an amount that holds apart from one change. rows are oldest first, with amounts above zero.
 * A shop visited often in between is just a favourite, and one that has missed its turn has ended.
 */
export function spot(rows, today) {
  const shops = new Map(), out = [];
  for (const r of rows) { const k = `${r.currency}:${r.shop}`; shops.set(k, [...(shops.get(k) || []), r]); }
  for (const [shop, all] of shops) {
    let left = all;
    for (const [every, [min, max, times, rate]] of Object.entries(STEPS)) for (const start of all.toReversed()) {
      if (!left.includes(start) || daysBetween(start.day, today) > max + 7) continue;
      const run = [start];
      for (;;) { const fits = left.filter((r) => { const gap = daysBetween(r.day, run[0].day); return gap >= min && gap <= max && near(r.amount, run[0].amount, every === 'week' ? 0.01 : every === 'year' ? 0.3 : 0.5); }); if (!fits.length) break; run.unshift(fits.reduce((a, b) => (Math.abs(b.amount - run[0].amount) < Math.abs(a.amount - run[0].amount) ? b : a))); }
      const jumps = run.slice(1).filter((r, i) => !near(r.amount, run[i].amount)).length, between = left.filter((r) => !run.includes(r) && r.day >= run[0].day);
      if (run.length < times || jumps > 1 || between.length > run.length * 3 || between.filter((r) => run.some((x) => near(x.amount, r.amount))).length > run.length / 3) continue;
      left = left.filter((r) => !run.includes(r));
      const last = run.at(-1), steady = (i) => run.slice(0, i).every((x) => x.amount === run[0].amount); let was = null;
      for (let i = Math.max(1, run.length - 3); i < run.length; i++) if (run[i].amount > run[i - 1].amount && (steady(i) || !near(run[i].amount, run[i - 1].amount))) was = run[i - 1].amount;
      out.push({ key: `sub:${every}:${shop}`.slice(0, 200), who: last.who, category: last.category, every, amount: last.amount, currency: last.currency, monthly: cents(last.amount * rate), last: last.day, next: later(last.day, every), was });
    }
  }
  return out.sort((a, b) => b.monthly - a.monthly);
}

function make({ db, edits, need, now = () => new Date() }) {
  const amountOf = (v) => { const n = cents(v); if (!(n > 0 && n < 1e9)) throw bad('That amount could not be read.'); return n; };
  const payment = async (ref) => { const [x] = await db.q('SELECT raw_id, amount, currency, day::text AS day, who FROM life.spending WHERE raw_id = $1', [need(ref, 'ref')]); if (!x) throw bad('That payment is no longer there.', 404); return x; };
  const nameOf = async (id) => { const [p] = await db.q('SELECT coalesce(name, auto_name) AS name FROM mine.people WHERE id = $1 AND deleted_at IS NULL AND merged_into IS NULL', [need(id, 'person')]); if (!p) throw bad('No such person.', 404); return p.name; };
  const skipped = async (kind) => new Set((await db.q('SELECT key FROM mine.skips WHERE deleted_at IS NULL AND starts_with(key, $1)', [kind])).map((r) => r.key));
  const done = ({ id }) => ({ id });

  /** people is everyone who shares it, so leaving someone out takes them off. */
  async function split({ ref, people = [] }) {
    const x = await payment(ref), want = new Map();
    if (people.length && !(x.amount < 0)) throw bad('Only money you paid out can be split.');
    for (const p of people) { const id = need(p.person, 'person'); if (want.has(id)) throw bad('Someone is on there twice.'); await nameOf(id); want.set(id, amountOf(p.amount)); }
    if (cents([...want.values()].reduce((a, b) => a + b, 0)) > -x.amount) throw bad('That is more than the payment.');
    const have = await db.q('SELECT id, person_id, name, amount, settled_at FROM life.owed WHERE raw_id = $1 AND NOT i_owe', [x.raw_id]), kept = new Set(have.map((h) => h.person_id));
    if (!want.size && !have.length) throw bad('Nothing to change.');
    return edits.edit(want.size ? `Split ${x.who}` : `Stopped splitting ${x.who}`, async (w) => {
      for (const h of have) {
        const to = want.get(h.person_id); w.about(h.person_id); if (to === h.amount) continue;
        if (h.settled_at) throw bad(`${h.name} has paid back their part. Mark it as not paid first.`, 409);
        if (to) await w.update('debts', h.id, { amount: to }); else await w.remove('debts', h.id);
      }
      for (const [person_id, amount] of want) if (!kept.has(person_id)) { w.about(person_id); await w.insert('debts', { person_id, raw_id: x.raw_id, amount, currency: x.currency, i_owe: false, day: x.day }); }
    });
  }

  async function debt(b) {
    const [have] = b.id || b.remove ? await db.q('SELECT * FROM life.owed WHERE id = $1', [need(b.id || b.remove)]) : [];
    if ((b.id || b.remove) && !have) throw bad('That is no longer there.', 404);
    if (have?.raw_id && b.id) throw bad('Change this on the payment it belongs to.');
    if (b.remove) return edits.edit(`Removed what ${have.name} ${have.i_owe ? 'was owed' : 'owed'}`, async (w) => { w.about(have.person_id); await w.remove('debts', have.id); });
    const values = { amount: amountOf(b.amount), note: String(b.note ?? '').trim().slice(0, 200) || null };
    if (have) return edits.edit(`Changed what ${have.name} ${have.i_owe ? 'is owed' : 'owes'}`, async (w) => { w.about(have.person_id); await w.update('debts', have.id, values); });
    const name = await nameOf(b.person), currency = String(b.currency || (await db.q("SELECT value FROM core.settings WHERE key = 'currency'"))[0]?.value || 'NZD').toUpperCase(), i_owe = b.i_owe === true;
    if (!/^[A-Z]{3}$/.test(currency)) throw bad('Use a three-letter currency.');
    if (b.day && (!/^\d{4}-\d{2}-\d{2}$/.test(b.day) || Number.isNaN(Date.parse(b.day)))) throw bad('That date could not be read.');
    const day = b.day || (await db.q('SELECT life.local_day($1)::text AS day', [now()]))[0].day;
    return edits.edit(i_owe ? `You owe ${name}` : `${name} owes you`, async (w) => { w.about(b.person); await w.insert('debts', { person_id: need(b.person), currency, i_owe, day, ...values }); });
  }

  /** by is the payment that settled it, so that is not counted as income. on: false opens it again. */
  async function settle({ ids, by, on = true }) {
    const list = Array.isArray(ids) ? [...new Set(ids.map((i) => need(i, 'ids')))] : []; if (!list.length) throw bad('Choose what to settle.');
    const rows = await db.q('SELECT * FROM life.owed WHERE id = ANY($1)', [list]); if (rows.length !== list.length) throw bad('That is no longer there.', 404);
    const paid = by ? (await payment(by)).raw_id : null, names = [...new Set(rows.map((r) => r.name))].join(', ');
    return edits.edit(on ? `Settled with ${names}` : `Not settled with ${names}`, async (w) => { for (const r of rows) if (!!r.settled_at !== on) { w.about(r.person_id); await w.update('debts', r.id, { settled_at: on ? new Date().toISOString() : null, paid_by: on ? paid : null }); } });
  }

  /** Money from someone, for one thing they owe or all of it, within 60 days. Works the other way round for what the owner owes. */
  async function payments(open) {
    if (!open.length) return [];
    const no = await skipped('paid:'), used = new Set(), out = [], first = open.reduce((a, x) => (x.day < a ? x.day : a), open[0].day);
    const tx = await db.q(`SELECT s.raw_id AS ref, s.amount, s.currency, s.day::text AS day, concat_ws(' ', t.merchant, t.description) AS line FROM life.spending s JOIN life.money_tx t ON t.raw_id = s.raw_id
      WHERE t.at >= $1::date - 1 AND s.at >= $1::date - 1 AND NOT EXISTS (SELECT 1 FROM mine.debts d WHERE d.deleted_at IS NULL AND (d.paid_by = s.raw_id OR d.raw_id = s.raw_id)) ORDER BY s.at`, [first]);
    const names = new Map((await db.q('SELECT id, name, auto_name FROM mine.people WHERE id = ANY($1)', [open.map((x) => x.person_id)])).map((p) => [p.id, [p.name, p.auto_name].filter(Boolean)]));
    const look = (debts) => {
      const x = debts[0], total = cents(debts.reduce((n, d) => n + d.amount, 0)) * (x.i_owe ? -1 : 1), from = debts.reduce((a, d) => (d.day > a ? d.day : a), x.day), key = (p) => `paid:${p.ref}:${debts.map((d) => d.id).join('.')}`.slice(0, 200);
      const p = tx.find((p) => !used.has(p.ref) && p.amount === total && p.currency === x.currency && p.day >= from && daysBetween(from, p.day) <= 60 && !no.has(key(p)) && names.get(x.person_id).some((n) => nameFits(p.line, n)));
      if (!p) return false;
      used.add(p.ref); out.push({ key: key(p), person: x.person_id, name: x.name, i_owe: x.i_owe, amount: Math.abs(total), currency: x.currency, by: p.ref, day: p.day, ids: debts.map((d) => d.id), what: debts.map((d) => d.what).filter(Boolean) }); return true;
    };
    const rest = open.toReversed().filter((d) => !look([d])), groups = new Map();
    for (const d of rest) { const k = `${d.person_id}:${d.currency}:${d.i_owe}`; groups.set(k, [...(groups.get(k) || []), d]); }
    for (const g of groups.values()) if (g.length > 1) look(g);
    return out;
  }

  async function owed() {
    const open = await openDebts(db), by = new Map(); for (const x of open) by.set(x.person_id, [...(by.get(x.person_id) || []), x]);
    return { people: [...by].map(([id, l]) => ({ id, name: l[0].name, totals: totalsOf(l), items: l.map(item) })).sort((a, b) => (b.totals[0]?.amount || 0) - (a.totals[0]?.amount || 0)), maybe: await payments(open) };
  }

  /** Emails that look like a receipt for the same amount, within 3 days. One that names the shop comes first, then the nearest day. */
  async function mailFor(tx) {
    if (!tx.length) return [];
    const days = tx.map((x) => x.day).sort();
    const mail = await db.q(`SELECT i.raw_id AS email, i.title, i.meta->>'from' AS "from", life.local_day(i.at)::text AS day, r.currency, CASE WHEN r.total IS NOT NULL THEN ARRAY[r.total::text] ELSE ARRAY(SELECT DISTINCT coalesce(m[1], m[2]) FROM regexp_matches(left(i.body, 20000), '[$\u00a3\u20ac]\\s?(\\d[\\d,]*(?:\\.\\d{2})?)(?![\\d.,]*\\d)|(\\d[\\d,]*\\.\\d{2})(?!\\d)', 'g') m) END AS amounts
      FROM life.items i LEFT JOIN life.receipts r ON r.raw_id = i.raw_id WHERE i.kind = 'email' AND i.at >= $1::date - 5 AND i.at < $2::date + 5 AND NOT coalesce((i.meta->>'sent')::boolean, false)
        AND (r.raw_id IS NOT NULL OR concat_ws(' ', i.title, left(i.body, 3000)) ~* '\\m(receipt|order|invoice|payment|paid|purchase|booking|ticket|subscription|renewal)') AND NOT EXISTS (SELECT 1 FROM mine.receipts x WHERE x.email = i.raw_id AND x.deleted_at IS NULL)`, [days[0], days.at(-1)]);
    for (const m of mail) m.sums = new Set(m.amounts.map((a) => cents(a.replace(/,/g, ''))));
    return tx.flatMap((x) => { const words = plain(x.who).filter((w) => w.length > 2); return mail.filter((m) => m.sums.has(-x.amount) && (!m.currency || m.currency === x.currency) && Math.abs(daysBetween(m.day, x.day)) <= 3).map((m) => { const text = plain(`${m.title} ${m.from}`); return { ref: x.ref, email: m.email, title: m.title, day: m.day, who: x.who, amount: -x.amount, currency: x.currency, paid: x.day, score: (words.some((w) => text.includes(w)) ? 10 : 0) - Math.abs(daysBetween(m.day, x.day)) }; }); }).sort((a, b) => b.score - a.score);
  }
  const bare = `SELECT s.raw_id AS ref, s.amount, s.currency, s.day::text AS day, s.who FROM life.spending s WHERE s.amount < 0 AND NOT EXISTS (SELECT 1 FROM mine.receipts r WHERE r.raw_id = s.raw_id AND r.deleted_at IS NULL)`;
  /** Each payment with its best email, and each email used once. */
  async function pairs(month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw bad('Choose a month.');
    const seen = new Set(), all = await mailFor(await db.q(`${bare} AND NOT s.is_transfer AND s.month = $1 AND s.at >= ($1 || '-01')::date - 2 AND s.at < ($1 || '-01')::date + 34`, [month]));
    return { pairs: all.filter((p) => !seen.has(p.ref) && !seen.has(`m${p.email}`) && seen.add(p.ref) && seen.add(`m${p.email}`)).map(({ score, ...p }) => p).sort((a, b) => (a.paid < b.paid ? 1 : -1)) };
  }

  /** All that goes with one payment. */
  async function about(ref) {
    const x = await payment(ref);
    const [receipts, shares, rows] = await Promise.all([
      db.q(`SELECT id, name, type, size, email FROM mine.receipts WHERE raw_id = $1 AND deleted_at IS NULL ORDER BY id`, [x.raw_id]),
      db.q('SELECT id, person_id AS person, name, amount, settled_at IS NOT NULL AS settled FROM life.owed WHERE raw_id = $1 AND NOT i_owe ORDER BY id', [x.raw_id]),
      db.q(`${bare} AND s.raw_id = $1`, [x.raw_id]),
    ]);
    return { receipts, shares, maybe: (await mailFor(rows)).slice(0, 3).map(({ email, title, day }) => ({ email, title, day })) };
  }

  async function attachMail({ pairs: list }) {
    if (!Array.isArray(list) || !list.length || list.length > 200) throw bad('Choose an email.');
    const rows = []; for (const p of list) { const x = await payment(p.ref), [m] = await db.q("SELECT raw_id, title FROM life.items WHERE raw_id = $1 AND kind = 'email'", [need(p.email, 'email')]); if (!m) throw bad('That email is no longer there.', 404); rows.push({ x, m }); }
    return edits.edit(rows.length > 1 ? `Added ${rows.length} receipts` : `Added a receipt to ${rows[0].x.who}`, async (w) => { for (const { x, m } of rows) await w.insert('receipts', { raw_id: x.raw_id, email: m.raw_id, name: String(m.title || 'Email').slice(0, 200), type: 'email' }); });
  }

  async function upload(req, res) {
    const parts = [], most = MAX * 4 / 3 + 10_000; let size = 0;
    if (Number(req.headers['content-length']) > most) throw bad('That file is over 12 MB.', 413);
    for await (const c of req) { size += c.length; if (size > most) throw bad('That file is over 12 MB.', 413); parts.push(c); }
    let b; try { b = JSON.parse(Buffer.concat(parts).toString()); } catch { throw bad('Not valid JSON.'); }
    const bytes = Buffer.from(String(b.data || ''), 'base64'), type = fileType(bytes), x = await payment(b.ref);
    if (bytes.length > MAX) throw bad('That file is over 12 MB.', 413);
    if (!type) throw bad('Only photos (JPEG, PNG, WebP or HEIC) and PDFs can be added.');
    const name = String(b.name || '').split(/[\\/]/).at(-1).replace(/\p{C}/gu, '').trim().slice(0, 120) || 'Receipt';
    const { id, result } = await edits.edit(`Added a receipt to ${x.who}`, async (w) => { const [f] = await w.q('INSERT INTO mine.receipt_files (bytes) VALUES ($1) RETURNING id', [bytes]); return w.insert('receipts', { raw_id: x.raw_id, file_id: f.id, name, type, size: bytes.length }); });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify({ id, receipt: result }));
  }
  /** Files came from outside, so the browser may show them but never run anything in them. */
  async function download(req, res, url) {
    const [f] = await db.q('SELECT r.name, r.type, f.bytes FROM mine.receipts r JOIN mine.receipt_files f ON f.id = r.file_id WHERE r.id = $1 AND r.deleted_at IS NULL', [need(url.searchParams.get('id'))]);
    if (!f) throw bad('That receipt is no longer there.', 404);
    const name = encodeURIComponent(f.name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.writeHead(200, { 'content-type': f.type, 'content-length': f.bytes.length, 'content-disposition': `${f.type.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`, 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' }); res.end(f.bytes);
  }

  return {
    api: {
      'GET /api/owed': async (_, url) => { const p = url.searchParams.get('person'); return p ? owedBy(db, need(p, 'person')) : owed(); },
      'GET /api/payment': async (_, url) => about(url.searchParams.get('ref')),
      'GET /api/receipts': async (_, url) => pairs(url.searchParams.get('month')),
      'GET /api/subscriptions': async () => {
        const [{ today }] = await db.q('SELECT life.local_day($1)::text AS today', [now()]), no = await skipped('sub:');
        return spot(await db.q('SELECT shop, who, -amount AS amount, currency, day::text AS day, category FROM life.spending WHERE at >= $1::date - 800 AND day <= $1::date AND counts AND amount < 0 ORDER BY at', [today]), today).filter((s) => !no.has(s.key));
      },
      'POST /api/money/split': async (b) => done(await split(b)),
      'POST /api/money/debt': async (b) => done(await debt(b)),
      'POST /api/money/settle': async (b) => done(await settle(b)),
      'POST /api/money/skip': async (b) => { const key = String(b.key ?? ''); if (!/^(paid|sub):.{1,196}$/.test(key)) throw bad('There is nothing to hide.'); return done(await edits.edit('Hid a suggestion', (w) => w.insert('skips', { key }))); },
      'POST /api/receipts/email': async (b) => done(await attachMail(b)),
      'POST /api/receipts/remove': async (b) => { const [r] = await db.q('SELECT id FROM mine.receipts WHERE id = $1 AND deleted_at IS NULL', [need(b.id)]); if (!r) throw bad('That receipt is no longer there.', 404); return done(await edits.edit('Took off a receipt', (w) => w.remove('receipts', r.id))); },
    },
    raw: { 'POST /api/receipt': upload, 'GET /api/receipt': download },
  };
}

export default { name: 'ledger', css: true, tables: ['debts', 'receipts', 'skips'], migrations: [SQL], make };
