/**
 * Raw record in, clean rows out. Every function here is pure, so the clean tables can
 * always be rebuilt from core.raw. A row is [table, columns]. Return [] to store nothing.
 */
import { chatKey, emailKeys, whoKey } from './keys.js';
import { cleanText, htmlToText, iso, num, toDate } from './util.js';

const item = (kind, o) => ['items', { kind, ...o }];
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
const people = (...xs) => [...new Set(xs.flat(3).filter(Boolean).map(String))].join(', ') || null;

/**
 * Who a record is with, by address or number.
 * More than ten people is an announcement, so only the sender counts.
 */
const link = (kind, at, key, o = {}) => ['links', { kind, at, key, name: o.name ?? null, mine: !!o.mine, few: !!o.few, sender: !!o.sender }];
function emailLinks(p, at) {
  const from = emailKeys(p.from), to = emailKeys(p.to), all = [...to, ...emailKeys(p.cc)];
  const seen = new Set(from.map((x) => x.key));
  const rest = all.length > 10 ? [] : all.filter((x) => !seen.has(x.key) && seen.add(x.key));
  return [...from.map((x) => link('email', at, x.key, { name: x.name, mine: p.sent, sender: true })), ...rest.map((x) => link('email', at, x.key, { name: x.name, mine: p.sent, few: all.length <= 5 }))];
}
const guestLinks = (kind, at, guests) => (guests.length > 10 ? [] : guests.flatMap((g) => emailKeys(g.email).map((x) => link(kind, at, x.key, { name: g.displayName || g.name }))));

/* ---------- text ---------- */

function email(p) {
  const at = iso(p.date);
  const rows = [item('email', {
    at, title: p.subject || '(no subject)', body: p.text, people: people(p.from, p.to, p.cc), url: p.url,
    meta: { from: p.from, to: p.to, sent: !!p.sent, thread: p.thread, labels: p.labels, attachments: p.attachments },
  })];
  const receipt = at && uberReceipt(p);
  rows.push(...emailLinks(p, at));
  if (receipt) rows.push(['receipts', { vendor: 'Uber', at, title: p.subject, ...receipt }]);
  return rows;
}

/** Uber sends no API for riders, but every trip and order is emailed. */
export function uberReceipt(p) {
  if (!/@([\w-]+\.)*uber\.com/i.test(p.from || '') || !/\b(trip|order|receipt)\b/i.test(p.subject || '')) return null;
  const m = String(p.text || '').match(/\bTotal\b[\s:]*((?:[A-Z]{2,3})?\s?[$£€]|[A-Z]{3})\s?([\d,]+\.\d{2})/i);
  if (!m) return null;
  const sign = m[1].replace(/\s/g, '').toUpperCase();
  const currency = { 'NZ$': 'NZD', 'US$': 'USD', 'A$': 'AUD', 'AU$': 'AUD', 'CA$': 'CAD', '£': 'GBP', '€': 'EUR' }[sign] || (/^[A-Z]{3}$/.test(sign) ? sign : null);
  return { total: num(m[2]), currency, meta: { type: /eats|order/i.test(p.subject) ? 'food' : 'trip' } };
}

function googleEvent(p) {
  if (p.status === 'cancelled') return [];
  const me = (p.attendees || []).find((a) => a.self);
  if (me?.responseStatus === 'declined') return [];
  const allDay = !!p.start?.date;
  return [item('event', {
    at: iso(p.start?.dateTime || p.start?.date), end_at: iso(p.end?.dateTime || p.end?.date), title: p.summary || '(busy)',
    body: [p.location, htmlToText(p.description)].filter(Boolean).join('\n') || null,
    people: people(p.organizer?.displayName || p.organizer?.email, (p.attendees || []).map((a) => a.displayName || a.email)),
    url: p.htmlLink, meta: { calendar: p.calendar, all_day: allDay, rsvp: me?.responseStatus, people: (p.attendees || []).length },
  }), ...guestLinks('event', iso(p.start?.dateTime || p.start?.date), (p.attendees || []).filter((a) => !a.self && !a.resource))];
}

const icsEvent = (p) => (p.status === 'CANCELLED' ? [] : [item('event', {
  at: iso(p.start), end_at: iso(p.end), title: p.title || '(busy)', body: [p.location, p.description].filter(Boolean).join('\n') || null,
  meta: { calendar: p.calendar, all_day: !!p.allDay },
})]);

