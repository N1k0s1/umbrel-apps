/** Discord servers, read by a bot the owner has invited. Never a user token: that breaks Discord's rules. */
import { redact } from '../../agent/parse.mjs';
import { AuthError, request } from '../http.js';
import { list } from '../util.js';

const API = 'https://discord.com/api/v10';
const DAY = 86_400_000n;
const later = (a, b) => (BigInt(a || 0) > BigInt(b || 0) ? a : b);

export const discord = {
  id: 'discord', name: 'Discord server', every: 30,
  help: 'A bot token from the Discord Developer Portal. Turn on Message Content Intent (and Server Members Intent for nicknames), and give the bot View Channels and Read Message History. Passwords and keys pasted in messages are removed.',
  fields: [{ key: 'token', label: 'Bot token', secret: true }],
  options: [{ key: 'servers', label: 'Only these servers (names; empty means every server the bot is in)' }, { key: 'skip', label: 'Channels to leave out' }, { key: 'me', label: 'Your Discord username, so your own messages are marked' }],
  async sync(ctx) {
    const get = (p) => request(API + p, { headers: { authorization: `Bot ${ctx.secrets.token}`, 'user-agent': 'DiscordBot (life-store, 1.0)' }, signal: ctx.signal, allow: [403, 404] });
    const only = list(ctx.config.servers).map((s) => s.toLowerCase()), skip = list(ctx.config.skip).map((s) => s.toLowerCase().replace(/^#/, '')), me = String(ctx.config.me || '').toLowerCase();
    const seen = { ...ctx.state.seen };
    const servers = ((await get('/users/@me/guilds')) || []).filter((g) => !only.length || only.includes(g.name.toLowerCase()));
    if (!servers.length) throw new AuthError('The bot is not in any matching server.');
    // Finished threads are only listed once a day. Open ones are checked every time.
    const sweep = !ctx.state.swept || Date.now() - ctx.state.swept > Number(DAY);
    for (const g of servers) {
      const channels = (await get(`/guilds/${g.id}/channels`)) || [], names = new Map(), rooms = new Map(channels.map((c) => [c.id, c.name]));
      for (let after = '0'; ;) { const page = await get(`/guilds/${g.id}/members?limit=1000&after=${after}`); for (const m of page || []) names.set(m.user.id, m.nick || m.user.global_name || m.user.username); if (!page || page.length < 1000) break; after = page.at(-1).user.id; }
      const readable = channels.filter((c) => [0, 2, 5, 15, 16].includes(c.type) && !skip.includes(c.name.toLowerCase()));
      const threads = new Map(((await get(`/guilds/${g.id}/threads/active`))?.threads || []).map((t) => [t.id, t]));
      if (sweep) for (const c of readable.filter((x) => x.type !== 2)) for (const kind of ['public', 'private']) for (let before = ''; ;) {
        const j = await get(`/channels/${c.id}/threads/archived/${kind}?limit=100${before && `&before=${encodeURIComponent(before)}`}`);
        for (const t of j?.threads || []) threads.set(t.id, t);
        if (!j?.has_more || !j.threads.length) break;
        before = j.threads.at(-1).thread_metadata.archive_timestamp;
      }
      const parents = new Map(readable.map((c) => [c.id, c]));
      for (const t of threads.values()) rooms.set(t.id, t.name);
      const all = [...readable.filter((c) => c.type < 15).map((c) => [c, `#${c.name}`]), ...[...threads.values()].filter((t) => parents.has(t.parent_id)).map((t) => [t, `#${parents.get(t.parent_id).name} > ${t.name}`])];
      const text = (s) => redact(String(s || '').replace(/<@!?(\d+)>/g, (_, id) => `@${names.get(id) || id}`).replace(/<#(\d+)>/g, (_, id) => `#${rooms.get(id) || id}`).replace(/<a?(:\w+:)\d+>/g, '$1'));
      for (const [c, chat] of all) {
        if (!c.last_message_id || later(c.last_message_id, seen[c.id]) === seen[c.id]) continue;
        // Go back two days, so edits to recent messages are picked up.
        const back = BigInt(seen[c.id] || 0) - ((2n * DAY) << 22n);
        let after = back > 0n ? String(back) : '0', newest = seen[c.id];
        for (;;) {
          const page = await get(`/channels/${c.id}/messages?limit=100&after=${after}`);
          if (!page?.length) break;
          await ctx.put(page.filter((m) => [0, 19, 20, 21].includes(m.type)).map((m) => ({ kind: 'message', id: m.id, payload: {
            chat: `${g.name} ${chat}`, chat_id: c.id, from: names.get(m.author?.id) || m.author?.global_name || m.author?.username, mine: !!me && m.author?.username?.toLowerCase() === me, at: m.timestamp,
            text: [text(m.content), ...(m.embeds || []).map((e) => text([e.title, e.description].filter(Boolean).join(': ')).slice(0, 1000)), m.poll && `Poll: ${text(m.poll.question?.text)}`].filter(Boolean).join('\n') || undefined,
            attachment: m.attachments?.map((a) => a.filename).join(', ') || undefined, url: `https://discord.com/channels/${g.id}/${c.id}/${m.id}` } })));
          for (const m of page) after = later(m.id, after);
          newest = later(newest, after);
          if (page.length < 100) break;
        }
        seen[c.id] = later(newest, c.last_message_id);
        await ctx.saveState({ ...ctx.state, seen });
      }
    }
    await ctx.saveState({ seen, swept: sweep ? Date.now() : ctx.state.swept });
  },
};
