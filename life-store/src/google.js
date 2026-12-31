import { SCOPES, call, google } from './connectors/google.js';

const G = 'https://www.googleapis.com';
/** What a sign-in needs before anything can be changed with it. Each includes reading. */
const MORE = { gmail: `${G}/auth/gmail.modify`, calendar: `${G}/auth/calendar.events` };
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/**
 * Acting on the owner's Google accounts, for the pages where they send, sort and invite.
 * It uses the sign-ins the collectors have, once the owner has widened them, and nothing here runs by itself.
 */
export function makeGoogle({ db, enc, dec }) {
  const waiting = new Map(); // sign-ins being widened
  const rows = () => db.q("SELECT l.id, l.label, l.secrets, (SELECT c.area FROM core.connections c WHERE c.login_id = l.id ORDER BY c.source = 'gmail' DESC LIMIT 1) AS area, ARRAY(SELECT c.source FROM core.connections c WHERE c.login_id = l.id) AS sources, (SELECT c.config FROM core.connections c WHERE c.login_id = l.id AND c.source = 'gmail') AS mail_config FROM core.logins l WHERE l.provider = 'google' ORDER BY l.label");
  const has = (secrets, what) => String(secrets.scope || '').split(' ').includes(MORE[what]);

  /** Every account, and what may be done with it. Never the secrets. */
  async function accounts() { return (await rows()).map((r) => { const s = dec(r.secrets); return { name: r.label, area: r.area || 'personal', email: s.email || null, mail: r.sources.includes('gmail'), calendar: r.sources.includes('calendar'), can: { mail: has(s, 'gmail'), calendar: has(s, 'calendar') } }; }); }

  function using(r, secrets) {
    return { secrets, async saveSecrets(patch) { Object.assign(secrets, patch); if (r.id) { const [now] = await db.q('SELECT secrets FROM core.logins WHERE id = $1', [r.id]); await db.q('UPDATE core.logins SET secrets = $2 WHERE id = $1', [r.id, enc({ ...dec(now.secrets), ...patch })]); } } };
  }
  /** A way to call Google as one account. what is gmail or calendar, and has to have been allowed. */
  async function as(name, what) {
    const r = (await rows()).find((x) => x.label === name); if (!r) throw bad('That account is not connected.', 404);
    const secrets = dec(r.secrets); if (!has(secrets, what)) throw bad(`Sauron can only read ${name}. Allow changes for it first, under Settings.`, 403);
    const ctx = using(r, secrets); return Object.assign((url, opts) => call(ctx, url, opts), { area: r.area || 'personal', account: r.label, config: r.mail_config || {} });
  }

  /** The address an account belongs to, so a sign-in cannot be swapped for another by picking the wrong one on Google's page. */
  const whose = async (ctx) => (await call(ctx, 'https://gmail.googleapis.com/gmail/v1/users/me/profile')).emailAddress.toLowerCase();

  async function widen(name) {
    const r = (await rows()).find((x) => x.label === name); if (!r) throw bad('That account is not connected.', 404);
    const s = dec(r.secrets), state = crypto.randomUUID(), email = await whose(using(r, s)).catch(() => s.email || null);
    for (const [k, v] of waiting) if (v.until < Date.now()) waiting.delete(k);
    waiting.set(state, { id: r.id, email, until: Date.now() + 20 * 60_000 });
    const url = new URL(google.authUrl(s, state, ['gmail'])), scopes = [MORE.gmail, SCOPES.calendar, MORE.calendar, ...(r.sources.some((s) => s === 'drive' || s === 'instagram') ? [SCOPES.drive] : [])];
    url.searchParams.set('scope', scopes.join(' ')); if (email) url.searchParams.set('login_hint', email);
    return { state, url: url.href, redirect: google.redirect, email };
  }
  async function finish(state, pasted) {
    const w = waiting.get(state); if (!w || w.until < Date.now()) throw bad('That sign-in timed out. Start again.');
    let u; try { u = new URL(String(pasted || '').trim()); } catch { throw bad('Paste the whole address from the browser bar.'); }
    if (u.searchParams.get('state') !== state) throw bad('That address is from a different sign-in. Start again.');
    if (u.searchParams.get('error')) throw bad(`Google said no: ${u.searchParams.get('error')}`);
    const code = u.searchParams.get('code'); if (!code) throw bad('There is no code in that address.');
    const [r] = await db.q('SELECT id, secrets FROM core.logins WHERE id = $1', [w.id]); if (!r) throw bad('That account is not connected.', 404);
    const old = dec(r.secrets), got = await google.exchange(old, code).catch((e) => { throw bad(e.message); }), next = { ...old, ...got }, email = await whose(using({}, next));
    if (w.email && email !== w.email) throw bad(`That was ${email}, but this account is ${w.email}. Nothing was changed. Start again and pick ${w.email}.`);
    // Google lets each permission be unticked, so what was allowed is what it says, not what was asked for.
    if (!String(got.scope || '').split(' ').some((s) => s === MORE.gmail || s === SCOPES.gmail)) throw bad('Google did not include reading mail, which collecting it needs. Nothing was changed. Start again and leave every box ticked.');
    waiting.delete(state); await db.q('UPDATE core.logins SET secrets = $2 WHERE id = $1', [w.id, enc({ ...next, email })]); return { email, can: { mail: has(next, 'gmail'), calendar: has(next, 'calendar') } };
  }
  return { accounts, as, widen, finish };
}
