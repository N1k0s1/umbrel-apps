/** Gmail, Calendar and Drive share one Google sign-in. Collecting only ever reads. Changing things is src/google.js, and needs a sign-in the owner widened. */
import { request } from '../http.js';
import { chunks, htmlToText, list, pool } from '../util.js';

const G = 'https://www.googleapis.com';
export const SCOPES = {
  gmail: `${G}/auth/gmail.readonly`, calendar: `${G}/auth/calendar.readonly`, drive: `${G}/auth/drive.readonly`,
};
const REDIRECT = 'http://127.0.0.1:8085/';

export const google = {
  id: 'google', name: 'Google', gives: ['gmail', 'calendar', 'drive'], redirect: REDIRECT,
  help: 'Create an OAuth client of type "Desktop app" in Google Cloud, enable the Gmail, Calendar and Drive APIs, and set the app to "In production". Left in "Testing", Google signs you out every 7 days.',
  fields: [{ key: 'client_id', label: 'Client ID' }, { key: 'client_secret', label: 'Client secret', secret: true }],
  authUrl: ({ client_id }, state, services) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id, redirect_uri: REDIRECT, response_type: 'code', access_type: 'offline', prompt: 'consent', state,
    scope: services.map((s) => SCOPES[s]).join(' ') })}`,
  async exchange({ client_id, client_secret }, code) {
    const t = await request('https://oauth2.googleapis.com/token', { method: 'POST', form: { client_id, client_secret, code, grant_type: 'authorization_code', redirect_uri: REDIRECT } });
    if (!t.refresh_token) throw new Error('Google did not return a long-lived sign-in. Try again.');
    return { refresh_token: t.refresh_token, access_token: t.access_token, scope: t.scope, expires_at: Date.now() + t.expires_in * 1000, sign_in_expires_at: t.refresh_token_expires_in ? Date.now() + t.refresh_token_expires_in * 1000 : null };
  },
};

export async function call(ctx, url, opts = {}) {
  const s = ctx.secrets;
  if (!s.access_token || Date.now() > (s.expires_at || 0) - 60_000) {
    const t = await request('https://oauth2.googleapis.com/token', { method: 'POST', form: { client_id: s.client_id, client_secret: s.client_secret, refresh_token: s.refresh_token, grant_type: 'refresh_token' }, signal: ctx.signal });
    await ctx.saveSecrets({ access_token: t.access_token, expires_at: Date.now() + t.expires_in * 1000, sign_in_expires_at: t.refresh_token_expires_in ? Date.now() + t.refresh_token_expires_in * 1000 : null });
  }
  return request(url, { ...opts, headers: { authorization: `Bearer ${ctx.secrets.access_token}`, ...opts.headers }, signal: ctx.signal });
}

/* ---------- Gmail ---------- */

const GM = 'https://gmail.googleapis.com/gmail/v1/users/me';
const b64 = (d) => Buffer.from(d, 'base64url').toString('utf8');

export function gmailPayload(m, labels = {}) {
  const h = (n) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value;
  const plain = [], html = [], attachments = [];
  (function walk(p) {
    if (!p) return;
    if (p.filename) attachments.push(p.filename);
    else if (p.mimeType === 'text/plain' && p.body?.data) plain.push(b64(p.body.data));
    else if (p.mimeType === 'text/html' && p.body?.data) html.push(b64(p.body.data));
    (p.parts || []).forEach(walk);
  })(m.payload);
  const text = plain.join('\n').trim();
  return {
    from: h('from'), to: h('to'), cc: h('cc'), subject: h('subject'), date: new Date(Number(m.internalDate)).toISOString(), thread: m.threadId,
    text: (text.length > 40 || !html.length ? text : htmlToText(html.join('\n'))).slice(0, 100_000), attachments, message_id: h('message-id'),
    labels: (m.labelIds || []).map((l) => labels[l] || l), sent: (m.labelIds || []).includes('SENT'), url: `https://mail.google.com/mail/#all/${m.threadId}`,
  };
}

/** Mail that matches one of these words is dropped before anything is stored. */
export function skipper(words) {
  const w = list(words).map((x) => x.toLowerCase());
  return (p) => w.some((x) => [p.subject, p.text, ...(p.labels || [])].join('\n').toLowerCase().includes(x));
}