const message = (p, raw) => (p.text || p.attachment ? [item('message', {
  at: iso(p.at), title: p.chat || p.from, body: p.text || `[${p.attachment}]`, people: people(p.from, p.chat), url: p.url,
  meta: { chat: p.chat, chat_id: p.chat_id ?? p.chat, from: p.mine ? 'me' : p.from, mine: !!p.mine, attachment: p.attachment },
}), ...[chatKey(raw.source, p.chat_id ?? p.chat, p.chat)].filter(Boolean).map((key) => link('message', iso(p.at), key, { name: p.chat, mine: p.mine }))] : []);

const note = (kind) => (p) => [item(kind, {
  at: iso(p.at || p.modified || p.created), end_at: iso(p.end), title: p.title, body: p.text, people: people(p.people), url: p.url,
  meta: { folder: p.folder, path: p.path, created: p.created, modified: p.modified },
})];

function granola(p) {
  const said = (p.transcript || []).map((t) => `${t.speaker?.name || (t.speaker?.attribution === 'me' ? 'Me' : 'Them')}: ${t.text}`).join('\n');
  return [item('meeting', {
    at: iso(p.calendar_event?.scheduled_start_time || p.transcript?.[0]?.start_time || p.created_at),
    end_at: iso(p.calendar_event?.scheduled_end_time || p.transcript?.at?.(-1)?.end_time), title: p.title,
    body: [p.private_notes_markdown, p.summary_markdown || p.summary_text, said && `Transcript\n${said}`].filter(Boolean).join('\n\n'),
    people: people((p.attendees || []).map((a) => a.name || a.email)), url: p.web_url,
    meta: { folders: (p.folder_membership || []).map((f) => f.name) },
  }), ...guestLinks('meeting', iso(p.calendar_event?.scheduled_start_time || p.transcript?.[0]?.start_time || p.created_at), p.attendees || [])];
}

const file = (p) => (p.trashed ? [] : [item('file', {
  at: iso(p.modifiedTime || p.modified), title: p.name, body: p.text || p.path || null, url: p.webViewLink,
  people: people((p.owners || []).map((o) => o.displayName)),
  meta: { path: p.path, type: p.mimeType, size: num(p.size), created: p.createdTime || p.created },
})]);

const code = (kind) => (p) => [item(kind, {
  at: iso(p.at), title: p.title, body: p.body, url: p.url, people: people(p.author), meta: { repo: p.repo, state: p.state },
})];

const visit = (p) => [item('page', {
  at: iso(p.at), title: p.title || host(p.url), body: p.url, url: p.url,
  meta: { site: host(p.url), search: p.search, browser: p.browser, seconds: num(p.seconds) },
})];

const call = (p) => [item('call', {
  at: iso(p.at), end_at: p.seconds ? iso(toDate(p.at).getTime() + p.seconds * 1000) : null,
  title: `${p.outgoing ? 'Call to' : p.answered === false ? 'Missed call from' : 'Call from'} ${p.who || 'unknown'}`,
  people: people(p.who), meta: { seconds: num(p.seconds), outgoing: !!p.outgoing, answered: p.answered, service: p.service },
}), ...[whoKey(p.who)].filter(Boolean).map((key) => link('call', iso(p.at), key, { name: p.who, mine: p.outgoing }))];

const contact = (kind) => (p) => [item(kind, {
  at: iso(p.at), title: p.name, body: [p.role, p.company, p.note, ...(p.emails || []), ...(p.phones || [])].filter(Boolean).join('\n') || null,
  people: people(p.name, p.company), url: p.url, meta: { company: p.company, role: p.role, emails: p.emails, phones: p.phones, birthday: p.birthday },
})];

/** One deleted before it was ticked is gone. One that was ticked first still happened, so it stays. */
const reminder = (p) => (p.deleted && !p.done ? [] : [item('reminder', {
  at: iso(p.done_at || p.due || p.created), title: p.title, body: p.note, meta: { list: p.list, due: p.due, done: !!p.done, done_at: p.done_at, repeats: p.repeats },
})]);

const photo = (p) => [item('photo', {
  at: iso(p.at), title: p.video ? 'Video' : 'Photo', body: p.place || null,
  meta: { lat: num(p.lat), lon: num(p.lon), name: p.name, favourite: !!p.favourite, video: !!p.video },
})];

