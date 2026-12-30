/** GitHub, Slack, Granola, Notion, Teams, coding time, calendar feeds and IMAP mail. All read-only. */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { request, AuthError } from '../http.js';
import { chunks, htmlToText, list, pool, sleep } from '../util.js';
import { skipper } from './google.js';

/* ---------- GitHub ---------- */

const GH = 'https://api.github.com';

export const github = {
  id: 'github', name: 'GitHub', every: 60,
  help: 'A fine-grained token with read-only access to Contents, Issues, Pull requests and Metadata.',
  fields: [{ key: 'token', label: 'Personal access token', secret: true }],
  options: [{ key: 'skip', label: 'Repos or owners to leave out' }],
  async sync(ctx) {
    const headers = { authorization: `Bearer ${ctx.secrets.token}`, 'x-github-api-version': '2022-11-28' };
    const get = (u, o) => request(u.startsWith('http') ? u : GH + u, { headers, signal: ctx.signal, ...o });
    const gql = async (query, variables) => {
      const j = await request(`${GH}/graphql`, { method: 'POST', headers, json: { query, variables }, signal: ctx.signal });
      if (!j.data) throw new Error(`GitHub: ${j.errors?.[0]?.message}`);
      return j.data.viewer;
    };
    const skip = (repo) => list(ctx.config.skip).some((s) => repo.toLowerCase() === s.toLowerCase() || repo.toLowerCase().startsWith(`${s.toLowerCase()}/`));
    const since = ctx.state.since || '2010-01-01T00:00:00Z';
    const started = new Date(Date.now() - 86_400_000).toISOString();
    const me = (await get('/user')).login;

    for (let page = 1; ; page++) {
      const repos = await get(`/user/repos?per_page=100&sort=pushed&page=${page}`);
      const fresh = repos.filter((r) => r.pushed_at && r.pushed_at > since && !skip(r.full_name));
      for (const r of fresh) {
        for (let p = 1; p <= 200; p++) {
          const commits = await get(`/repos/${r.full_name}/commits?author=${me}&since=${since}&per_page=100&page=${p}`, { allow: [404, 409, 403] });
          if (!commits?.length) break;
          await ctx.put(commits.map((c) => ({ kind: 'commit', id: c.sha, payload: { repo: r.full_name, title: c.commit.message.split('\n')[0], body: c.commit.message.split('\n').slice(1).join('\n').trim() || null, at: c.commit.author?.date, author: c.commit.author?.name, url: c.html_url } })));
          if (commits.length < 100) break;
        }
      }
      if (repos.length < 100 || fresh.length < repos.length) break;
    }

    const parts = {
      issue: ['issues', 'issues(first:50, after:$after, orderBy:{field:UPDATED_AT,direction:DESC})', 'title body url state createdAt updatedAt repository{nameWithOwner}'],
      pr: ['pullRequests', 'pullRequests(first:50, after:$after, orderBy:{field:UPDATED_AT,direction:DESC})', 'title body url state createdAt updatedAt repository{nameWithOwner}'],
      comment: ['issueComments', 'issueComments(first:50, after:$after, orderBy:{field:UPDATED_AT,direction:DESC})', 'body url createdAt updatedAt issue{title} repository{nameWithOwner}'],
    };
    for (const [kind, [key, field, cols]] of Object.entries(parts)) {
      for (let after = null; ;) {
        const c = (await gql(`query($after:String){viewer{${field}{pageInfo{hasNextPage endCursor} nodes{id ${cols}}}}}`, { after }))[key];
        const nodes = c.nodes.filter(Boolean);
        await ctx.put(nodes.filter((n) => !skip(n.repository.nameWithOwner)).map((n) => ({ kind, id: n.id, payload: { repo: n.repository.nameWithOwner, title: n.title || `Comment on ${n.issue?.title}`, body: n.body, at: n.createdAt, url: n.url, state: n.state, author: me } })));
        if (!c.pageInfo.hasNextPage || nodes.at(-1)?.updatedAt < since) break;
        after = c.pageInfo.endCursor;
      }
    }
    for (let after = null; ;) {
      const c = (await gql('query($after:String){viewer{starredRepositories(first:100, after:$after, orderBy:{field:STARRED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} edges{starredAt node{nameWithOwner description url}}}}}', { after })).starredRepositories;
      await ctx.put(c.edges.map((e) => ({ kind: 'star', id: e.node.nameWithOwner, payload: { repo: e.node.nameWithOwner, title: e.node.nameWithOwner, body: e.node.description, url: e.node.url, at: e.starredAt } })));
      if (!c.pageInfo.hasNextPage || c.edges.at(-1)?.starredAt < since) break;
      after = c.pageInfo.endCursor;
    }
    await ctx.saveState({ since: started });
  },
};