export const gmail = {
  id: 'gmail', name: 'Gmail', group: 'google', every: 15,
  options: [{ key: 'skip_words', label: 'Never store mail containing these words' }],
  async sync(ctx) {
    const labels = Object.fromEntries(((await call(ctx, `${GM}/labels`)).labels || []).map((l) => [l.id, l.name]));
    const skip = skipper(ctx.config.skip_words);
    const fetchAll = async (ids, known = new Set()) => { // known: already stored, so keep it even if it is now in the bin
      for (const part of chunks(ids, 50)) {
        const got = (await pool(part, 5, (id) => call(ctx, `${GM}/messages/${id}?format=full`, { allow: [404] }))).filter(Boolean);
        await ctx.put(got.filter((m) => known.has(m.id) || !(m.labelIds || []).some((l) => ['SPAM', 'TRASH', 'DRAFT'].includes(l))).map((m) => ({ kind: 'email', id: m.id, payload: gmailPayload(m, labels) })).filter((r) => !skip(r.payload)));
      }
    };
    let s = ctx.state;
    if (!s.done) { // First run: newest to oldest, resuming from the last saved page.
      if (!s.history) { s = { history: (await call(ctx, `${GM}/profile`)).historyId, page: null }; await ctx.saveState(s); }
      do {
        const j = await call(ctx, `${GM}/messages?maxResults=500${s.page ? `&pageToken=${s.page}` : ''}`);
        await fetchAll((j.messages || []).map((m) => m.id));
        s = { ...s, page: j.nextPageToken || null, done: !j.nextPageToken, labels: true };
        await ctx.saveState(s);
      } while (!s.done);
    }
    const ids = new Set(), known = new Set();
    let page = '', history = s.history;
    const recent = async () => {
      let p2 = '';
      do {
        const k = await call(ctx, `${GM}/messages?maxResults=500&q=newer_than:60d${p2 ? `&pageToken=${p2}` : ''}`);
        (k.messages || []).forEach((m) => ids.add(m.id)); p2 = k.nextPageToken;
      } while (p2);
    };
    if (!s.labels) await recent(); // Versions before 1.1 never saw mail being read, so catch up once.
    do {
      const j = await call(ctx, `${GM}/history?startHistoryId=${s.history}&historyTypes=messageAdded&historyTypes=labelAdded&historyTypes=labelRemoved&maxResults=500${page ? `&pageToken=${page}` : ''}`, { allow: [404] });
      if (!j) { // Google only keeps about a week of history. Look back over the gap instead.
        history = (await call(ctx, `${GM}/profile`)).historyId;
        await recent();
        break;
      }
      for (const h of j.history || []) {
        for (const a of h.messagesAdded || []) ids.add(a.message.id);
        for (const a of [...(h.labelsAdded || []), ...(h.labelsRemoved || [])]) if (!ids.has(a.message.id)) { ids.add(a.message.id); known.add(a.message.id); }
      }
      page = j.nextPageToken; history = j.historyId;
    } while (page);
    await fetchAll([...ids], known);
    await ctx.saveState({ ...s, history, labels: true });
  },
};

/* ---------- Calendar ---------- */

export const calendar = {
  id: 'calendar', name: 'Google Calendar', group: 'google', every: 30,
  options: [{ key: 'titles_only', label: 'Calendars to store as titles and times only (part of the name)' }, { key: 'skip_calendars', label: 'Calendars to leave out (part of the name)' }],
  async sync(ctx) {
    const has = (words, name) => list(words).some((w) => name.toLowerCase().includes(w.toLowerCase()));
    const day = 86_400_000;
    const from = new Date(ctx.state.done ? Date.now() - 45 * day : Date.UTC(2010, 0, 1)).toISOString();
    const to = new Date(Date.now() + 400 * day).toISOString();
    const cals = [];
    let page = '';
    do { const j = await call(ctx, `${G}/calendar/v3/users/me/calendarList?maxResults=250&pageToken=${page}`); cals.push(...(j.items || [])); page = j.nextPageToken || ''; } while (page);
    for (const c of cals) {
      const name = c.summaryOverride || c.summary || c.id;
      if (has(ctx.config.skip_calendars, name)) continue;
      const bare = has(ctx.config.titles_only, name);
      page = '';
      do {
        const j = await call(ctx, `${G}/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${new URLSearchParams({ singleEvents: 'true', showDeleted: 'true', maxResults: '2500', timeMin: from, timeMax: to, ...(page && { pageToken: page }) })}`, { allow: [404, 403] });
        if (!j) break;
        await ctx.put((j.items || []).map((e) => ({ kind: 'event', id: `${c.id}/${e.id}`, payload: { calendar: name, ...(bare ? { summary: e.summary, start: e.start, end: e.end, status: e.status } : { ...e, conferenceData: undefined, reminders: undefined, etag: undefined }) } })));
        page = j.nextPageToken || '';
      } while (page);
    }
    await ctx.saveState({ done: true });
  },
};

/* ---------- Drive ---------- */

export const drive = {
  id: 'drive', name: 'Google Drive', group: 'google', every: 60,
  options: [{ key: 'names_only', label: 'Store file names only, not the text of Google Docs (yes or no)' }],
  async sync(ctx) {
    const since = ctx.state.since;
    const started = new Date(Date.now() - 3_600_000).toISOString();
    const text = !/^(y|t|1|on)/i.test(ctx.config.names_only || '');
    let page = ctx.state.page || '';
    const q = since ? `modifiedTime > '${since}'` : 'trashed = false';
    do {
      const j = await call(ctx, `${G}/drive/v3/files?${new URLSearchParams({ q, pageSize: '200', orderBy: 'modifiedTime desc', fields: 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,trashed,webViewLink,owners(displayName,emailAddress),shared,parents)', ...(page && { pageToken: page }) })}`);
      const files = await pool(j.files || [], 4, async (f) => {
        if (text && !f.trashed && f.mimeType === 'application/vnd.google-apps.document') {
          const body = await call(ctx, `${G}/drive/v3/files/${f.id}/export?mimeType=text/plain`, { as: 'text', allow: [400, 403, 404, 413] });
          if (body) f.text = body.slice(0, 200_000);
        }
        return { kind: 'file', id: f.id, payload: f };
      });
      await ctx.put(files);
      page = j.nextPageToken || '';
      if (!since) await ctx.saveState({ page, started: ctx.state.started || started });
    } while (page);
    await ctx.saveState({ since: since ? started : ctx.state.started || started });
  },
};
