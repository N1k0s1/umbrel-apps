/**
 * Instagram has no way to read your own account, but Meta can send an export to Google Drive every day. This reads those, with a Google sign-in that is already here.
 * Meta leaves loose JSON files in a folder such as instagram-sam-2027-01-02-AbC. Photos and videos are left where they are.
 */
import { hash, metaText, redact } from '../../agent/parse.mjs';
import { pool } from '../util.js';
import { call } from './google.js';

const D = 'https://www.googleapis.com/drive/v3/files', TYPES = "(mimeType = 'application/json' or mimeType = 'text/plain' or mimeType = 'application/octet-stream')";
const PAGES = { liked_posts: 'Liked a post', saved_posts: 'Saved a post', story_likes: 'Liked a story', reposts: 'Reposted a post', liked_comments: 'Liked a comment' };
const WANTED = new RegExp(`^(message|${Object.keys(PAGES).join('|')}|post_comments|reels_comments|posts|word_or_phrase_searches|followers|following)(_\\d+)?\\.json$`);
const text = (s) => metaText(s).trim(), when = (s) => { const n = Number(s); return n > 0 ? new Date(n > 1e11 ? n : n * 1000).toISOString() : null; };
/** The entries of a page, whether they are the whole file or under a name. */
const entries = (j) => (Array.isArray(j) ? j : Object.values(j || {}).find(Array.isArray) || []);