/* ---------- Slack ---------- */

export const slack = {
  id: 'slack', name: 'Slack', every: 60,
  help: 'A user token (xoxp-) from your own Slack app with the history, read and users:read scopes. Some workspaces need an admin to approve it.',
  fields: [{ key: 'token', label: 'User token', secret: true }],
  options: [{ key: 'channels', label: 'Only these channels (names; empty means all you are in)' }, { key: 'skip', label: 'Channels to leave out' }],
  async sync(ctx) {
    const api = async (method, params = {}) => {
      const j = await request(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${ctx.secrets.token}` }, signal: ctx.signal });
      if (!j.ok) throw new (/auth|token|revoked|inactive/.test(j.error) ? AuthError : Error)(`Slack: ${j.error}`);
      return j;
    };
    const every = async (method, params, key, fn) => {
      for (let cursor = ''; ;) { const j = await api(method, { ...params, cursor, limit: 200 }); await fn(j[key]); cursor = j.response_metadata?.next_cursor; if (!cursor) return; await sleep(1200, ctx.signal); }
    };
    const me = await api('auth.test');
    const users = {};
    await every('users.list', {}, 'members', (m) => m.forEach((u) => { users[u.id] = u.profile?.display_name || u.real_name || u.name; }));
    const only = list(ctx.config.channels), skip = list(ctx.config.skip), rooms = [];
    await every('users.conversations', { types: 'public_channel,private_channel,mpim,im', exclude_archived: 'true' }, 'channels', (c) => rooms.push(...c));
    const text = (t) => String(t || '').replace(/<@(\w+)(\|[^>]*)?>/g, (_, id) => `@${users[id] || id}`).replace(/<#\w+\|([^>]*)>/g, '#$1').replace(/<([^>|]+)\|([^>]+)>/g, '$2 ($1)').replace(/<([^>]+)>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const seen = { ...ctx.state.seen };
    for (const c of rooms) {
      const name = c.is_im ? users[c.user] || c.user : c.name;
      if ((only.length && !only.includes(name)) || skip.includes(name)) continue;
      let newest = seen[c.id] || '0';
      const rec = (m) => ({ kind: 'message', id: `${c.id}/${m.ts}`, payload: { chat: c.is_im ? name : `#${name}`, chat_id: c.id, from: users[m.user] || m.username || m.user, mine: m.user === me.user_id, text: text(m.text), at: Number(m.ts) * 1000, attachment: m.files?.[0]?.name, url: `${me.url}archives/${c.id}/p${m.ts.replace('.', '')}` } });
      await every('conversations.history', { channel: c.id, oldest: seen[c.id] || '0' }, 'messages', async (ms) => {
        await ctx.put(ms.filter((m) => !m.subtype || m.subtype === 'file_share' || m.subtype === 'thread_broadcast').map(rec));
        for (const m of ms) {
          if (m.ts > newest) newest = m.ts;
          if (m.reply_count) await every('conversations.replies', { channel: c.id, ts: m.ts }, 'messages', (rs) => ctx.put(rs.map(rec)));
        }
      });
      // Look back three days next time, so late replies to recent threads are picked up.
      seen[c.id] = newest === '0' ? '0' : String(Number(newest) - 3 * 86400);
      await ctx.saveState({ seen });
    }
  },
};

/* ---------- Granola ---------- */

export const granola = {
  id: 'granola', name: 'Granola', every: 60,
  help: 'In the Granola desktop app: Connect, Personal API keys. Granola only offers keys on some plans.',
  fields: [{ key: 'key', label: 'API key', secret: true }],
  options: [{ key: 'only_folders', label: 'Only notes in these folders (names)' }, { key: 'skip_folders', label: 'Never notes in these folders or folders inside them (part of the name, or a folder ID)' }, { key: 'areas', label: 'Part of life by folder, such as Maths=school, Family=personal' }],
  async sync(ctx) {
    const get = (p, o) => request(`https://public-api.granola.ai/v1${p}`, { headers: { authorization: `Bearer ${ctx.secrets.key}` }, signal: ctx.signal, ...o });
    const only = list(ctx.config.only_folders).map((x) => x.toLowerCase()), never = list(ctx.config.skip_folders).map((x) => x.toLowerCase());
    const areas = list(ctx.config.areas).map((x) => x.split('=').map((y) => y.trim().toLowerCase())).filter((x) => x[1]);
    const started = new Date(Date.now() - 3_600_000).toISOString();
    for (let cursor = ''; ;) {
      const j = await get(`/notes?${new URLSearchParams({ page_size: '30', ...(cursor && { cursor }), ...(ctx.state.since && { updated_after: ctx.state.since }) })}`);
      const notes = await pool(j.notes || [], 2, async (n) => {
        const full = await get(`/notes/${n.id}?include=transcript`, { allow: [404, 413] }) || await get(`/notes/${n.id}`, { allow: [404] });
        await sleep(300, ctx.signal);
        return full;
      });
      await ctx.put(notes.filter(Boolean).filter((n) => {
        const f = (n.folder_membership || []).map((x) => String(x.name).toLowerCase());
        const ids = (n.folder_membership || []).flatMap((x) => [x.id, x.parent_folder_id]).filter(Boolean).map((x) => x.toLowerCase());
        return !never.some((w) => ids.includes(w) || f.some((x) => x.includes(w))) && (!only.length || f.some((x) => only.includes(x)));
      }).map((n) => {
        const area = areas.find(([name]) => (n.folder_membership || []).some((x) => String(x.name).toLowerCase() === name))?.[1];
        return { kind: 'meeting', id: n.id, payload: n, ...(area && { area }) };
      }));
      if (!j.hasMore || !j.cursor) break;
      cursor = j.cursor;
    }
    await ctx.saveState({ since: started });
  },
};

/* ---------- Notion ---------- */

export const notion = {
  id: 'notion', name: 'Notion', every: 120,
  help: 'Create an internal integration in Notion with read access, then share the pages you want with it.',
  fields: [{ key: 'token', label: 'Integration token', secret: true }],
  async sync(ctx) {
    const api = (p, o = {}) => request(`https://api.notion.com/v1${p}`, { headers: { authorization: `Bearer ${ctx.secrets.token}`, 'notion-version': '2022-06-28' }, signal: ctx.signal, ...o });
    const rich = (r) => (r || []).map((x) => x.plain_text).join('');
    const text = async (id, depth = 0) => {
      const out = [];
      for (let cursor; ;) {
        const j = await api(`/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`, { allow: [400, 403, 404] });
        for (const b of j?.results || []) {
          const v = b[b.type] || {};
          const line = b.type === 'child_page' ? '' : rich(v.rich_text) || (v.cells || []).map(rich).join(' | ');
          if (line) out.push('  '.repeat(depth) + line);
          if (b.has_children && depth < 4 && !['child_page', 'child_database'].includes(b.type)) out.push(await text(b.id, depth + 1));
        }
        if (!j?.has_more || out.length > 3000) return out.join('\n');
        cursor = j.next_cursor;
      }
    };
    let newest = ctx.state.since || '';
    const since = newest;
    for (let cursor; ;) {
      const j = await api('/search', { method: 'POST', json: { page_size: 50, filter: { property: 'object', value: 'page' }, sort: { direction: 'descending', timestamp: 'last_edited_time' }, ...(cursor && { start_cursor: cursor }) } });
      const fresh = j.results.filter((p) => p.last_edited_time >= since);
      await ctx.put(await pool(fresh, 2, async (p) => {
        const title = rich(Object.values(p.properties || {}).find((x) => x.type === 'title')?.title);
        const props = Object.entries(p.properties || {}).filter(([, v]) => v.type !== 'title').map(([k, v]) => { const x = v[v.type]; const s = Array.isArray(x) ? x.map((y) => y.plain_text || y.name).filter(Boolean).join(', ') : x?.name ?? x?.start ?? (typeof x === 'object' ? '' : x); return s || s === 0 ? `${k}: ${s}` : null; }).filter(Boolean);
        return { kind: 'note', id: p.id, payload: { title: title || 'Untitled', text: [...props, await text(p.id)].join('\n'), created: p.created_time, modified: p.last_edited_time, url: p.url } };
      }));
      for (const p of fresh) if (p.last_edited_time > newest) newest = p.last_edited_time;
      if (!j.has_more || fresh.length < j.results.length) break;
      cursor = j.next_cursor;
    }
    await ctx.saveState({ since: newest });
  },
};

/* ---------- Microsoft Teams ---------- */

const MS_SCOPE = 'offline_access User.Read Chat.Read';
export const microsoft = {
  id: 'microsoft', name: 'Microsoft Teams', gives: ['teams'], device: true,
  help: 'Works with work or school accounts only. Register an app in Azure with "Allow public client flows" on. Schools often block this.',
  fields: [{ key: 'client_id', label: 'Application (client) ID' }, { key: 'tenant', label: 'Tenant (or "organizations")' }],
  start: ({ client_id, tenant }) => request(`https://login.microsoftonline.com/${encodeURIComponent(tenant || 'organizations')}/oauth2/v2.0/devicecode`, { method: 'POST', form: { client_id, scope: MS_SCOPE } })
    .then((d) => ({ code: d.device_code, show: d.user_code, url: d.verification_uri })),
  async exchange({ client_id, tenant }, code) {
    const t = await request(`https://login.microsoftonline.com/${encodeURIComponent(tenant || 'organizations')}/oauth2/v2.0/token`, { method: 'POST', form: { client_id, grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: code } });
    return { refresh_token: t.refresh_token, access_token: t.access_token, expires_at: Date.now() + t.expires_in * 1000 };
  },
};

export const teams = {
  id: 'teams', name: 'Teams chats', group: 'microsoft', every: 60,
  async sync(ctx) {
    const get = async (u) => {
      const s = ctx.secrets;
      if (Date.now() > (s.expires_at || 0) - 60_000) {
        const t = await request(`https://login.microsoftonline.com/${encodeURIComponent(s.tenant || 'organizations')}/oauth2/v2.0/token`, { method: 'POST', form: { client_id: s.client_id, grant_type: 'refresh_token', refresh_token: s.refresh_token, scope: MS_SCOPE }, signal: ctx.signal });
        await ctx.saveSecrets({ access_token: t.access_token, refresh_token: t.refresh_token || s.refresh_token, expires_at: Date.now() + t.expires_in * 1000 });
      }
      return request(u.startsWith('http') ? u : `https://graph.microsoft.com/v1.0${u}`, { headers: { authorization: `Bearer ${ctx.secrets.access_token}` }, signal: ctx.signal });
    };
    const me = await get('/me');
    const since = ctx.state.since || '';
    const started = new Date(Date.now() - 3_600_000).toISOString();
    for (let u = '/me/chats?$expand=members&$top=50'; u;) {
      const j = await get(u);
      for (const c of j.value) {
        const chat = c.topic || (c.members || []).filter((m) => m.userId !== me.id).map((m) => m.displayName).join(', ') || 'Chat';
        for (let v = `/me/chats/${c.id}/messages?$top=50`; v;) {
          const k = await get(v);
          await ctx.put(k.value.filter((m) => m.messageType === 'message' && !m.deletedDateTime).map((m) => ({ kind: 'message', id: `${c.id}/${m.id}`, payload: { chat, chat_id: c.id, from: m.from?.user?.displayName, mine: m.from?.user?.id === me.id, text: m.body?.contentType === 'html' ? htmlToText(m.body.content) : m.body?.content, at: m.createdDateTime, attachment: m.attachments?.[0]?.name } })));
          v = k.value.at(-1)?.lastModifiedDateTime < since ? null : k['@odata.nextLink'];
        }
      }
      u = j['@odata.nextLink'];
    }
    await ctx.saveState({ since: started });
  },
};

/* ---------- Coding time ---------- */

export const coding = {
  id: 'coding', name: 'Coding time (Hackatime or WakaTime)', every: 180,
  help: 'WakaTime-compatible. Hackatime base address: https://hackatime.hackclub.com/api/hackatime/v1',
  fields: [{ key: 'key', label: 'API key', secret: true }],
  options: [{ key: 'base', label: 'API base address' }, { key: 'from', label: 'First day to fetch (YYYY-MM-DD)' }],
  async sync(ctx) {
    const base = (ctx.config.base || 'https://wakatime.com/api/v1').replace(/\/$/, '');
    const headers = { authorization: `Basic ${Buffer.from(ctx.secrets.key).toString('base64')}` };
    const day = 86_400_000, iso = (t) => new Date(t).toISOString().slice(0, 10);
    let at = Date.parse(ctx.state.next || ctx.config.from || iso(Date.now() - 13 * day));
    let last = ctx.state.last || '';
    for (; at <= Date.now(); at += 7 * day) {
      const j = await request(`${base}/users/current/summaries?start=${iso(at)}&end=${iso(Math.min(at + 6 * day, Date.now()))}`, { headers, signal: ctx.signal });
      for (const d of j.data || []) { const on = d.range?.date || String(d.range?.start).slice(0, 10); if (on > last && (d.projects || []).some((p) => p.total_seconds > 0)) last = on; }
      await ctx.put((j.data || []).map((d) => ({ kind: 'coding-day', id: d.range?.date || String(d.range?.start).slice(0, 10), payload: { day: d.range?.date || String(d.range?.start).slice(0, 10), projects: (d.projects || []).map((p) => ({ name: p.name, seconds: p.total_seconds })) } })));
    }
    await ctx.saveState({ next: iso(Date.now() - 3 * day), last });
    if (last && Date.now() - Date.parse(last) > 5 * day) ctx.notice(`nothing recorded since ${last}`); // the tracker has stopped, not this
  },
};

/* ---------- Calendar feeds ---------- */

export function parseIcs(text) {
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let e = null, name;
  const un = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  const when = (v, params) => {
    const m = v.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/);
    if (!m) return null;
    const utc = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    const tz = params.match(/TZID="?([^;:"]+)/)?.[1];
    if (!m[4] || m[7] || !tz) return new Date(utc).toISOString();
    try { // Find the offset of that zone at that moment.
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(utc).map((x) => [x.type, +x.value]));
      return new Date(utc - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - utc)).toISOString();
    } catch { return new Date(utc).toISOString(); }
  };
  for (const l of lines) {
    const i = l.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (i < 0) continue;
    const [key, ...rest] = l.slice(0, i).split(';'), v = l.slice(i + 1), params = rest.join(';');
    if (key === 'BEGIN' && v === 'VEVENT') e = {};
    else if (key === 'END' && v === 'VEVENT') { if (e?.start) events.push(e); e = null; }
    else if (key === 'X-WR-CALNAME') name = un(v);
    else if (e) {
      if (key === 'DTSTART') { e.start = when(v, params); e.allDay = !v.includes('T'); }
      else if (key === 'DTEND') e.end = when(v, params);
      else if (key === 'SUMMARY') e.title = un(v);
      else if (key === 'DESCRIPTION') e.description = un(v);
      else if (key === 'LOCATION') e.location = un(v);
      else if (key === 'STATUS') e.status = v;
      else if (key === 'UID') e.uid = v;
      else if (key === 'RRULE') e.repeats = v;
    }
  }
  return { name, events };
}

