import { makeGoogle } from '../google.js';
import { addresses } from './mailbox.js';

/**
 * The calendar as a calendar: a month, a week or a day. New events go to the Google calendar the owner picks, and Google sends the invites.
 * As with the inbox, anything that changes a calendar is only for the owner signed in on a page or in the app.
 */
const G = 'https://www.googleapis.com/calendar/v3', DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, REPEATS = { daily: 'DAILY', weekly: 'WEEKLY', fortnightly: 'WEEKLY;INTERVAL=2', monthly: 'MONTHLY', yearly: 'YEARLY' };
const add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function make({ db, store, home, scheduler, need, bad, ask, enc, dec, exposed }) {
  const google = exposed.google ||= makeGoogle({ db, enc, dec }); let kept = null;

  async function between(from, to) {
    if (!DAY.test(from || '') || !DAY.test(to || '') || to < from || Date.parse(to) - Date.parse(from) > 100 * 864e5) throw bad('Ask for up to 100 days, as from and to.');
    const [{ tz, today }] = await db.q('SELECT life.tz_at(now()) AS tz, life.local_day(now())::text AS today'); return { from, to, today, tz, events: await home.span(from, to) };
  }
  /** Calendars that can be written to, on the accounts that allow it. */
  async function calendars() {
    if (kept && Date.now() - kept.at < 10 * 60_000) return kept.answer; const accounts = (await google.accounts()).filter((a) => a.calendar), out = [];
    for (const a of accounts.filter((x) => x.can.calendar)) { const g = await google.as(a.name, 'calendar'), j = await g(`${G}/users/me/calendarList?minAccessRole=writer&maxResults=250`); for (const c of j.items || []) out.push({ account: a.name, id: c.id, name: c.summaryOverride || c.summary || c.id, main: !!c.primary, colour: /^#[0-9a-f]{6}$/i.test(c.backgroundColor) ? c.backgroundColor : null }); }
    const answer = { accounts, calendars: out.sort((a, b) => a.account.localeCompare(b.account) || b.main - a.main || a.name.localeCompare(b.name)) }; if (out.length) kept = { at: Date.now(), answer }; return answer;
  }
  const keep = async (g, calendar, name, e) => { await store.putRecords([{ source: 'calendar', account: g.account, area: g.area, kind: 'event', id: `${calendar}/${e.id}`, payload: { calendar: name, ...e, conferenceData: undefined, reminders: undefined, etag: undefined } }]); scheduler?.markDirty?.(); };
  /** Where an event lives in Google: which account, which calendar, and its id there. */
  async function where(ref) { const [r] = await db.q("SELECT account, ext_id, payload->>'calendar' AS name, payload->'attendees' AS guests FROM core.raw WHERE id = $1 AND source = 'calendar' AND kind = 'event'", [need(ref, 'ref')]); const i = r?.ext_id.lastIndexOf('/'); if (!r || i < 1) throw bad('That event is not in a Google calendar.', 404); return { account: r.account, calendar: r.ext_id.slice(0, i), id: r.ext_id.slice(i + 1), name: r.name, guests: r.guests || [] }; }

  function shape(b, tz) {
    const title = String(b.title || '').replaceAll('\u0000', '').trim().slice(0, 300); if (!title) throw bad('Give it a name.'); const all = b.all_day === true;
    if (!(all ? DAY : TIME).test(b.start || '') || !(all ? DAY : TIME).test(b.end || '') || (all ? b.end < b.start : b.end <= b.start)) throw bad('It has to end after it starts.');
    const zone = b.zone && Intl.supportedValuesOf('timeZone').includes(b.zone) ? b.zone : tz, guests = addresses(b.guests); if (guests.bad) throw bad(`"${guests.bad}" is not an email address.`); if (guests.list.length > 100) throw bad('That is more than 100 guests.');
    return { event: { summary: title, location: String(b.place || '').trim().slice(0, 500), description: String(b.notes || '').trim().slice(0, 8000), start: all ? { date: b.start } : { dateTime: `${b.start}:00`, timeZone: zone }, end: all ? { date: add(b.end, 1) } : { dateTime: `${b.end}:00`, timeZone: zone } }, guests: guests.list };
  }
  async function save(b) {
    const [{ tz }] = await db.q('SELECT life.tz_at(now()) AS tz'), { event, guests } = shape(b, tz), tell = b.tell === false ? 'none' : 'all';
    if (b.ref) {
      const w = await where(b.ref), g = await google.as(w.account, 'calendar'), had = new Map(w.guests.map((x) => [String(x.email).toLowerCase(), x]));
      // Guests who have answered keep their answer.
      const e = await g(`${G}/calendars/${encodeURIComponent(w.calendar)}/events/${encodeURIComponent(w.id)}?sendUpdates=${tell}`, { method: 'PATCH', json: { ...event, ...(b.guests !== undefined && { attendees: [...w.guests.filter((x) => x.self || x.resource), ...guests.map((x) => had.get(x.address.toLowerCase()) || { email: x.address, ...(x.name && { displayName: x.name }) })] }) } });
      await keep(g, w.calendar, w.name, e); return { ok: true, invited: guests.length };
    }
    const g = await google.as(String(b.account || ''), 'calendar'), { calendars: all } = await calendars(), c = all.find((x) => x.account === g.account && x.id === b.calendar); if (!c) throw bad('Choose a calendar.');
    if (b.repeat && !REPEATS[b.repeat]) throw bad('It can repeat daily, weekly, fortnightly, monthly or yearly.');
    const e = await g(`${G}/calendars/${encodeURIComponent(c.id)}/events?sendUpdates=${tell}&conferenceDataVersion=1`, { method: 'POST', tries: 1, json: { ...event, ...(guests.length && { attendees: guests.map((x) => ({ email: x.address, ...(x.name && { displayName: x.name }) })) }), ...(b.repeat && { recurrence: [`RRULE:FREQ=${REPEATS[b.repeat]}`] }), ...(b.meet && { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } }) } });
    // A repeating one comes back as the pattern, and its days arrive with the next collection.
    if (!b.repeat) await keep(g, c.id, c.name, e); return { ok: true, invited: guests.length, url: e.htmlLink || null, meet: e.hangoutLink || null };
  }
  async function remove(b) { const w = await where(b.ref), g = await google.as(w.account, 'calendar'); await g(`${G}/calendars/${encodeURIComponent(w.calendar)}/events/${encodeURIComponent(w.id)}?sendUpdates=${b.tell === false ? 'none' : 'all'}`, { method: 'DELETE', as: 'text', allow: [410] }); await keep(g, w.calendar, w.name, { id: w.id, status: 'cancelled' }); return { ok: true }; }
  async function answer(b) {
    const say = { yes: 'accepted', no: 'declined', maybe: 'tentative' }[b.answer]; if (!say) throw bad('Answer yes, no or maybe.'); const w = await where(b.ref), me = w.guests.find((x) => x.self); if (!me) throw bad('You were not invited to that one.'); const g = await google.as(w.account, 'calendar');
    const e = await g(`${G}/calendars/${encodeURIComponent(w.calendar)}/events/${encodeURIComponent(w.id)}?sendUpdates=all`, { method: 'PATCH', json: { attendees: w.guests.map((x) => (x.self ? { ...x, responseStatus: say } : x)) } }); await keep(g, w.calendar, w.name, e); return { ok: true };
  }
  /** What the edit form needs about one event. */
  async function details(ref) { const w = await where(ref), [i] = await db.q("SELECT payload FROM core.raw WHERE id = $1", [Number(ref)]), p = i.payload, a = (await google.accounts()).find((x) => x.name === w.account); return { ref: Number(ref), account: w.account, calendar: w.name, title: p.summary || '', place: p.location || '', notes: p.description || '', all_day: !!p.start?.date, start: p.start?.dateTime || p.start?.date, end: p.end?.date ? add(p.end.date, -1) : p.end?.dateTime, meet: p.hangoutLink || null, repeats: !!p.recurringEventId, mine: !!p.organizer?.self || !p.organizer, guests: w.guests.filter((x) => !x.resource).map((x) => ({ email: x.email, name: x.displayName || null, me: !!x.self, answer: x.responseStatus || null })), can: !!a?.can.calendar }; }

  return { api: { 'GET /api/calendar': (_, url) => { const p = ask(url); return between(p('from'), p('to')); }, 'GET /api/calendar/calendars': calendars, 'GET /api/calendar/event': (_, url) => details(ask(url)('ref')) }, session: { 'POST /api/calendar/save': save, 'POST /api/calendar/remove': remove, 'POST /api/calendar/answer': answer } };
}
export default { name: 'agenda', pages: ['/calendar'], css: true, make };
