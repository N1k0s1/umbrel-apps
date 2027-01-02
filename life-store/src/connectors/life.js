/** Money, Jellyfin and Home Assistant. All read-only: nothing here can move money or switch a light. What Ask can change in Home Assistant is in once.js. */
import { request, AuthError } from '../http.js';
import { list, pool } from '../util.js';

export const akahu = {
  id: 'akahu', name: 'Akahu (New Zealand banks and Sharesies)', every: 180,
  help: 'A personal app at my.akahu.nz, under Developers. Covers ANZ, ASB, BNZ, Westpac, Kiwibank, Sharesies and more.',
  fields: [{ key: 'app_token', label: 'App token', secret: true }, { key: 'user_token', label: 'User token', secret: true }],
  options: [{ key: 'not_spending', label: 'Accounts to leave out of your spending, such as a business account (part of the name)' }, { key: 'own_transfers', label: 'Words that mean you moved money to yourself, such as your own name on statements or another bank you use' }],
  async sync(ctx) {
    const headers = { authorization: `Bearer ${ctx.secrets.user_token}`, 'x-akahu-id': ctx.secrets.app_token };
    const get = async (p, o) => { const j = await request(`https://api.akahu.io/v1${p}`, { headers, signal: ctx.signal, ...o }); if (j?.success === false) throw new AuthError(`Akahu: ${j.message}`); return j; };
    await get('/refresh', { method: 'POST', tries: 1, allow: [400, 403, 404, 429] }).catch((e) => { if (e instanceof AuthError) throw e; });
    const accounts = (await get('/accounts')).items || [];
    const currency = Object.fromEntries(accounts.map((a) => [a._id, a.balance?.currency]));
    const out = list(ctx.config.not_spending).map((x) => x.toLowerCase()), own = list(ctx.config.own_transfers).map((x) => x.toLowerCase()), aside = new Set(accounts.filter((a) => out.some((x) => String(a.name).toLowerCase().includes(x))).map((a) => a._id));
    await ctx.put(accounts.map((a) => ({ kind: 'account', id: a._id, payload: a })));
    const start = new Date(ctx.state.done ? Date.now() - 14 * 86_400_000 : Date.UTC(2015, 0, 1)).toISOString();
    for (let cursor = ''; ;) {
      const j = await get(`/transactions?start=${encodeURIComponent(start)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      await ctx.put((j.items || []).map((t) => ({ kind: 'tx', id: t._id, payload: { ...t, currency: currency[t._account], ...(aside.has(t._account) && { not_spending: true }), ...(own.some((x) => String(t.description).toLowerCase().includes(x)) && { own_transfer: true }) } })));
      cursor = j.cursor?.next;
      if (!cursor) break;
    }
    await ctx.saveState({ done: true });
    // Akahu answers happily while one of its banks has stopped, so look at when each bank last refreshed.
    const seen = new Map();
    for (const a of accounts) { const at = Date.parse(a.refreshed?.balance), bank = a.connection?.name || a.name; if (at && !aside.has(a._id)) seen.set(bank, Math.max(at, seen.get(bank) || 0)); }
    for (const [bank, at] of seen) if (Date.now() - at > 3 * 86_400_000) ctx.notice(`${bank} has not updated since ${new Date(at).toISOString().slice(0, 10)}`);
  },
};

export const wise = {
  id: 'wise', name: 'Wise', every: 180,
  help: 'A read-only personal token: Wise, Settings, API tokens.',
  fields: [{ key: 'token', label: 'API token', secret: true }],
  async sync(ctx) {
    const get = (p) => request(`https://api.wise.com${p}`, { headers: { authorization: `Bearer ${ctx.secrets.token}` }, signal: ctx.signal });
    const since = ctx.state.done ? new Date(Date.now() - 14 * 86_400_000).toISOString() : '2015-01-01T00:00:00.000Z';
    for (const p of await get('/v2/profiles')) {
      await ctx.put((await get(`/v4/profiles/${p.id}/balances?types=STANDARD,SAVINGS`)).map((b) => ({ kind: 'account', id: b.id, payload: b })));
      for (let cursor = ''; ;) {
        const j = await get(`/v1/profiles/${p.id}/activities?${new URLSearchParams({ since, size: '100', ...(cursor && { nextCursor: cursor }) })}`);
        await ctx.put((j.activities || []).map((a) => ({ kind: 'tx', id: a.id, payload: { ...a, profile: p.id } })));
        if (!j.cursor || !j.activities?.length || j.cursor === cursor) break;
        cursor = j.cursor;
      }
    }
    await ctx.saveState({ done: true });
  },
};

export const jellyfin = {
  id: 'jellyfin', name: 'Jellyfin', every: 180,
  help: 'An API key from Jellyfin: Dashboard, API Keys. On umbrelOS the address is usually http://umbrel.local:8096.',
  fields: [{ key: 'url', label: 'Address' }, { key: 'key', label: 'API key', secret: true }],
  options: [{ key: 'user', label: 'User name' }],
  async sync(ctx) {
    const get = (p) => request(ctx.secrets.url.replace(/\/$/, '') + p, { headers: { authorization: `MediaBrowser Token="${ctx.secrets.key}"` }, signal: ctx.signal });
    const users = await get('/Users');
    const user = users.find((u) => u.Name.toLowerCase() === String(ctx.config.user || '').toLowerCase()) || (users.length === 1 && users[0]);
    if (!user) throw new Error(`Set the user name. This server has: ${users.map((u) => u.Name).join(', ')}`);
    const j = await get(`/Items?userId=${user.Id}&recursive=true&filters=IsPlayed&includeItemTypes=Movie,Episode&sortBy=DatePlayed&sortOrder=Descending&enableUserData=true&limit=5000`);
    await ctx.put((j.Items || []).filter((i) => i.UserData?.LastPlayedDate).map((i) => ({ kind: 'watched', id: `${i.Id}/${i.UserData.LastPlayedDate}`, payload: { at: i.UserData.LastPlayedDate, title: i.SeriesName ? `${i.SeriesName}: ${i.Name}` : i.Name, detail: i.SeasonName || String(i.ProductionYear || ''), type: i.Type, minutes: i.RunTimeTicks / 6e8 } })));
  },
};

export const homeAssistant = {
  id: 'home-assistant', name: 'Home Assistant', every: 60,
  help: 'Records when people arrive and leave, and any on and off switches you name. Needs a long-lived token from your Home Assistant profile, under Security.',
  fields: [{ key: 'url', label: 'Address' }, { key: 'token', label: 'Long-lived token', secret: true }],
  options: [{ key: 'entities', label: 'People to record (empty means everyone)' }, { key: 'switches', label: 'Switches to record, such as input_boolean.instagram_open' }, { key: 'times', label: 'Times Ask can change for one day, such as Wake up = input_datetime.wake_up_once | 6am on weekdays' }, { key: 'morning', label: 'The morning, for alarms on your iPhone: weekdays = input_datetime.a, weekends = input_datetime.b, once = input_datetime.c, after = input_number.d, every = input_number.e, count = input_number.f, weekend_alarm = input_boolean.g, up = input_boolean.h' }, { key: 'controls', label: 'Things Ask can switch on and off, such as Bedroom lamp = light.bedroom' }, { key: 'music', label: 'Speakers Ask can play music on, from Music Assistant, such as Den = media_player.den' }],
  async sync(ctx) {
    const get = (p) => request(ctx.secrets.url.replace(/\/$/, '') + p, { headers: { authorization: `Bearer ${ctx.secrets.token}` }, signal: ctx.signal });
    const chosen = list(ctx.config.entities);
    const ids = chosen.length ? chosen : (await get('/api/states')).filter((s) => s.entity_id.startsWith('person.')).map((s) => s.entity_id);
    const switches = list(ctx.config.switches); if (!ids.length && !switches.length) return;
    const from = ctx.state.since || new Date(Date.now() - 10 * 86_400_000).toISOString();
    const now = new Date().toISOString();
    const j = await get(`/api/history/period/${from}?end_time=${encodeURIComponent(now)}&filter_entity_id=${[...ids, ...switches].join(',')}&minimal_response`);
    for (const h of j) {
      const who = h[0]?.attributes?.friendly_name || h[0]?.entity_id;
      // The first entry is the state at the start of the window, not a change.
      await ctx.put(h.slice(1).filter((s) => !['unknown', 'unavailable'].includes(s.state)).map((s) => ({ id: `${h[0].entity_id}/${s.last_changed}`, ...(switches.includes(h[0].entity_id) ? { kind: 'signal', payload: { entity: h[0].entity_id, name: who, state: s.state, at: s.last_changed } } : { kind: 'place', payload: { who, state: s.state, at: s.last_changed } }) })));
    }
    await ctx.saveState({ since: now });
  },
};

export const personalOs = {
  id: 'personal-os', name: 'Personal OS', every: 360,
  help: 'People, reminders and the year plan from a Personal OS site, through its own MCP address.',
  fields: [{ key: 'url', label: 'Address' }, { key: 'key', label: 'MCP key', secret: true }],
  async sync(ctx) {
    const call = async (name, args) => {
      const j = await request(`${ctx.secrets.url.replace(/\/$/, '')}/api/mcp?key=${encodeURIComponent(ctx.secrets.key)}`, { method: 'POST', json: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, signal: ctx.signal });
      if (j.error || j.result?.isError) throw new Error(`Personal OS: ${j.error?.message || j.result.content?.[0]?.text}`);
      return JSON.parse(j.result.content[0].text);
    };
    const started = new Date(Date.now() - 3_600_000).toISOString();
    const { people } = await call('os_api', { path: 'people', query: { limit: 1000 } });
    const fresh = people.filter((p) => !ctx.state.since || !p.updated_at || new Date(p.updated_at).toISOString() > ctx.state.since);
    await ctx.put(await pool(fresh, 3, async (p) => {
      const full = await call('get_person', { id: p.id }).catch(() => p);
      const notes = (full.timeline || []).map((n) => `${n.day}: ${n.text}`);
      const line = (label, v) => (v && String(v) ? `${label}: ${v}` : null);
      return { kind: 'contact', id: p.id, payload: { name: p.name, company: p.company, role: p.role, emails: p.email ? [p.email] : undefined, phones: p.phone ? [p.phone] : undefined, url: p.linkedin, at: p.created_at,
        note: [p.notes, line('Met at', p.event), line('Last seen', p.last_seen), line('Follow up', [p.follow_up, p.follow_up_note].filter(Boolean).join(' ')), line('Tags', (p.tags || []).join(', ')), ...notes].filter(Boolean).join('\n') || undefined } };
    }));
    await ctx.put((await call('os_api', { path: 'reminders', query: { all: 1 } }).then((r) => r.reminders || r, () => [])).filter?.((r) => r.id).map((r) => ({ kind: 'reminder', id: r.id, payload: { title: r.text, note: r.notes, due: r.due_at, done: !!r.done_at, done_at: r.done_at, created: r.created_at, list: r.area } })) || []);
    const plan = await call('get_gap_year_plan', {}).catch(() => null);
    if (plan?.months) {
      const flat = (v) => (Array.isArray(v) ? v.map(flat).filter(Boolean).join('\n') : v && typeof v === 'object' ? flat(v.text || v.name || '') + (v.done ? ' (done)' : '') : v ? String(v) : '');
      await ctx.put([{ kind: 'note', id: 'plan', payload: { title: plan.title || 'Year plan', modified: plan.updated_at || plan.edited_at, text: [flat(plan.goal), ...plan.months.map((m) => [m.label, ...Object.entries(m).filter(([k, v]) => Array.isArray(v) && v.length && k !== 'label').map(([k, v]) => `${k}: ${flat(v).replaceAll('\n', '; ')}`)].join('\n'))].filter(Boolean).join('\n\n') } }]);
    }
    await ctx.saveState({ since: started });
  },
};

/**
 * Zepp has no public API. This uses the same address its own website uses, with your own sign-in, and only reads.
 * It can stop working without notice, and the sign-in lasts weeks rather than for ever.
 */
const ZEPP_HOSTS = ['api-mifit-us2.zepp.com', 'api-mifit-us3.zepp.com', 'api-mifit.huami.com', 'api-mifit-de2.zepp.com', 'api-mifit-sg2.zepp.com'];

export const zepp = {
  id: 'zepp', name: 'Zepp (Amazfit watches)', every: 180,
  help: 'Unofficial. Sign in at https://user.huami.com/privacy/index.html, then copy the "apptoken" cookie. Your user ID is in the Zepp app under Profile. Expect to repeat this every month or so: Apple Health through your phone is the hands-off route.',
  fields: [{ key: 'token', label: 'App token', secret: true }, { key: 'user_id', label: 'User ID' }],
  options: [{ key: 'from', label: 'First day to fetch (YYYY-MM-DD)' }, { key: 'host', label: 'Server, if yours is not found automatically' }],
  async sync(ctx) {
    const day = 86_400_000, iso = (t) => new Date(t).toISOString().slice(0, 10), id = encodeURIComponent(ctx.secrets.user_id);
    const get = (host, path, extra) => request(`https://${host}${path}`, { headers: { apptoken: ctx.secrets.token, appPlatform: 'web', appname: 'com.xiaomi.hm.health', ...extra }, signal: ctx.signal, tries: 4 });
    const band = (host, from, to) => get(host, `/v1/data/band_data.json?query_type=detail&device_type=android_phone&userid=${id}&from_date=${from}&to_date=${to}`);

    let host = ctx.config.host || ctx.state.host;
    if (!host) { // Accounts live on one regional server, and the others answer with an error or nothing.
      let refused;
      for (const h of ZEPP_HOSTS) {
        const j = await band(h, iso(Date.now() - 14 * day), iso(Date.now())).catch((e) => { refused = e; return null; });
        if (j?.data?.length) { host = h; break; }
      }
      if (!host) throw refused instanceof AuthError ? refused : new Error(`No recent watch data on any Zepp server${refused ? ` (${refused.message})` : ''}`);
    }
    let at = Date.parse(ctx.state.next || ctx.config.from || iso(Date.now() - 3 * 365 * day));
    for (; at <= Date.now() + day; at += 30 * day) {
      const to = iso(Math.min(at + 29 * day, Date.now() + day));
      const j = await band(host, iso(at), to);
      await ctx.put((j.data || []).filter((d) => d.date_time).map((d) => {
        let summary = {};
        try { summary = JSON.parse(Buffer.from(d.summary || '', 'base64').toString('utf8')); } catch { /* a day with no summary */ }
        return { kind: 'watch-day', id: `${d.date_time}/${d.device_id || d.source || ''}`, payload: { day: d.date_time, summary, hr: d.data_hr } };
      }));
      const s = await get(host, `/users/${id}/events?eventType=all_day_stress&from=${at}&to=${Date.parse(to) + day}&limit=200`, { appPlatform: 'ios_phone', appname: 'com.huami.midong', v: '2.0' }).catch((e) => { if (e instanceof AuthError) throw e; return null; });
      await ctx.put((s?.items || []).filter((x) => Number(x.avgStress)).map((x) => ({ kind: 'sample', id: `stress/${x.timestamp}`, payload: { metric: 'stress', date: Number(x.timestamp), qty: Number(x.avgStress), units: '0-100', source: 'Zepp' } })));
    }
    const runs = await get(host, `/v1/sport/run/history.json?userid=${id}`).catch((e) => { if (e instanceof AuthError) throw e; return null; });
    await ctx.put((runs?.data?.summary || []).filter((r) => Number(r.trackid)).map((r) => ({ kind: 'workout', id: r.trackid, payload: { name: `Zepp workout ${r.type ?? ''}`.trim(), start: Number(r.trackid) * 1000, end: Number(r.end_time) * 1000 || undefined, duration: Number(r.run_time) / 60 || undefined, distance: { qty: r.dis, units: 'm' }, activeEnergyBurned: { qty: r.calorie, units: 'kcal' }, raw: r } })));
    await ctx.saveState({ host, next: iso(Date.now() - 3 * day) });
  },
};