export const ics = {
  id: 'ics', name: 'Calendar feed (ICS)', every: 180,
  help: 'Any calendar with a private ICS address, such as a school timetable. Repeating events are stored once.',
  fields: [{ key: 'url', label: 'Feed address', secret: true }],
  async sync(ctx) {
    const cal = parseIcs(await request(ctx.secrets.url.replace(/^webcal:/, 'https:'), { as: 'text', signal: ctx.signal, headers: { accept: 'text/calendar, */*' } }));
    await ctx.put(cal.events.map((e) => ({ kind: 'event', id: `${e.uid}/${e.start}`, payload: { ...e, calendar: cal.name || ctx.label } })));
  },
};

/* ---------- Any other mailbox ---------- */

export const imap = {
  id: 'imap', name: 'Other email (IMAP)', every: 20,
  help: 'Zoho, iCloud, Outlook and most others. Use an app password, not your main one.',
  fields: [{ key: 'host', label: 'Server, such as imap.zoho.com' }, { key: 'user', label: 'Email address' }, { key: 'pass', label: 'App password', secret: true }],
  options: [{ key: 'skip_words', label: 'Never store mail containing these words' }],
  async sync(ctx) {
    const { host, user, pass } = ctx.secrets;
    const skip = skipper(ctx.config.skip_words);
    const c = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 120_000 });
    c.on('error', () => {});
    try { await c.connect(); } catch (e) { throw e.authenticationFailed ? new AuthError('The mail server refused the sign-in.') : new Error(`${host}: ${e.message}`); }
    try {
      const boxes = { ...ctx.state.boxes };
      for (const b of await c.list()) {
        if (b.flags?.has('\\Noselect') || ['\\Junk', '\\Trash', '\\Drafts', '\\All'].includes(b.specialUse)) continue;
        const lock = await c.getMailboxLock(b.path, { readOnly: true });
        try {
          const v = String(c.mailbox.uidValidity);
          let last = boxes[b.path]?.v === v ? boxes[b.path].uid : 0;
          const uids = ((await c.search({ uid: `${last + 1}:*` }, { uid: true })) || []).filter((u) => u > last).sort((x, y) => x - y);
          for (const part of chunks(uids, 50)) {
            const out = [];
            for await (const m of c.fetch(part, { uid: true, internalDate: true, source: { maxLength: 1_000_000 } }, { uid: true })) {
              const p = await simpleParser(m.source, { skipImageLinks: true }).catch(() => null);
              if (!p) continue;
              const payload = { from: p.from?.text, to: [p.to].flat().map((x) => x?.text).filter(Boolean).join(', '), cc: [p.cc].flat().map((x) => x?.text).filter(Boolean).join(', ') || undefined, subject: p.subject, date: p.date || m.internalDate, text: (p.text || htmlToText(p.html || '')).slice(0, 100_000), attachments: p.attachments.map((a) => a.filename).filter(Boolean), message_id: p.messageId, labels: [b.path], sent: b.specialUse === '\\Sent' || !!p.from?.value?.some((f) => f.address?.toLowerCase() === user.toLowerCase()) };
              if (!skip(payload)) out.push({ kind: 'email', id: p.messageId || `${b.path}/${v}/${m.uid}`, payload });
            }
            await ctx.put(out);
            last = part.at(-1); boxes[b.path] = { v, uid: last };
            await ctx.saveState({ boxes });
          }
        } finally { lock.release(); }
      }
    } finally { await c.logout().catch(() => c.close()); }
  },
};
