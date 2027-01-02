import crypto from 'node:crypto';
import { gmailPayload, skipper } from '../connectors/google.js';
import { makeGoogle } from '../google.js';

/**
 * The inbox: every Gmail account in one list or one at a time, to read, sort and answer.
 * Lists and reading come from what is already collected. Anything that changes a mailbox goes to Gmail first, and then that conversation is collected again, so the two never disagree.
 * Everything under session is only for the owner signed in on a page or in the app. No token can reach it, so neither an assistant nor a job can send as them.
 */
const SQL = `
CREATE TABLE core.sending (id uuid PRIMARY KEY, account text NOT NULL, mail jsonb NOT NULL, send_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'waiting', error text, sent_id text, created_at timestamptz NOT NULL DEFAULT now());`;
const GM = 'https://gmail.googleapis.com/gmail/v1/users/me', WAIT = 10_000, PAGE = 40, MOST = 100;
const NOISE = ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS', 'CATEGORY_UPDATES'];
const VIEWS = {
  main: ['INBOX'], unread: ['INBOX', 'UNREAD'], updates: ['INBOX', 'CATEGORY_UPDATES'], promotions: ['INBOX', 'CATEGORY_PROMOTIONS'], social: ['INBOX', 'CATEGORY_SOCIAL'], forums: ['INBOX', 'CATEGORY_FORUMS'], starred: ['STARRED'], sent: ['SENT'], bin: ['TRASH'], all: [], drafts: ['INBOX'],
};
/** A draft counts only while the email it answers is the newest one. Once either side has written again, it is for nothing. */
const WAITING = "d.state = 'ready' AND NOT EXISTS (SELECT 1 FROM life.items z, life.items y WHERE y.raw_id = d.answers AND y.kind = 'email' AND z.kind = 'email' AND z.source = 'gmail' AND z.account = d.account AND z.meta->>'thread' = d.thread AND (z.at, z.raw_id) > (y.at, y.raw_id))";
/** What each button does to Gmail's labels. */
const DO = { archive: [[], ['INBOX']], inbox: [['INBOX'], []], read: [[], ['UNREAD']], unread: [['UNREAD'], []], star: [['STARRED'], []], unstar: [[], ['STARRED']] };
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;".]{2,}$/;

/** "Ann Lee <ann@example.com>, bo@example.com" as addresses, or the first thing that is not one. */
export function addresses(v) {
  const out = []; for (const part of (Array.isArray(v) ? v : String(v || '').match(/(?:"[^"]*"|[^,;"])+/g) || []).map((x) => String(x).trim()).filter(Boolean)) {
    const m = part.match(/^(.*?)<([^<>]+)>$/), address = (m ? m[2] : part).trim(), name = m ? m[1].trim().replace(/^"|"$/g, '').replace(/[\r\n"\\<>]/g, ' ').trim() : ''; if (!ADDRESS.test(address)) return { bad: part.slice(0, 80) };
    if (!out.some((o) => o.address.toLowerCase() === address.toLowerCase())) out.push({ name, address });
  }
  return { list: out };
}
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : (s.match(/[\s\S]{1,14}/gu) || []).map((x) => `=?UTF-8?B?${Buffer.from(x).toString('base64')}?=`).join(' ')), line = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
const written = (l) => l.map(({ name, address }) => (name ? `${/^[\x20-\x7e]*$/.test(name) ? `"${name}"` : word(name)} <${address}>` : address)).join(', ');
/** The message as it goes over the wire. Plain text, so what was typed is what arrives. */
export function compose(m) {
  const head = [['To', written(m.to)], m.cc?.length && ['Cc', written(m.cc)], m.bcc?.length && ['Bcc', written(m.bcc)], ['Subject', word(line(m.subject))], m.answers && ['In-Reply-To', line(m.answers)], m.answers && ['References', line([m.references, m.answers].filter(Boolean).join(' '))], ['MIME-Version', '1.0'], ['Content-Type', 'text/plain; charset="UTF-8"'], ['Content-Transfer-Encoding', 'base64']].filter(Boolean);
  return `${head.map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${Buffer.from(m.body.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n')}`;
}