const session = (p) => [item('ai-chat', { at: iso(p.at), end_at: iso(p.end), title: p.title, body: p.text, url: p.url, meta: { app: p.app, project: p.project, messages: p.messages } })];
const watched = (p) => [item('watched', { at: iso(p.at), title: p.title, body: p.detail, url: p.url, meta: { minutes: num(p.minutes), type: p.type } })];
const place = (p) => [item('place', { at: iso(p.at), title: `${p.who}: ${p.state}`, meta: { who: p.who, state: p.state } })];

const search = (p) => [item('search', { at: iso(p.at), title: p.query, meta: { engine: p.engine, lat: num(p.lat), lon: num(p.lon), place: p.at_place } })];
const activity = (p) => [item('activity', { at: iso(p.at), title: p.title, body: p.detail, url: p.url, meta: { app: p.app, lat: num(p.lat), lon: num(p.lon), place: p.at_place } })];

/* ---------- numbers ---------- */

const SLEEP = { asleepcore: 'sleep_core', asleepdeep: 'sleep_deep', asleeprem: 'sleep_rem', asleepunspecified: 'sleep_asleep', asleep: 'sleep_asleep', awake: 'sleep_awake', inbed: 'sleep_inbed' };
const APPLE = {
  stepcount: 'step_count', heartrate: 'heart_rate', restingheartrate: 'resting_heart_rate', heartratevariabilitysdnn: 'heart_rate_variability',
  activeenergyburned: 'active_energy', basalenergyburned: 'basal_energy', distancewalkingrunning: 'walking_running_distance', bodymass: 'weight_body_mass',
  oxygensaturation: 'blood_oxygen_saturation', respiratoryrate: 'respiratory_rate', vo2max: 'vo2_max', flightsclimbed: 'flights_climbed', appleexercisetime: 'apple_exercise_time',
};
const toKj = (v, unit) => (v !== null && /cal/i.test(unit || '') ? v * 4.184 : v);
const toKm = (v, unit) => (v === null ? null : /mi/i.test(unit || '') ? v * 1.609344 : /^m$/i.test(unit || '') ? v / 1000 : v);

/** Health Auto Export (iPhone app) and Apple's own export.xml both land here. */
function healthSample(p) {
  if (p.type) { // one <Record> from export.xml
    const type = p.type.replace(/^HK(Quantity|Category)TypeIdentifier/, '').toLowerCase();
    const at = iso(p.startDate), end = iso(p.endDate);
    if (!at) return [];
    if (type === 'sleepanalysis') {
      const metric = SLEEP[String(p.value).replace('HKCategoryValueSleepAnalysis', '').toLowerCase()];
      return metric && end ? [['health_samples', { metric, at, end_at: end, value: (new Date(end) - new Date(at)) / 3.6e6, unit: 'hr', device: p.sourceName || '' }]] : [];
    }
    let value = num(p.value), unit = p.unit;
    if (value === null) return [];
    const metric = APPLE[type] || type;
    if (metric.endsWith('_energy')) { value = toKj(value, unit); unit = 'kJ'; }
    return [['health_samples', { metric, at, end_at: end, value, unit, device: p.sourceName || '' }]];
  }
  // The app has its own names and scales for a few of these. Apple's export is the one to match.
  const said = String(p.metric || '').toLowerCase(), metric = said === 'basal_energy_burned' ? 'basal_energy' : said;
  const device = String(p.source || '');
  if (metric === 'sleep_analysis') {
    const at = iso(p.sleepStart || p.inBedStart || p.startDate || p.date), end = iso(p.sleepEnd || p.inBedEnd || p.endDate || p.date);
    if (!at) return [];
    const row = (m, v) => ['health_samples', { metric: m, at, end_at: end, value: v, unit: 'hr', device }];
    const parts = ['core', 'deep', 'rem'].map((k) => [k, num(p[k])]).filter(([, v]) => v > 0);
    const total = num(p.totalSleep) || parts.reduce((a, [, v]) => a + v, 0) || num(p.asleep) || (p.value === undefined ? null : num(p.qty));
    return [...(total ? [row('sleep_total', total)] : []), ...parts.map(([k, v]) => row(`sleep_stage_${k}`, v)), ...(num(p.awake) ? [row('sleep_stage_awake', num(p.awake))] : [])];
  }
  const at = iso(p.date || p.startDate);
  let value = num(p.qty) ?? num(p.Avg) ?? num(p.avg) ?? num(p.value);
  let unit = p.units;
  if (!metric || !at || value === null) return [];
  if (metric.endsWith('_energy')) { value = toKj(value, unit); unit = 'kJ'; }
  if (metric === 'blood_oxygen_saturation' && value > 1) value /= 100;
  return [['health_samples', { metric, at, end_at: iso(p.endDate), value, unit, device }]];
}