/** Meta has written these three ways over the years. This finds a named value in any of them. */
function field(e, name) {
  const m = e.string_map_data?.[name]; if (m) return text(m.value || m.href);
  let found = ''; (function walk(list) { for (const x of list || []) { if (found) return; if (x?.label === name && (x.value || x.href)) found = text(x.value || x.href); else walk(x?.dict); } })(e.label_values); return found;
}
const stamp = (e) => when(e.timestamp ?? e.string_list_data?.[0]?.timestamp ?? Object.values(e.string_map_data || {}).find((x) => x?.timestamp)?.timestamp ?? e.creation_timestamp ?? e.media?.[0]?.creation_timestamp);
const link = (e) => { const all = [field(e, 'URL'), e.string_list_data?.[0]?.href, ...Object.values(e.string_map_data || {}).map((x) => x?.href)]; return all.find((u) => /^https:\/\/(www\.)?instagram\.com\//.test(u || '')); };
/** Whose it was: "Cafe @cafe.nz", or just the username in the older files. */
function owner(e) {
  const part = (e.label_values || []).find((x) => x?.title === 'Owner'), name = part && field({ label_values: part.dict }, 'Name'), user = part ? field({ label_values: part.dict }, 'Username') : text(e.title);
  return [name, user && `@${user}`].filter(Boolean).join(' ');
}

/** One file of the export, as records. A file that is not worth keeping gives nothing. */
export function instagramFile(j, file, { me = '' } = {}) {
  const page = file.replace(/(_\d+)?\.json$/, ''), out = [], add = (kind, key, at, payload) => { if (at) out.push({ kind, id: `${page}/${hash([at, ...key].join('|'))}`, payload: { ...payload, at } }); };
  if (page === 'message') {
    if (!Array.isArray(j?.messages)) return out; const chat_id = j.thread_path || hash(JSON.stringify(j.participants)), chat = text(j.title);
    for (const m of j.messages) {
      const from = text(m.sender_name), at = when(m.timestamp_ms), attachment = m.photos ? 'photo' : m.videos ? 'video' : m.audio_files ? 'voice message' : undefined;
      const said = text(m.content), shared = [m.share?.link, text(m.share?.share_text)].filter(Boolean), lines = [...(/ sent an attachment\.$/.test(said) && (shared.length || attachment) ? [] : [said]), ...shared.filter((x) => !said.includes(x))].filter(Boolean), words = redact(lines.join('\n')) || undefined;
      if (from && at && (words || attachment)) out.push({ kind: 'message', id: hash([chat_id, m.timestamp_ms, from, words || attachment].join('|')), payload: { chat, chat_id, from, mine: !!me && from.toLowerCase() === me.trim().toLowerCase(), text: words, attachment, at } });
    }
    return out;
  }
  for (const e of entries(j)) {
    const at = stamp(e), url = link(e);
    if (PAGES[page]) { const who = owner(e); add('activity', [url, who], at, { title: `${PAGES[page]}${who ? ` by ${who}` : ''}`, app: 'Instagram', url, detail: field(e, 'Caption').slice(0, 1500) || undefined }); }
    else if (page === 'post_comments' || page === 'reels_comments') { const said = field(e, 'Comment'), who = field(e, 'Media Owner'); if (said) add('activity', [who, said], at, { title: `Commented on ${who ? `@${who}'s` : 'a'} post: ${said.replace(/\n/g, ' ').slice(0, 120)}`, app: 'Instagram', detail: said }); }
    else if (page === 'posts') { const words = text(e.title || e.media?.[0]?.title); if (e.media) add('post', [], at, { title: `Instagram post${words ? `: ${words.split('\n')[0].slice(0, 100)}` : ''}`, text: words || undefined }); }
    else if (page === 'word_or_phrase_searches') { const query = field(e, 'Search'); if (query) add('search', [query], at, { query, engine: 'Instagram' }); }
    else if (page === 'followers' || page === 'following') { const user = text(e.string_list_data?.[0]?.value || e.title || field(e, 'Username')); if (user && at) out.push({ kind: 'connection', id: user, payload: { name: user, at } }); }
  }
  return out;
}

export const instagram = {
  id: 'instagram', name: 'Instagram, from the export Meta sends to Google Drive', borrows: 'google', needs: 'drive', every: 180,
  help: 'In Instagram: Accounts Center, Your information and permissions, Export your information. Choose Google Drive, JSON and daily. Then choose here the Google account it goes to.',
  fields: [],
  options: [{ key: 'me', label: 'Your name as it shows in Instagram chats' }, { key: 'folder', label: 'How the export folder starts, such as instagram-sam' }, { key: 'after', label: 'Only what happened after this moment, such as 2027-01-01T00:00:00Z' }],
  async sync(ctx) {
    const started = new Date(Date.now() - 3_600_000).toISOString(), since = ctx.state.since, start = String(ctx.config.folder || 'instagram-').toLowerCase(), after = ctx.config.after && !Number.isNaN(Date.parse(ctx.config.after)) ? new Date(ctx.config.after).toISOString() : '';
    const up = new Map(), folder = (id) => { if (!up.has(id)) up.set(id, call(ctx, `${D}/${id}?fields=name,parents`, { allow: [403, 404] })); return up.get(id); };
    /** Only files somewhere under the export's own folder, so another account's export, or any other JSON, is left alone. */
    const ours = async (f) => { for (let id = f.parents?.[0], n = 0; id && n < 12; n++) { const p = await folder(id); if (!p) return false; if (String(p.name).toLowerCase().startsWith(start)) return true; id = p.parents?.[0]; } return false; };
    const people = { ...ctx.state.people }; let page = '', newest = ctx.state.newest || '';
    do {
      const q = `trashed = false and ${TYPES}${since ? ` and modifiedTime > '${since}'` : after ? ` and modifiedTime > '${after}'` : ''}`;
      const j = await call(ctx, `${D}?${new URLSearchParams({ q, pageSize: '200', orderBy: 'modifiedTime', fields: 'nextPageToken,files(id,name,parents,size,modifiedTime)', ...(page && { pageToken: page }) })}`);
      await pool((j.files || []).filter((f) => WANTED.test(f.name) && Number(f.size || 0) < 80e6), 4, async (f) => {
        if (!await ours(f)) return; const raw = await call(ctx, `${D}/${f.id}?alt=media`, { as: 'text', allow: [404] }); let data; try { data = JSON.parse(raw); } catch { return; }
        const all = instagramFile(data, f.name, { me: ctx.config.me }).filter((r) => !after || r.payload.at > after), rows = all.filter((r) => r.kind !== 'connection');
        for (const r of all) if (r.kind === 'connection') people[r.id] = { ...people[r.id], [f.name.startsWith('followers') ? 'in' : 'out']: r.payload.at }; for (let i = 0; i < rows.length; i += 1000) await ctx.put(rows.slice(i, i + 1000)); if (f.modifiedTime > newest) newest = f.modifiedTime;
      });
      page = j.nextPageToken || '';
    } while (page);
    // Followers and following come in separate files, perhaps on different days, and are one person here.
    await ctx.put(Object.entries(people).filter(([k, p]) => JSON.stringify(p) !== JSON.stringify(ctx.state.people?.[k])).map(([user, p]) => ({ kind: 'connection', id: user, payload: { name: user, url: `https://www.instagram.com/${user}`, at: [p.in, p.out].filter(Boolean).sort()[0], note: p.in && p.out ? 'Instagram: follow each other' : p.in ? 'Instagram: follows me' : 'Instagram: I follow them' } })));
    await ctx.saveState({ people, since: started, newest, first: ctx.state.first || started });
    const quiet = Date.now() - Date.parse(newest || ctx.state.first || started); if (quiet > 4 * 864e5) ctx.notice(newest ? `Meta has not sent an export since ${newest.slice(0, 10)}` : 'Meta has not sent an export yet');
  },
};