function make({ db, store, scheduler, need, bad, ask, enc, dec, exposed }) {
  const google = exposed.google ||= makeGoogle({ db, enc, dec }), timers = new Set();
  const thread = async (ref) => { const [r] = await db.q("SELECT i.raw_id AS ref, i.account, i.area, i.title, i.meta->>'thread' AS id FROM life.items i WHERE i.raw_id = $1 AND i.source = 'gmail' AND i.kind = 'email'", [need(ref, 'ref')]); if (!r?.id) throw bad('That email is no longer here.', 404); return r; };

  async function list(p) {
    const one = p('ref') ? need(p('ref'), 'ref') : null, view = one ? 'all' : p('view') || 'main', label = p('label') || null; if (!label && !VIEWS[view]) throw bad('There is no such list.');
    const words = String(p('q') || '').trim().slice(0, 200), before = p('before') ? new Date(p('before')) : null; if (before && Number.isNaN(+before)) throw bad('before must be a date.');
    const want = label ? [label] : words && view === 'main' ? [] : VIEWS[view], not = label || one || view === 'bin' ? [] : ['TRASH', 'SPAM', ...(view === 'main' && !words ? NOISE : [])];
    const rows = await db.q(`WITH hit AS (SELECT account, meta->>'thread' AS thread, max(at) AS at FROM life.items WHERE source = 'gmail' AND kind = 'email' AND meta->>'thread' IS NOT NULL AND ($1::text IS NULL OR account = $1) AND coalesce(meta->'labels', '[]') ?& $2 AND NOT coalesce(meta->'labels', '[]') ?| $3
          AND ($4 = '' OR tsv @@ websearch_to_tsquery('english', $4) OR title ILIKE '%' || $5 || '%' OR people ILIKE '%' || $5 || '%') AND ($8::bigint IS NULL OR (account, meta->>'thread') = (SELECT x.account, x.meta->>'thread' FROM life.items x WHERE x.raw_id = $8 AND x.kind = 'email')) AND (NOT $7 OR EXISTS (SELECT 1 FROM core.drafts d WHERE d.account = life.items.account AND d.thread = meta->>'thread' AND ${WAITING})) GROUP BY 1, 2 HAVING $6::timestamptz IS NULL OR max(at) < $6 ORDER BY 3 DESC LIMIT ${PAGE + 1})
      SELECT h.at AS "when", l.raw_id AS ref, l.account, l.area, l.title, l.at, left(l.body, 220) AS start, l.meta->>'from' AS "from", l.meta->>'to' AS "to", l.sent, t.n, t.unread, t.starred, t.labels, t.who, n.ask, n.needs, d.state = 'ready' AS draft FROM hit h
      JOIN LATERAL (SELECT i.*, coalesce((i.meta->>'sent')::boolean, false) AS sent FROM life.items i WHERE i.source = 'gmail' AND i.kind = 'email' AND i.account = h.account AND i.meta->>'thread' = h.thread ORDER BY i.at DESC, i.raw_id DESC LIMIT 1) l ON true
      JOIN LATERAL (SELECT count(*)::int AS n, bool_or(i.meta->'labels' ? 'UNREAD') AS unread, bool_or(i.meta->'labels' ? 'STARRED') AS starred, (SELECT array_agg(DISTINCT x) FROM life.items k, jsonb_array_elements_text(coalesce(k.meta->'labels', '[]')) x WHERE k.source = 'gmail' AND k.kind = 'email' AND k.account = h.account AND k.meta->>'thread' = h.thread) AS labels, array_agg(DISTINCT i.meta->>'from') FILTER (WHERE NOT coalesce((i.meta->>'sent')::boolean, false)) AS who FROM life.items i WHERE i.source = 'gmail' AND i.kind = 'email' AND i.account = h.account AND i.meta->>'thread' = h.thread) t ON true
      LEFT JOIN mine.mail_notes n ON n.raw_id = l.raw_id LEFT JOIN core.drafts d ON d.account = h.account AND d.thread = h.thread AND d.answers = l.raw_id ORDER BY h.at DESC`, [p('account') || null, want, not, words, words.replace(/[\\%_]/g, '\\$&'), before, view === 'drafts' && !label, one]);
    const more = rows.length > PAGE, shown = rows.slice(0, PAGE);
    return { threads: shown.map(({ when, ...r }) => ({ ...r, labels: (r.labels || []).filter((x) => !/^(CATEGORY_|INBOX$|UNREAD$|STARRED$|SENT$|IMPORTANT$|TRASH$|SPAM$|DRAFT$)/.test(x)) })), before: more ? shown.at(-1).when : null };
  }
  /** How many conversations in Primary have not been read, for the number on Inbox. */
  const unread = async () => (await db.q("SELECT count(DISTINCT (account, meta->>'thread'))::int AS n FROM life.items WHERE source = 'gmail' AND kind = 'email' AND at > now() - interval '30 days' AND meta->'labels' ?& ARRAY['INBOX','UNREAD'] AND NOT meta->'labels' ?| $1", [[...NOISE, 'TRASH', 'SPAM']]))[0].n;
  async function front() {
    const accounts = (await google.accounts()).filter((a) => a.mail), counts = await db.q("SELECT account, count(DISTINCT meta->>'thread')::int AS n FROM life.items WHERE source = 'gmail' AND kind = 'email' AND at > now() - interval '30 days' AND meta->'labels' ?& ARRAY['INBOX','UNREAD'] AND NOT meta->'labels' ?| $1 GROUP BY 1", [[...NOISE, 'TRASH', 'SPAM']]);
    const tabs = await db.q(`SELECT account, CASE WHEN l ? 'CATEGORY_PROMOTIONS' THEN 'promotions' WHEN l ? 'CATEGORY_SOCIAL' THEN 'social' WHEN l ? 'CATEGORY_UPDATES' THEN 'updates' WHEN l ? 'CATEGORY_FORUMS' THEN 'forums' ELSE 'main' END AS tab, count(DISTINCT thread)::int AS n FROM (SELECT account, meta->>'thread' AS thread, meta->'labels' AS l FROM life.items WHERE source = 'gmail' AND kind = 'email' AND at > now() - interval '30 days' AND meta->'labels' ?& ARRAY['INBOX','UNREAD'] AND NOT meta->'labels' ?| ARRAY['TRASH','SPAM']) x GROUP BY 1, 2`);
    const drafts = await db.q(`SELECT d.account, count(*)::int AS n FROM core.drafts d JOIN life.items i ON i.raw_id = d.answers AND i.kind = 'email' WHERE ${WAITING} AND i.meta->'labels' ? 'INBOX' GROUP BY 1`);
    return { tabs, drafts, accounts: accounts.map((a) => ({ ...a, unread: counts.find((c) => c.account === a.name)?.n || 0 })), sending: await db.q("SELECT id, account, mail->>'subject' AS subject, status, error FROM core.sending WHERE status IN ('waiting','failed','unsure') AND created_at > now() - interval '3 days' ORDER BY created_at DESC") };
  }

  /** The conversation as Gmail has it now, put where the collector would. */
  async function again(g, id) {
    const labels = Object.fromEntries(((await g(`${GM}/labels`)).labels || []).map((l) => [l.id, l.name])), t = await g(`${GM}/threads/${encodeURIComponent(id)}?format=full`, { allow: [404] }), skip = skipper(g.config.skip_words);
    const rows = (t?.messages || []).filter((m) => !(m.labelIds || []).includes('DRAFT')).map((m) => ({ source: 'gmail', account: g.account, area: g.area, kind: 'email', id: m.id, payload: gmailPayload(m, labels) })).filter((r) => !skip(r.payload)); if (rows.length) { await store.putRecords(rows); scheduler?.markDirty?.(); }
  }
  async function act(b) {
    const refs = (Array.isArray(b.refs) ? b.refs : [b.ref]).slice(0, MOST), out = []; if (!refs.length) throw bad('Choose an email first.');
    for (const ref of refs) {
      const t = await thread(ref), g = await google.as(t.account, 'gmail'), url = `${GM}/threads/${encodeURIComponent(t.id)}`;
      if (b.do === 'bin') await g(`${url}/trash`, { method: 'POST' }); else if (b.do === 'unbin') await g(`${url}/untrash`, { method: 'POST' });
      else if (b.do === 'label' || b.do === 'unlabel') {
        const name = line(b.label).slice(0, 200); if (!name) throw bad('Give the label a name.'); const all = (await g(`${GM}/labels`)).labels || []; let l = all.find((x) => x.type === 'user' && x.name.toLowerCase() === name.toLowerCase());
        if (!l && b.do === 'label') l = await g(`${GM}/labels`, { method: 'POST', json: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' } });
        if (l) await g(`${url}/modify`, { method: 'POST', json: b.do === 'label' ? { addLabelIds: [l.id] } : { removeLabelIds: [l.id] } });
      } else { const [add, remove] = DO[b.do] || []; if (!add) throw bad('There is no such button.'); await g(`${url}/modify`, { method: 'POST', json: { addLabelIds: add, removeLabelIds: remove } }); }
      await again(g, t.id); out.push(t.ref);
    }
    return { ok: true, done: out.length };
  }
  async function labels(account) { const all = account ? [account] : (await google.accounts()).filter((a) => a.mail).map((a) => a.name); return { labels: (await db.q("SELECT x AS name, count(DISTINCT meta->>'thread')::int AS n FROM life.items i, jsonb_array_elements_text(coalesce(i.meta->'labels', '[]')) x WHERE i.source = 'gmail' AND i.kind = 'email' AND i.account = ANY($1) AND x !~ '^(CATEGORY_.*|INBOX|UNREAD|STARRED|SENT|IMPORTANT|TRASH|SPAM|DRAFT|CHAT)$' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 60", [all])) }; }

  /** People to write to, as their name or address is typed. The ones talked to most lately come first. */
  async function who(q) {
    const w = String(q || '').trim().slice(0, 100).replace(/[\\%_]/g, '\\$&'); if (w.length < 2) return { people: [] };
    return { people: await db.q(`SELECT p.name, substr(i.key, 7) AS address FROM mine.identities i JOIN life.people p ON p.id = i.person_id WHERE i.key LIKE 'email:%' AND i.deleted_at IS NULL AND (p.name ILIKE '%' || $1 || '%' OR i.key ILIKE 'email:%' || $1 || '%') ORDER BY (p.name ILIKE $1 || '%') DESC, p.last_90_days DESC NULLS LAST, p.last_at DESC NULLS LAST, 2 LIMIT 8`, [w]) };
  }

  /* ---------- sending ---------- */

  /** It waits a few seconds first, so there is time to take it back. */
  async function send(b) {
    const g = await google.as(String(b.account || ''), 'gmail'), mail = {}; // says no here, not ten seconds later
    for (const k of ['to', 'cc', 'bcc']) { const r = addresses(b[k]); if (r.bad) throw bad(`"${r.bad}" is not an email address.`); mail[k] = r.list; }
    if (!mail.to.length) throw bad('Say who it is to.'); if (mail.to.length + mail.cc.length + mail.bcc.length > 50) throw bad('That is more than 50 people. Use a mailing tool for that.');
    mail.subject = line(b.subject).slice(0, 500); mail.body = String(b.body || '').replaceAll('\u0000', '').toWellFormed(); if (!mail.body.trim() && !mail.subject) throw bad('There is nothing in it yet.'); if (mail.body.length > 200_000) throw bad('That is too long to send.');
    if (b.answers) { const t = await thread(b.answers); if (t.account !== g.account) throw bad(`That conversation is in ${t.account}. Answer it from there.`); const [r] = await db.q("SELECT payload->>'message_id' AS id FROM core.raw WHERE id = $1", [t.ref]); mail.thread = t.id; mail.answers = r?.id || null; mail.subject ||= /^re:/i.test(t.title) ? t.title : `Re: ${t.title}`; }
    const id = crypto.randomUUID(); await db.q('INSERT INTO core.sending (id, account, mail, send_at) VALUES ($1, $2, $3, $4)', [id, g.account, JSON.stringify(mail), new Date(Date.now() + WAIT)]);
    const timer = setTimeout(() => { timers.delete(timer); go(id).catch((e) => console.error('mail:', e.message)); }, WAIT); timer.unref?.(); timers.add(timer); return { sending: id, wait: WAIT };
  }
  const back = async (b) => { const [r] = await db.q("UPDATE core.sending SET status = 'taken back' WHERE id = $1 AND status = 'waiting' RETURNING mail, account", [String(b.id || '')]); if (!r) throw bad('It has already gone.', 409); return { ok: true, mail: r.mail, account: r.account }; };
  /** Claimed before it is sent, and never tried twice: an email sent twice cannot be taken back. */
  async function go(id) {
    const [r] = await db.q("UPDATE core.sending SET status = 'sending' WHERE id = $1 AND status = 'waiting' RETURNING account, mail", [id]); if (!r) return;
    let g; try { g = await google.as(r.account, 'gmail'); } catch (e) { return db.q("UPDATE core.sending SET status = 'failed', error = $2 WHERE id = $1", [id, e.message]); }
    try {
      const sent = await g(`${GM}/messages/send`, { method: 'POST', json: { raw: Buffer.from(compose(r.mail)).toString('base64url'), ...(r.mail.thread && { threadId: r.mail.thread }) }, tries: 1 });
      await db.q("UPDATE core.sending SET status = 'sent', sent_id = $2, mail = mail - 'body' WHERE id = $1", [id, sent.id]); await again(g, sent.threadId).catch((e) => console.error('mail:', e.message));
    } catch (e) { const refused = /said 4\d\d/.test(e.message); await db.q('UPDATE core.sending SET status = $2, error = $3 WHERE id = $1', [id, refused ? 'failed' : 'unsure', refused ? e.message.slice(0, 300) : 'It may or may not have gone. Look in Sent before sending it again.']); }
  }
  /** After a restart: anything still waiting goes, and anything cut off in the middle says so. */
  async function catchUp() { await db.q("UPDATE core.sending SET status = 'unsure', error = 'Sauron stopped while sending this. Look in Sent before sending it again.' WHERE status = 'sending' AND send_at < now() - interval '3 minutes'"); for (const r of await db.q("SELECT id FROM core.sending WHERE status = 'waiting' AND send_at < now() - interval '5 seconds'")) await go(r.id); }

  return { often: catchUp, stop: () => { for (const t of timers) clearTimeout(t); }, expose: { mailbox: { go, catchUp, unread } }, api: {
    'GET /api/inbox': (_, url) => list(ask(url)), 'GET /api/inbox/accounts': front, 'GET /api/inbox/labels': (_, url) => labels(ask(url)('account')), 'GET /api/google/accounts': google.accounts, 'GET /api/inbox/who': (_, url) => who(ask(url)('q')),
    'GET /api/inbox/sending': async (_, url) => { const [r] = await db.q('SELECT status, error FROM core.sending WHERE id = $1', [String(ask(url)('id') || '')]); if (!r) throw bad('That email is not here.', 404); return r; },
  }, session: {
    'POST /api/inbox/do': act, 'POST /api/inbox/send': send, 'POST /api/inbox/back': back,
    'POST /api/google/widen': (b) => google.widen(String(b.name || '')), 'POST /api/google/finish': (b) => google.finish(String(b.state || ''), b.pasted),
  } };
}
export default { name: 'mailbox', pages: ['/inbox'], css: true, migrations: [SQL], make };