/** One day from an Amazfit watch. Stage times are minutes after that day's midnight, and can run past 1440. */
function watchDay(p) {
  const midnight = toDate(p.day)?.getTime();
  if (!midnight) return [];
  const { stp = {}, slp = {} } = p.summary || {}, out = [];
  const add = (metric, at, end_at, value, unit) => out.push(['health_samples', { metric, at: new Date(at).toISOString(), end_at: end_at ? new Date(end_at).toISOString() : null, value, unit, device: 'Zepp' }]);
  if (num(stp.ttl) > 0) add('step_count', midnight, midnight + 86_340_000, num(stp.ttl), 'count');
  if (num(stp.dis) > 0) add('walking_running_distance', midnight, midnight + 86_340_000, num(stp.dis) / 1000, 'km');
  const st = num(slp.st) * 1000, ed = num(slp.ed) * 1000;
  if (st && ed > st) {
    const mins = { 4: 0, 5: 0, 7: 0, 8: 0 };
    for (const s of slp.stage || []) if (s.mode in mins && s.stop >= s.start) mins[s.mode] += s.stop - s.start + 1;
    const total = mins[4] + mins[5] + mins[8] || (num(slp.dp) || 0) + (num(slp.lt) || 0);
    if (total) {
      add('sleep_total', st, ed, total / 60, 'hr');
      for (const [mode, name] of [[4, 'core'], [5, 'deep'], [8, 'rem'], [7, 'awake']]) if (mins[mode]) add(`sleep_stage_${name}`, st, ed, mins[mode] / 60, 'hr');
      if (num(slp.ss) > 0) add('sleep_score', st, ed, num(slp.ss), '0-100');
    }
    if (num(slp.rhr) > 0) add('resting_heart_rate', ed, null, num(slp.rhr), 'bpm');
  }
  // A reading a minute, kept as ten-minute averages. 0, 254 and 255 mean no reading.
  const hr = p.hr ? Buffer.from(p.hr, 'base64') : [];
  for (let i = 0; i < hr.length; i += 10) {
    const v = [...hr.subarray(i, i + 10)].filter((x) => x > 0 && x < 254);
    if (v.length) add('heart_rate', midnight + i * 60_000, midnight + (i + 10) * 60_000, v.reduce((a, b) => a + b, 0) / v.length, 'bpm');
  }
  return out;
}

function workout(p) {
  const at = iso(p.start || p.startDate), end = iso(p.end || p.endDate);
  if (!at) return [];
  const e = p.activeEnergyBurned || p.activeEnergy || {}, d = p.distance || {};
  return [['workouts', {
    name: String(p.name || p.workoutActivityType || 'Workout').replace('HKWorkoutActivityType', ''), at, end_at: end,
    minutes: end ? (new Date(end) - new Date(at)) / 60000 : num(p.duration),
    energy_kj: toKj(num(e.qty ?? p.totalEnergyBurned), e.units ?? p.totalEnergyBurnedUnit),
    distance_km: toKm(num(d.qty ?? p.totalDistance), d.units ?? p.totalDistanceUnit),
  }]];
}

const akahuAccount = (p) => [['money_accounts', {
  account_id: p._id, name: p.name, institution: p.connection?.name, type: p.type, balance: num(p.balance?.current),
  currency: p.balance?.currency || 'NZD', updated_at: iso(p.refreshed?.balance),
}]];
const akahuTx = (p) => (num(p.amount) === null || !iso(p.date) ? [] : [['money_tx', {
  account_id: p._account, at: iso(p.date), amount: num(p.amount), currency: p.currency || 'NZD', description: p.description, merchant: p.merchant?.name,
  category: p.not_spending ? 'Not personal' : p.category?.groups?.personal_finance?.name || p.category?.name,
  is_transfer: /TRANSFER/i.test(p.type || '') || !!p.not_spending || !!p.own_transfer, // left out of spending and income totals
}]]);
const wiseAccount = (p) => [['money_accounts', {
  account_id: String(p.id), name: p.name || `${p.currency} balance`, institution: 'Wise', type: p.type, balance: num(p.amount?.value), currency: p.currency, updated_at: iso(p.modificationTime),
}]];
function wiseTx(p) {
  if (!iso(p.createdOn) || /CANCELLED|FAILED/i.test(p.status || '')) return [];
  const m = htmlToText(p.primaryAmount).match(/([+-])?\s*([\d,.]+)\s*([A-Z]{3})/);
  if (!m) return [];
  return [['money_tx', {
    account_id: String(p.profile || ''), at: iso(p.createdOn), amount: (m[1] === '+' ? 1 : -1) * num(m[2]), currency: m[3],
    description: htmlToText(p.title), merchant: htmlToText(p.title), category: p.type, is_transfer: /CONVERSION|INTERBALANCE|TOPUP/i.test(p.type || ''),
  }]];
}
const bankTx = (p) => (num(p.amount) === null || !iso(p.at) ? [] : [['money_tx', {
  account_id: p.account || 'file', at: iso(p.at), amount: num(p.amount), currency: p.currency || 'NZD', description: p.description, merchant: p.merchant, category: p.category, is_transfer: !!p.transfer,
}]]);

function usage(p) {
  const at = toDate(p.at), end = toDate(p.end);
  if (!at || !end || end <= at || !p.app) return [];
  return [['app_usage', { app: p.name || p.app, at: at.toISOString(), end_at: end.toISOString(), seconds: num(p.seconds) ?? (end - at) / 1000, device: p.device || '', method: p.method || 'system' }]];
}
const play = (p) => (iso(p.at) && p.track ? [['plays', { at: iso(p.at), track: p.track, artist: p.artist, album: p.album, seconds: num(p.seconds), url: p.url }]] : []);
const coding = (p) => (p.projects || []).filter((x) => num(x.seconds) > 0).map((x) => ['coding', { day: p.day, project: x.name || 'unknown', seconds: num(x.seconds) }]);
const school = (p) => [['school', { type: p.type || 'record', day: p.day || null, subject: p.subject, title: p.title, result: p.result, credits: num(p.credits), meta: p.meta || {} }],
  item('school', { at: iso(p.day), title: [p.subject, p.title].filter(Boolean).join(': ') || p.type, body: [p.result, p.credits && `${p.credits} credits`, ...Object.values(p.meta || {})].filter(Boolean).join('\n') || null, meta: { type: p.type } })];

/** Keyed by kind; a "source/kind" entry wins where two sources use the same word differently. */
export const NORMALISERS = {
  email, message, visit, call, photo, reminder, session, watched, search, activity, place, file, usage, play, workout, school,
  contact: contact('contact'), connection: contact('connection'),
  note: note('note'), meeting: note('meeting'), post: note('post'),
  commit: code('commit'), issue: code('issue'), pr: code('pr'), comment: code('comment'), star: code('star'),
  sample: healthSample, 'watch-day': watchDay, tx: bankTx, 'coding-day': coding,
  'calendar/event': googleEvent, 'ics/event': icsEvent, 'granola/meeting': (p) => (p.text === undefined ? granola(p) : note('meeting')(p)), // from the API, or synced as markdown
  'akahu/account': akahuAccount, 'akahu/tx': akahuTx, 'wise/account': wiseAccount, 'wise/tx': wiseTx,
};

const HAS_SOURCE = new Set(['health_samples', 'workouts', 'money_accounts', 'money_tx', 'plays', 'coding', 'links']);

export function normalise(raw) {
  const fn = NORMALISERS[`${raw.source}/${raw.kind}`] || NORMALISERS[raw.kind];
  if (!fn) return [];
  return fn(raw.payload, raw).map(([table, row]) => {
    const out = { raw_id: raw.id, ...row };
    if (table === 'items') Object.assign(out, { source: raw.source, account: raw.account, area: raw.area, title: cleanText(row.title, 2000), body: cleanText(row.body, 1_000_000), people: cleanText(row.people, 5000), meta: row.meta || {} });
    else if (HAS_SOURCE.has(table)) out.source = raw.source;
    return [table, out];
  });
}
