#!/usr/bin/env node
/**
 * Sauron agent for macOS. Reads local databases, never changes them, and sends new records to the store.
 * Unsent records wait in a local queue, so nothing is lost while the store is unreachable.
 *
 *   agent.mjs run                       keep collecting (what launchd runs)
 *   agent.mjs once [collector ...]      one pass now
 *   agent.mjs status                    what works and what needs permission
 *   agent.mjs import <type> <path> ...  one-off imports, listed by "agent.mjs import"
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import * as P from './parse.mjs';

const exec = promisify(execFile);
const HOME = os.homedir();
const DIR = process.env.LIFE_AGENT_DIR || path.join(HOME, 'Library/Application Support/LifeStore');
const lib = (...p) => path.join(HOME, 'Library', ...p);
const expand = (p) => p.replace(/^~(?=\/|$)/, HOME);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const config = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8'));
const device = config.device || 'mac';
const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---------- local queue ---------- */

const state = new DatabaseSync(path.join(DIR, 'state.db'));
state.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000;
  CREATE TABLE IF NOT EXISTS queue (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, record TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY, hash TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS cursors (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;`);
const S = {
  seen: state.prepare('SELECT hash FROM seen WHERE key = ?'), see: state.prepare('INSERT OR REPLACE INTO seen VALUES (?, ?)'), unsee: state.prepare('DELETE FROM seen WHERE key = ?'),
  add: state.prepare('INSERT INTO queue (at, record) VALUES (?, ?)'), take: state.prepare('SELECT id, record FROM queue ORDER BY id LIMIT 500'), drop: state.prepare('DELETE FROM queue WHERE id <= ?'),
  count: state.prepare('SELECT count(*) AS n FROM queue'), old: state.prepare('DELETE FROM queue WHERE at < ?'),
  get: state.prepare('SELECT value FROM cursors WHERE key = ?'), set: state.prepare('INSERT OR REPLACE INTO cursors VALUES (?, ?)'),
};
const cursor = (k, d) => { const r = S.get.get(k); return r ? JSON.parse(r.value) : d; };
const setCursor = (k, v) => S.set.run(k, JSON.stringify(v));

/** Which part of life a browser profile or project belongs to. Config: "areas": {"part of a name": "work"}. */
const areaOf = (...names) => Object.entries(config.areas || {}).find(([k]) => names.some((n) => String(n || '').toLowerCase().includes(k.toLowerCase())))?.[1];

/** Queue records that are new or changed since last time. */
function emit(source, records, { account = device, area = 'personal' } = {}) {
  let n = 0;
  state.exec('BEGIN');
  try {
    for (const r of records) {
      const key = `${source}/${r.kind}/${r.id}`, h = P.hash(JSON.stringify(r.payload) + (r.area || area));
      if (S.seen.get(key)?.hash === h) continue;
      S.see.run(key, h);
      S.add.run(Date.now(), JSON.stringify({ source, account, ...r, area: r.area || area }));
      n++;
    }
    state.exec('COMMIT');
  } catch (e) { state.exec('ROLLBACK'); throw e; }
  return n;
}

async function post(route, body, again = true) {
  const res = await fetch(config.url.replace(/\/$/, '') + route, {
    method: 'POST', headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json', 'content-encoding': 'gzip' },
    body: zlib.gzipSync(JSON.stringify(body)), signal: AbortSignal.timeout(120_000),
  }).catch((e) => {
    // A long local read can leave a dead connection behind. Sending twice is harmless.
    if (again && e.name !== 'TimeoutError') return null;
    throw new Error(`could not reach the store (${e.cause?.code || e.message})`);
  });
  if (!res) return post(route, body, false);
  if (!res.ok) throw new Error(`The store said ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function flush() {
  let sent = 0;
  for (;;) {
    const rows = S.take.all();
    if (!rows.length) return sent;
    // Keep each request small enough for the box: about 4 MB of text.
    let size = 0;
    const part = rows.filter((r, i) => { size += r.record.length; return i === 0 || size < 4e6; });
    await post('/ingest/v1/records', { records: part.map((r) => JSON.parse(r.record)) });
    S.drop.run(part.at(-1).id);
    sent += part.length;
  }
}

/* ---------- reading other apps' databases ---------- */

/** Open a private clone, so a live database is never locked or changed. */
function openCopy(file) {
  const dir = path.join(DIR, 'copies');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const to = path.join(dir, P.hash(file) + '.db');
  fs.writeFileSync(to + '-shm', '');
  fs.copyFileSync(file, to, fs.constants.COPYFILE_FICLONE);
  if (fs.existsSync(file + '-wal')) fs.copyFileSync(file + '-wal', to + '-wal', fs.constants.COPYFILE_FICLONE); else fs.writeFileSync(to + '-wal', '');
  const db = new DatabaseSync(to);
  return { all: (sql, ...v) => { const s = db.prepare(sql); s.setReadBigInts(false); return s.all(...v); }, columns: (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name), close: () => db.close() };
}
function withDb(file, fn) {
  const db = openCopy(file);
  try { return fn(db); } finally { db.close(); }
}
const noAccess = (e) => /EPERM|EACCES|not permitted|authorization denied|unable to open/i.test(e.message);

/* ---------- collectors ---------- */

const CHROMIUM = { Ardia: lib('Application Support/com.ardia.browser/Chromium'), Arc: lib('Application Support/Arc/User Data'), Chrome: lib('Application Support/Google/Chrome'), Dia: lib('Application Support/Dia/User Data'), Brave: lib('Application Support/BraveSoftware/Brave-Browser'), Edge: lib('Application Support/Microsoft Edge'), Vivaldi: lib('Application Support/Vivaldi') };

function browsing() {
  let n = 0;
  const skip = (config.skip_profiles || []).map((x) => x.toLowerCase());
  // Browsers import each other's history rounded to the second, so the second and the address identify a visit.
  const visit = (r, browser, profile) => {
    const c = P.cleanVisit(r.url, config.blocked_sites);
    return c && { kind: 'visit', id: `${r.at.slice(0, 19)}/${P.hash(r.url)}`, payload: { ...c, title: r.title, at: r.at, seconds: r.seconds > 0 && r.seconds < 86400 ? Math.round(r.seconds) : undefined, browser, profile } };
  };
  const chromium = (browser, root) => {
    let names = {};
    try { names = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8')).profile.info_cache; } catch { /* no names */ }
    for (const dir of fs.readdirSync(root)) {
      const file = path.join(root, dir, 'History'), name = (names[dir]?.name || dir).trim();
      if (!fs.existsSync(file) || skip.some((s) => [name, `${browser}/${name}`, `${browser}/${dir}`].some((x) => x.toLowerCase() === s))) continue;
      const key = `browsing/${browser}/${dir}`, from = cursor(key, 0);
      withDb(file, (db) => {
        // Chrome counts microseconds since 1601. Go back a day each time, since synced visits can arrive late.
        const rows = db.all(`SELECT CAST(v.visit_time / 1000 - 11644473600000 AS INTEGER) AS ms, v.visit_duration / 1000000.0 AS seconds, u.url, u.title FROM visits v JOIN urls u ON u.id = v.url
          WHERE v.visit_time / 1000 - 11644473600000 > ? ORDER BY v.visit_time`, from - 86_400_000);
        n += emit('browsing', rows.map((r) => visit({ ...r, at: new Date(r.ms).toISOString() }, browser, name)).filter(Boolean), { area: areaOf(`${browser}/${name}`) });
        if (rows.length) setCursor(key, rows.at(-1).ms);
      });
    }
  };
  for (const [browser, root] of Object.entries(CHROMIUM)) {
    if (!fs.existsSync(root)) continue;
    // Without Full Disk Access some browsers are closed to us. Read the rest anyway.
    try { chromium(browser, root); } catch (e) { if (!noAccess(e)) throw e; }
  }
  const safari = lib('Safari/History.db');
  if (fs.existsSync(safari)) {
    try {
      withDb(safari, (db) => {
        const from = cursor('browsing/safari', 0);
        const rows = db.all('SELECT v.visit_time AS t, v.title, i.url FROM history_visits v JOIN history_items i ON i.id = v.history_item WHERE v.visit_time > ? ORDER BY v.visit_time', from - 86400);
        n += emit('browsing', rows.map((r) => visit({ ...r, at: P.appleTime(r.t) }, 'Safari', 'default')).filter(Boolean));
        if (rows.length) setCursor('browsing/safari', rows.at(-1).t);
      });
    } catch (e) { if (!noAccess(e)) throw e; }
  }
  return n;
}

const prettyApp = (id) => cursor('app-names', {})[id] || id.split('.').pop().replace(/^./, (c) => c.toUpperCase());

/** App use on the owner's own iPhone and iPad, which Apple passes to this Mac when they share an account. It keeps about four weeks. */
function otherScreens() {
  const root = path.join(HOME, 'Library/Biome/streams/restricted/App.InFocus/remote'); if (!fs.existsSync(root)) return 0;
  const kinds = { 1: 'iPad', 2: 'iPhone' }, list = (p) => { try { return fs.readdirSync(p); } catch (e) { if (noAccess(e)) throw e; return []; } }, fresh = [];
  for (const id of list(root)) { const files = list(path.join(root, id)).filter((f) => /^\d+$/.test(f)).map((f) => path.join(root, id, f)); if (files.length) { const mark = Math.max(...files.map((f) => fs.statSync(f).mtimeMs)); if (mark > cursor(`front/${id}`, 0)) fresh.push({ id, files, mark }); } }
  if (!fresh.length) return 0; // the list of devices is a big file, so it is only opened when there is something new
  const which = withDb(path.join(HOME, 'Library/Biome/sync/sync.db'), (db) => Object.fromEntries(db.all('SELECT device_identifier AS id, platform AS p, me FROM DevicePeer').filter((r) => !r.me && kinds[r.p]).map((r) => [r.id, kinds[r.p]]))); let n = 0;
  for (const { id, files, mark } of fresh) {
    if (which[id]) n += emit('screen-time', P.inFront(files.flatMap((f) => P.segb(fs.readFileSync(f)))).map((u) => ({ kind: 'usage', id: `${id}/${u.app}/${u.a}`, payload: { app: u.app, name: P.phoneApp(u.app), at: P.appleTime(u.a), end: P.appleTime(u.b), device: which[id], method: 'phone' } })));
    setCursor(`front/${id}`, mark);
  }
  return n;
}

/** What macOS itself records about app use. It keeps a few weeks. */
function screenTime() {
  return otherScreens() + withDb(lib('Application Support/Knowledge/knowledgeC.db'), (db) => {
    const from = cursor('screen-time', 0);
    const rows = db.all(`SELECT o.ZVALUESTRING AS app, o.ZSTARTDATE AS a, o.ZENDDATE AS b, s.ZDEVICEID AS dev FROM ZOBJECT o LEFT JOIN ZSOURCE s ON s.Z_PK = o.ZSOURCE
      WHERE o.ZSTREAMNAME = '/app/usage' AND o.ZVALUESTRING IS NOT NULL AND o.ZENDDATE > o.ZSTARTDATE AND o.ZSTARTDATE > ? ORDER BY o.ZSTARTDATE`, from - 2 * 86400);
    if (rows.length) setCursor('screen-time', rows.at(-1).a);
    return emit('screen-time', rows.map((r) => ({ kind: 'usage', id: `${r.dev || device}/${r.app}/${r.a}`, payload: { app: r.app, name: prettyApp(r.app), at: P.appleTime(r.a), end: P.appleTime(r.b), device: r.dev ? `other-${String(r.dev).slice(0, 6)}` : device, method: 'system' } })));
  });
}

/** Contacts, also used to put names to phone numbers. */
let nameBook = {};
function contacts() {
  const root = lib('Application Support/AddressBook');
  const files = [path.join(root, 'AddressBook-v22.abcddb'), ...(fs.existsSync(path.join(root, 'Sources')) ? fs.readdirSync(path.join(root, 'Sources')).map((d) => path.join(root, 'Sources', d, 'AddressBook-v22.abcddb')) : [])].filter((f) => fs.existsSync(f));
  if (!files.length) throw new Error('EPERM: contacts are not readable');
  let n = 0;
  const book = {};
  for (const f of files) {
    withDb(f, (db) => {
      const group = (rows) => rows.reduce((m, r) => { (m[r.o] ||= []).push(r.v); return m; }, {});
      const phones = group(db.all('SELECT ZOWNER AS o, ZFULLNUMBER AS v FROM ZABCDPHONENUMBER WHERE ZFULLNUMBER IS NOT NULL')), emails = group(db.all('SELECT ZOWNER AS o, ZADDRESS AS v FROM ZABCDEMAILADDRESS WHERE ZADDRESS IS NOT NULL'));
      const out = [];
      for (const r of db.all('SELECT Z_PK AS pk, ZUNIQUEID AS id, ZFIRSTNAME AS f, ZLASTNAME AS l, ZORGANIZATION AS org, ZJOBTITLE AS job, ZBIRTHDAY AS b, ZCREATIONDATE AS c FROM ZABCDRECORD WHERE ZUNIQUEID IS NOT NULL')) {
        const name = [r.f, r.l].filter(Boolean).join(' ') || r.org;
        if (!name) continue;
        for (const h of [...(phones[r.pk] || []), ...(emails[r.pk] || [])]) book[P.handleKey(h)] = name;
        out.push({ kind: 'contact', id: r.id, payload: { name, company: r.org, role: r.job, phones: phones[r.pk], emails: emails[r.pk], birthday: r.b ? P.appleTime(r.b)?.slice(0, 10) : undefined, at: r.c ? P.appleTime(r.c) : undefined } });
      }
      n += emit('contacts', out);
    });
  }
  nameBook = book;
  return n;
}
const nameOf = (h) => (h ? nameBook[P.handleKey(h)] || h : null);

function imessage() {
  return withDb(lib('Messages/chat.db'), (db) => {
    const people = {};
    for (const r of db.all('SELECT j.chat_id AS c, h.id AS h FROM chat_handle_join j JOIN handle h ON h.ROWID = j.handle_id')) (people[r.c] ||= []).push(nameOf(r.h));
    let n = 0;
    for (let from = cursor('imessage', 0); ;) {
      const rows = db.all(`SELECT m.ROWID AS id, m.guid, m.text, m.attributedBody AS rich, CAST(m.date / 1000000 AS INTEGER) AS ms, m.is_from_me AS mine, m.cache_has_attachments AS files, m.service, h.id AS handle, c.ROWID AS chat, c.display_name AS name, c.chat_identifier AS ident
        FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id LEFT JOIN chat_message_join j ON j.message_id = m.ROWID LEFT JOIN chat c ON c.ROWID = j.chat_id
        WHERE m.ROWID > ? AND coalesce(m.associated_message_type, 0) = 0 GROUP BY m.ROWID ORDER BY m.ROWID LIMIT 5000`, from);
      if (!rows.length) return n;
      n += emit('imessage', rows.map((r) => ({ kind: 'message', id: r.guid, payload: { chat: r.name || (people[r.chat] || []).slice(0, 5).join(', ') || nameOf(r.ident) || nameOf(r.handle), chat_id: r.ident || r.handle, from: r.mine ? null : nameOf(r.handle), mine: !!r.mine, text: r.text?.replaceAll('\ufffc', '').trim() || P.attributedText(r.rich), attachment: r.files ? 'attachment' : undefined, at: new Date(r.ms + P.APPLE_EPOCH * 1000).toISOString() } })));
      from = rows.at(-1).id;
      setCursor('imessage', from);
    }
  });
}

function calls() {
  return withDb(lib('Application Support/CallHistoryDB/CallHistory.storedata'), (db) => emit('calls', db.all('SELECT ZUNIQUE_ID AS id, ZADDRESS AS who, ZNAME AS name, ZDATE AS d, ZDURATION AS s, ZORIGINATED AS o, ZANSWERED AS a, ZSERVICE_PROVIDER AS p FROM ZCALLRECORD').map((r) => {
    const who = r.who instanceof Uint8Array ? Buffer.from(r.who).toString('utf8') : r.who;
    return { kind: 'call', id: r.id, payload: { who: r.name || nameOf(who), at: P.appleTime(r.d), seconds: Math.round(r.s || 0), outgoing: !!r.o, answered: r.o ? undefined : !!r.a, service: r.p } };
  })));
}

function whatsapp() {
  return withDb(lib('Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite'), (db) => {
    let n = 0;
    for (let from = cursor('whatsapp', 0); ;) {
      const rows = db.all(`SELECT m.Z_PK AS pk, m.ZSTANZAID AS id, m.ZTEXT AS text, m.ZMESSAGEDATE AS d, m.ZISFROMME AS mine, m.ZMESSAGETYPE AS type, s.ZPARTNERNAME AS chat, s.ZCONTACTJID AS jid, coalesce(g.ZCONTACTNAME, g.ZFIRSTNAME, p.ZPUSHNAME, g.ZMEMBERJID) AS member
        FROM ZWAMESSAGE m LEFT JOIN ZWACHATSESSION s ON s.Z_PK = m.ZCHATSESSION LEFT JOIN ZWAGROUPMEMBER g ON g.Z_PK = m.ZGROUPMEMBER LEFT JOIN ZWAPROFILEPUSHNAME p ON p.ZJID = g.ZMEMBERJID WHERE m.Z_PK > ? ORDER BY m.Z_PK LIMIT 5000`, from);
      if (!rows.length) return n;
      const media = { 1: 'photo', 2: 'video', 3: 'voice message', 4: 'contact', 5: 'location', 8: 'document', 15: 'sticker' };
      n += emit('whatsapp', rows.filter((r) => ![6, 10, 14].includes(r.type)).map((r) => ({ kind: 'message', id: `${r.jid}/${r.id || r.pk}`, payload: { chat: r.chat || r.jid, chat_id: r.jid, from: r.mine ? null : r.member ? nameOf(String(r.member).replace(/@.*/, '')) : r.chat, mine: !!r.mine, text: r.text, attachment: media[r.type], at: P.appleTime(r.d) } })));
      from = rows.at(-1).pk;
      setCursor('whatsapp', from);
    }
  });
}

function appleNotes() {
  return withDb(lib('Group Containers/group.com.apple.notes/NoteStore.sqlite'), (db) => {
    const cols = db.columns('ZICCLOUDSYNCINGOBJECT');
    const made = ['ZCREATIONDATE3', 'ZCREATIONDATE1', 'ZCREATIONDATE'].filter((c) => cols.includes(c)).map((c) => `n.${c}`);
    const rows = db.all(`SELECT n.ZIDENTIFIER AS id, n.ZTITLE1 AS title, n.ZMODIFICATIONDATE1 AS m, ${made.length > 1 ? `coalesce(${made})` : made[0] || 'NULL'} AS c, f.ZTITLE2 AS folder, d.ZDATA AS data
      FROM ZICCLOUDSYNCINGOBJECT n JOIN ZICNOTEDATA d ON d.ZNOTE = n.Z_PK LEFT JOIN ZICCLOUDSYNCINGOBJECT f ON f.Z_PK = n.ZFOLDER
      WHERE coalesce(n.ZISPASSWORDPROTECTED, 0) = 0 AND coalesce(n.ZMARKEDFORDELETION, 0) = 0 AND d.ZDATA IS NOT NULL`);
    return emit('apple-notes', rows.filter((r) => r.folder !== 'Recently Deleted').map((r) => ({ kind: 'note', id: r.id, payload: { title: r.title, text: P.noteText(r.data), folder: r.folder, created: P.appleTime(r.c), modified: P.appleTime(r.m) } })));
  });
}

function reminders() {
  const dir = lib('Group Containers/group.com.apple.reminders/Container_v1/Stores');
  let n = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sqlite'))) {
    withDb(path.join(dir, f), (db) => {
      if (!db.columns('ZREMCDREMINDER').length) return;
      n += emit('reminders', db.all(`SELECT r.ZCKIDENTIFIER AS id, r.Z_PK AS pk, r.ZTITLE AS title, r.ZNOTES AS note, r.ZCOMPLETED AS done, r.ZCOMPLETIONDATE AS dd, r.ZDUEDATE AS due, r.ZCREATIONDATE AS c, l.ZNAME AS list FROM ZREMCDREMINDER r LEFT JOIN ZREMCDBASELIST l ON l.Z_PK = r.ZLIST WHERE coalesce(r.ZMARKEDFORDELETION, 0) = 0 AND r.ZTITLE IS NOT NULL`)
        .map((r) => ({ kind: 'reminder', id: r.id || `${f}/${r.pk}`, payload: { title: r.title, note: r.note, done: !!r.done, done_at: P.appleTime(r.dd), due: P.appleTime(r.due), created: P.appleTime(r.c), list: r.list } })));
    });
  }
  return n;
}

/** When and where photos were taken. The pictures themselves are never read. */
function photos() {
  return withDb(path.join(HOME, 'Pictures/Photos Library.photoslibrary/database/Photos.sqlite'), (db) => emit('photos', db.all(`SELECT a.ZUUID AS id, a.ZDATECREATED AS d, a.ZLATITUDE AS lat, a.ZLONGITUDE AS lon, a.ZKIND AS kind, a.ZFAVORITE AS fav, x.ZORIGINALFILENAME AS name
    FROM ZASSET a LEFT JOIN ZADDITIONALASSETATTRIBUTES x ON x.ZASSET = a.Z_PK WHERE a.ZTRASHEDSTATE = 0 AND a.ZDATECREATED IS NOT NULL`)
    .map((r) => ({ kind: 'photo', id: r.id, payload: { at: P.appleTime(r.d), lat: r.lat > -90 && (r.lat || r.lon) ? r.lat : undefined, lon: r.lat > -90 && (r.lat || r.lon) ? r.lon : undefined, video: r.kind === 1, favourite: !!r.fav, name: r.name } }))));
}

/** Columns come and go between macOS versions, so ask only for the ones that are there. */
const pick = (db, table, cols) => { const have = new Set(db.columns(table)); return Object.entries(cols).map(([as, c]) => `${[c].flat().find((x) => have.has(x)) ? `t.${[c].flat().find((x) => have.has(x))}` : 'NULL'} AS ${as}`).join(', '); };
const sqliteIn = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite')).map((f) => path.join(dir, f));

/** Books, how far through they are, and every highlight and note. The books themselves are not read. */
function appleBooks() {
  const root = lib('Containers/com.apple.iBooksX/Data/Documents'), titles = {};
  let n = 0;
  for (const f of sqliteIn(path.join(root, 'BKLibrary'))) withDb(f, (db) => {
    const rows = db.all(`SELECT ${pick(db, 'ZBKLIBRARYASSET', { id: 'ZASSETID', title: 'ZTITLE', author: 'ZAUTHOR', genre: 'ZGENRE', progress: 'ZREADINGPROGRESS', opened: ['ZLASTENGAGEDDATE', 'ZLASTOPENDATE'], added: 'ZCREATIONDATE', done: 'ZISFINISHED', finished: 'ZDATEFINISHED', sample: 'ZISSAMPLE' })} FROM ZBKLIBRARYASSET t`).filter((r) => r.id && r.title);
    for (const r of rows) titles[r.id] = r.title;
    n += emit('apple-books', rows.map((r) => ({ kind: 'note', id: `book/${r.id}`, payload: { title: `Book: ${r.title}`, people: [r.author], folder: r.genre, at: P.appleTime(r.finished || r.opened || r.added), created: P.appleTime(r.added),
      text: [r.author && `By ${r.author}`, r.done ? `Finished${r.finished ? ` ${P.appleTime(r.finished).slice(0, 10)}` : ''}` : r.progress > 0 ? `${Math.round(r.progress * 100)}% read` : 'Not started', r.opened && `Last opened ${P.appleTime(r.opened).slice(0, 10)}`, r.sample && 'Sample only'].filter(Boolean).join('\n') } })));
  });
  for (const f of sqliteIn(path.join(root, 'AEAnnotation'))) withDb(f, (db) => {
    n += emit('apple-books', db.all(`SELECT ${pick(db, 'ZAEANNOTATION', { id: 'ZANNOTATIONUUID', book: 'ZANNOTATIONASSETID', text: 'ZANNOTATIONSELECTEDTEXT', note: 'ZANNOTATIONNOTE', chapter: 'ZFUTUREPROOFING5', made: 'ZANNOTATIONCREATIONDATE', gone: 'ZANNOTATIONDELETED' })} FROM ZAEANNOTATION t`).filter((r) => !r.gone && (r.text || r.note))
      .map((r) => ({ kind: 'note', id: `highlight/${r.id}`, payload: { title: `Highlight in ${titles[r.book] || 'a book'}`, text: [r.text, r.note && `Note: ${r.note}`, r.chapter].filter(Boolean).join('\n'), at: P.appleTime(r.made) } })));
  });
  return n;
}

function podcasts() {
  return withDb(lib('Group Containers/243LU875E5.groups.com.apple.podcasts/Documents/MTLibrary.sqlite'), (db) => emit('podcasts', db.all(`SELECT ${pick(db, 'ZMTEPISODE', { id: ['ZUUID', 'ZGUID'], title: ['ZTITLE', 'ZCLEANEDTITLE'], played: 'ZLASTDATEPLAYED', seconds: 'ZDURATION' })}, p.ZTITLE AS show FROM ZMTEPISODE t LEFT JOIN ZMTPODCAST p ON p.Z_PK = t.ZPODCAST WHERE t.ZLASTDATEPLAYED > 0`)
    .map((r) => ({ kind: 'watched', id: `${r.id}/${Math.round(r.played)}`, payload: { at: P.appleTime(r.played), title: [r.show, r.title].filter(Boolean).join(': '), type: 'podcast', minutes: r.seconds ? r.seconds / 60 : undefined } }))));
}

/** Voice Memos: names, dates, and the transcript where macOS has made one. */
function voiceMemos() {
  const dir = lib('Group Containers/group.com.apple.VoiceMemos.shared/Recordings');
  return withDb(path.join(dir, 'CloudRecordings.db'), (db) => emit('voice-memos', db.all(`SELECT ${pick(db, 'ZCLOUDRECORDING', { id: 'ZUNIQUEID', title: ['ZENCRYPTEDTITLE', 'ZCUSTOMLABEL'], label: 'ZCUSTOMLABEL', at: 'ZDATE', seconds: 'ZDURATION', file: 'ZPATH' })} FROM ZCLOUDRECORDING t`).map((r) => {
    let text;
    try { const f = path.join(dir, path.basename(r.file || '')); if (r.file && fs.statSync(f).size < 200e6) text = P.memoTranscript(fs.readFileSync(f)); } catch { /* still in iCloud */ }
    return { kind: 'note', id: r.id, payload: { title: `Voice memo: ${r.title || r.label || 'Untitled'}`, text: [text, `${Math.round((r.seconds || 0) / 60)} min recording`].filter(Boolean).join('\n\n'), at: P.appleTime(r.at) } };
  })));
}

/** Apple Music keeps a "last played" time per song, synced from the phone. Each new time is one play. */
async function appleMusic() {
  const running = await exec('/usr/bin/pgrep', ['-x', 'Music']).then(() => true, () => false);
  // Opening Music once a day in the background is what pulls in what the phone played.
  if (!running) {
    if (Date.now() - cursor('music-opened', 0) < 20 * 3_600_000) return 0;
    await exec('/usr/bin/open', ['-gj', '-a', 'Music']);
    setCursor('music-opened', Date.now());
    await wait(90_000);
  }
  const js = `const t = Application('Music').libraryPlaylists[0].tracks; const g = (k) => t[k](); const [id, name, artist, album, duration, count, last] = ['persistentID','name','artist','album','duration','playedCount','playedDate'].map(g);
    JSON.stringify(id.map((x, i) => [x, name[i], artist[i], album[i], duration[i], count[i], last[i] ? last[i].toISOString() : null]).filter((r) => r[6]))`;
  const { stdout } = await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', js], { maxBuffer: 1e8, timeout: 120_000 });
  if (!running) await exec('/usr/bin/osascript', ['-e', 'tell application "Music" to if player state is not playing then quit']).catch(() => {});
  return emit('apple-music', JSON.parse(stdout).map(([id, track, artist, album, seconds, count, at]) => ({ kind: 'play', id: `${id}/${at}`, payload: { track, artist, album, seconds, at } })));
}

/** Names, sizes and dates of files. Contents are not read. */
function files() {
  let n = 0;
  const skip = new Set(['node_modules', '.git', '.Trash', '__pycache__', '.venv', 'venv', '.next', 'dist', 'build', 'DerivedData', ...(config.skip_folders || [])]);
  for (const root of (config.files || []).map(expand)) {
    const found = new Set();
    let batch = [], complete = true;
    const push = () => { n += emit('files', batch); batch = []; };
    const walk = (dir) => {
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { complete = false; if (dir === root) throw e; return; }
      for (const e of list) {
        if (skip.has(e.name) || e.name.startsWith('.') || e.isSymbolicLink()) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (!/\.(photoslibrary|app|xcodeproj|bundle)$/.test(e.name)) walk(p); continue; }
        let st;
        try { st = fs.statSync(p); } catch { continue; }
        const rel = p.replace(HOME, '~').replace('~/Library/Mobile Documents/com~apple~CloudDocs', 'iCloud Drive');
        found.add(rel);
        batch.push({ kind: 'file', id: rel, payload: { name: e.name, path: rel, size: st.size, created: st.birthtime.toISOString(), modified: st.mtime.toISOString() } });
        if (batch.length >= 1000) push();
      }
    };
    walk(root);
    push();
    // A folder macOS keeps closed looks empty rather than failing, which must not be reported as fine.
    if (!complete && !found.size) throw new Error('EPERM: could not look inside the folder');
    const key = `files/${root}`, before = cursor(key, []);
    if (complete) {
      n += emit('files', before.filter((f) => !found.has(f)).map((f) => ({ kind: 'file', id: f, payload: { name: path.basename(f), path: f, trashed: true } })));
      setCursor(key, [...found]);
    }
  }
  return n;
}

/** Folders of markdown notes, such as synced meeting notes or an Obsidian vault. */
function notes() {
  let n = 0;
  for (const c of config.notes || []) {
    const out = [], skip = (c.skip || []).map((s) => s.toLowerCase());
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.name.startsWith('.') || e.name === 'node_modules' || skip.some((s) => e.name.toLowerCase().startsWith(s))) continue;
        if (e.isDirectory()) walk(p);
        else if (/\.md$/i.test(e.name) && !/^(_index|readme)\.md$/i.test(e.name)) {
          const st = fs.statSync(p);
          out.push({ kind: c.kind || 'note', id: p.replace(HOME, '~'), payload: { ...P.markdownNote(P.redact(fs.readFileSync(p, 'utf8')), e.name), path: p.replace(HOME, '~'), modified: st.mtime.toISOString(), created: st.birthtime.toISOString() } });
        }
      }
    };
    walk(expand(c.path));
    n += emit(c.source || 'notes', out, { area: c.area || 'personal', account: c.account || device });
  }
  return n;
}

/** Conversations with Claude Code and Codex on this Mac. Tool output is dropped and secrets are removed. */
function aiChats() {
  let n = 0;
  const skip = (config.skip_ai_projects || []).map((s) => s.toLowerCase());
  const each = (dir, depth, app) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (skip.some((s) => p.toLowerCase().includes(s))) continue;
      if (e.isDirectory()) { if (depth) each(p, depth - 1, app); continue; }
      if (!e.name.endsWith('.jsonl') || e.name.startsWith('agent-')) continue;
      const st = fs.statSync(p), key = `ai/${p}`, mark = `${st.mtimeMs}/${st.size}`;
      if (cursor(key) === mark || st.size > 400e6) continue;
      const s = P.aiSession(fs.readFileSync(p, 'utf8'));
      // A passing mention is fine. A session about a private subject is not.
      const isPrivate = s && (config.skip_ai_words || []).some((w) => s.text.toLowerCase().split(w.toLowerCase()).length > 3);
      if (s && !isPrivate && !skip.some((x) => String(s.path).toLowerCase().includes(x))) n += emit('ai-chats', [{ kind: 'session', id: e.name.replace('.jsonl', ''), payload: { ...s, app } }], { area: areaOf(s.path) });
      setCursor(key, mark);
    }
  };
  each(path.join(HOME, '.claude/projects'), 1, 'Claude Code');
  each(path.join(HOME, '.codex/sessions'), 3, 'Codex');
  return n;
}

const MIN = 60_000;
const COLLECTORS = {
  contacts: [contacts, 360], browsing: [browsing, 30], 'screen-time': [screenTime, 60], imessage: [imessage, 30], calls: [calls, 60], whatsapp: [whatsapp, 30], 'apple-notes': [appleNotes, 60],
  reminders: [reminders, 60], photos: [photos, 360], 'apple-books': [appleBooks, 360], podcasts: [podcasts, 360], 'voice-memos': [voiceMemos, 360], notes: [notes, 60], 'ai-chats': [aiChats, 60], 'apple-music': [appleMusic, 60],
  files: [files, 720], // last, because macOS can hold this one up with a permission question
};
const enabled = () => Object.keys(COLLECTORS).filter((k) => !(config.off || []).includes(k) && (k !== 'files' || config.files?.length) && (k !== 'notes' || config.notes?.length));

async function collect(name) {
  const [fn, every] = COLLECTORS[name];
  let result;
  try {
    const n = await fn();
    result = { ok: true, n };
    if (n) log(`${name}: ${n} new`);
  } catch (e) {
    const denied = noAccess(e) || /-1743|not authorized/i.test(e.message) || (name === 'apple-music' && e.killed);
    result = { ok: false, error: denied ? (name === 'apple-music' ? 'macOS is waiting for permission to read Music (Privacy and Security, Automation)' : 'macOS has not given this agent Full Disk Access') : e.message.split('\n')[0] };
    log(`${name}: ${result.error}`);
  }
  setCursor(`last/${name}`, { at: Date.now(), ...result });
  // Feeds are reported for real sources. "notes" can carry several.
  const sources = name === 'notes' ? [...new Set((config.notes || []).map((c) => [c.source || 'notes', c.account || device].join('\n')))].map((x) => x.split('\n')) : [[name, device]];
  for (const [source, account] of sources) await post('/ingest/v1/feed', { source, account, ok: result.ok, error: result.error, every_min: Math.max(every, 360) }).catch((e) => log(`feed ${source}: ${e.message}`));
  return result;
}

/* ---------- which app is in front ---------- */

/** macOS only keeps a few weeks of app use, so this keeps its own record. Time away from the keyboard is not counted. */
async function sample() {
  const now = Date.now();
  let s = cursor('front', null), app = null;
  try {
    const front = (await exec('/usr/bin/lsappinfo', ['front'])).stdout.trim();
    const info = (await exec('/usr/bin/lsappinfo', ['info', '-only', 'name,bundleid', front])).stdout;
    const idle = Number((await exec('/usr/sbin/ioreg', ['-rc', 'IOHIDSystem', '-d', '1'])).stdout.match(/"HIDIdleTime" = (\d+)/)?.[1] || 0) / 1e9;
    const id = info.match(/bundleI[Dd]"?="?([\w.-]+)/)?.[1], name = info.match(/^"([^"]+)"/)?.[1];
    if (id && idle < 300 && !/loginwindow|ScreenSaver/i.test(id)) {
      app = { id, name: name || id };
      const names = cursor('app-names', {});
      if (name && names[id] !== name) setCursor('app-names', { ...names, [id]: name });
    }
  } catch { return; }
  const close = () => { if (s && s.last - s.start >= 5000) emit('screen-time', [{ kind: 'usage', id: `front/${device}/${s.start}`, payload: { app: s.id, name: s.name, at: new Date(s.start).toISOString(), end: new Date(s.last).toISOString(), device, method: 'sampled' } }]); };
  if (s && (now - s.last > 60_000 || !app || app.id !== s.id)) { if (app && now - s.last <= 60_000) s.last = now; close(); s = null; }
  if (app) { s ||= { ...app, start: now }; s.last = now; if (now - s.start > 30 * MIN) { close(); s = { ...app, start: now, last: now }; } }
  setCursor('front', s);
}

async function run() {
  log(`agent started, sending to ${config.url}`);
  let stop = false;
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => { stop = true; });
  (async () => { while (!stop) { await sample().catch((e) => log('sample:', e.message)); await wait(20_000); } process.exit(0); })();
  while (!stop) {
    if (!Object.keys(nameBook).length && Date.now() - cursor('last/contacts', { at: 0 }).at > 10 * MIN) await collect('contacts');
    for (const name of enabled()) {
      const last = cursor(`last/${name}`, { at: 0 });
      if (Date.now() - last.at >= COLLECTORS[name][1] * MIN) { await collect(name); await flush().catch(() => {}); }
    }
    S.old.run(Date.now() - 90 * 86_400_000);
    try { await flush(); setCursor('sent', Date.now()); } catch (e) { log(`waiting to send ${S.count.get().n} records: ${e.message}`); }
    await wait(MIN);
  }
}

/* ---------- one-off imports ---------- */

/** Read an export that is either a folder or a zip, without unpacking it. */
async function openExport(p, zipped = false) {
  if (fs.statSync(p).isDirectory()) { const names = fs.readdirSync(p, { recursive: true }).map(String); return { names, read: async (n) => fs.readFileSync(path.join(p, n), 'utf8') }; }
  if (!zipped && !/\.zip$/i.test(p)) return { names: [path.basename(p)], read: async () => fs.readFileSync(p, 'utf8') };
  const names = (await exec('/usr/bin/unzip', ['-Z1', p], { maxBuffer: 1e9 })).stdout.split('\n').filter(Boolean);
  return { names, read: async (n) => (await exec('/usr/bin/unzip', ['-p', p, n.replace(/[[\]*?\\]/g, '\\$&')], { maxBuffer: 2e9 })).stdout };
}

const csv = async (text) => (await import('../src/util.js').catch(() => import('./util.js'))).parseCsv(text);
const each = async (x, re, fn) => { const names = x.names.filter((n) => re.test(n)); for (const n of names) await fn(await x.read(n), n); return names.length; };

/** Text of every PDF, using the PDF reader built into macOS. Scans have no text and are skipped. */
async function pdfText(paths) {
  const js = `ObjC.import('Quartz'); function run(a) { return JSON.stringify(a.map((p) => { try { const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(p)); return ObjC.unwrap(d.string) || ''; } catch (e) { return ''; } })); }`;
  const { stdout } = await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', js, ...paths], { maxBuffer: 1e9, timeout: 300_000 });
  return JSON.parse(stdout);
}

async function* documents(root) {
  const skip = [...(config.skip_folders || []), ...String(opt.skip || '').split(/\|/.test(opt.skip || '') ? '|' : ',')].map((x) => x.trim().toLowerCase()).filter(Boolean);
  const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.') && !e.name.startsWith('~$')).map((e) => path.join(e.parentPath, e.name))
    .filter((p) => !/node_modules|\/\.git\//.test(p) && !skip.some((x) => p.toLowerCase().includes(x)) && /\.(docx?|rtf|odt|pdf|pptx|txt|md)$/i.test(p) && fs.statSync(p).size < 80e6);
  let empty = 0;
  const seen = new Set();
  const record = (p, text) => {
    text = String(text || '').trim();
    if (text.length < 40) { empty++; return null; }
    const id = P.hash(text.replace(/\s+/g, ' ')), st = fs.statSync(p);
    if (seen.has(id)) return null; // the same document saved twice
    seen.add(id);
    return { kind: 'note', id, payload: { title: path.basename(p).replace(/\.\w+$/, ''), text: text.slice(0, 400_000), path: p.replace(HOME, '~'), folder: path.basename(path.dirname(p)), created: st.birthtime.toISOString(), modified: st.mtime.toISOString() } };
  };
  const pdfs = files.filter((p) => /\.pdf$/i.test(p));
  for (let i = 0; i < pdfs.length; i += 20) {
    const part = pdfs.slice(i, i + 20), texts = await pdfText(part).catch(() => part.map(() => ''));
    for (const [j, p] of part.entries()) { const r = record(p, texts[j]); if (r) yield r; }
  }
  for (const p of files.filter((x) => !/\.pdf$/i.test(x))) {
    let text = '';
    try {
      if (/\.(txt|md)$/i.test(p)) text = fs.readFileSync(p, 'utf8');
      else if (/\.pptx$/i.test(p)) { const x = await openExport(p, true); for (const n of x.names.filter((y) => /^ppt\/slides\/slide\d+\.xml$/.test(y)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0])) text += (await x.read(n)).replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&') + '\n'; } else text = (await exec('/usr/bin/textutil', ['-convert', 'txt', '-stdout', p], { maxBuffer: 1e8 })).stdout;
    } catch (e) { log(`${path.basename(p)}: ${e.message.split('\n')[0]}`); }
    const r = record(p, text);
    if (r) yield r;
  }
  if (empty) log(`${empty} files had no readable text, such as scans`);
}

const IMPORTS = {
  documents: ['a folder of Word, PDF, PowerPoint and text files (add --area, and --skip for words in paths to leave out, separated by commas or |)', documents, 'documents'],
  'apple-health': ['the export.zip from the iPhone Health app', async function* (p) {
    const child = /\.zip$/i.test(p) ? spawn('/usr/bin/unzip', ['-p', p, '*/export.xml'], { stdio: ['ignore', 'pipe', 'inherit'] }) : null;
    yield* P.appleHealth(readline.createInterface({ input: child ? child.stdout : fs.createReadStream(p), crlfDelay: Infinity }));
  }, 'apple-health'],
  'apple-music': ['the Apple Media Services zip from privacy.apple.com', async function* (p) {
    const x = await openExport(p), out = [];
    // Apple nests zips. Unzip once by hand if this finds nothing.
    await each(x, /Play Activity\.csv$/i, async (t) => { for (const r of await csv(t)) { const at = r['event start timestamp'] || r['event timestamp'], ms = Number(r['play duration milliseconds']); if (at && r['song name'] && ms > 20_000) out.push({ kind: 'play', id: P.hash(`${at}|${r['song name']}`), payload: { track: r['song name'], artist: r['artist name'] || r['container artist name'], album: r['album name'] || r['container album name'], seconds: ms / 1000, at } }); } });
    yield* out;
  }, 'apple-music'],
  linkedin: ['the LinkedIn data export zip', async function* (p) {
    const x = await openExport(p), out = [];
    let me = '';
    await each(x, /(^|\/)Profile\.csv$/i, async (t) => { const [r] = await csv(t); me = [r?.['first name'], r?.['last name']].filter(Boolean).join(' '); });
    await each(x, /(^|\/)Connections\.csv$/i, async (t) => { for (const r of await csv(t.slice(Math.max(0, t.indexOf('First Name'))))) { const name = [r['first name'], r['last name']].filter(Boolean).join(' '); if (name) out.push({ kind: 'connection', id: r.url || name, payload: { name, company: r.company, role: r.position, emails: r['email address'] ? [r['email address']] : undefined, url: r.url, at: P.parseDay(r['connected on']) } }); } });
    await each(x, /(^|\/)messages\.csv$/i, async (t) => { for (const r of await csv(t)) { const others = [r.from, r.to].filter((n) => n && n !== me).join(', '); if (r.content) out.push({ kind: 'message', id: P.hash([r['conversation id'], r.date, r.from, r.content].join('|')), payload: { chat: r['conversation title'] || others, chat_id: r['conversation id'], from: r.from, mine: r.from === me, text: [r.subject, r.content].filter(Boolean).join('\n'), at: r.date.replace(' UTC', 'Z').replace(' ', 'T') } }); } });
    await each(x, /(^|\/)Invitations\.csv$/i, async (t) => { for (const r of await csv(t)) { const out_ = /OUTGOING/i.test(r.direction), who = out_ ? r.to : r.from, at = new Date(r['sent at']); if (who && !Number.isNaN(at.getTime())) out.push({ kind: 'note', id: `invite/${P.hash([r.from, r.to, r['sent at']].join('|'))}`, payload: { title: `LinkedIn invitation ${out_ ? 'sent to' : 'from'} ${who}`, text: r.message || undefined, people: [who], at: at.toISOString(), url: out_ ? r.inviteeprofileurl : r.inviterprofileurl } }); } });
    yield* out;
  }, 'linkedin'],
  meta: ['an Instagram or Facebook export zip in JSON format (add --source and --me)', async function* (p) {
    const x = await openExport(p), out = [];
    await each(x, /messages\/.*message_\d+\.json$/i, async (t, n) => { const j = JSON.parse(t); for (const m of j.messages || []) out.push({ kind: 'message', id: P.hash([j.thread_path || n, m.timestamp_ms, m.sender_name, m.content].join('|')), payload: { chat: P.metaText(j.title), chat_id: j.thread_path || path.dirname(n), from: P.metaText(m.sender_name), mine: !!opt.me && P.metaText(m.sender_name).toLowerCase() === opt.me.toLowerCase(), text: m.content && P.metaText(m.content), attachment: m.photos ? 'photo' : m.videos ? 'video' : m.audio_files ? 'voice message' : undefined, at: new Date(m.timestamp_ms).toISOString() } }); });
    yield* out;
  }, 'instagram'],
  discord: ['the Discord data package zip', async function* (p) {
    const x = await openExport(p), out = [];
    let names = {};
    await each(x, /messages\/index\.json$/i, async (t) => { names = JSON.parse(t); });
    await each(x, /messages\/c?\d+\/messages\.json$/i, async (t, n) => { const c = n.match(/c?(\d+)\/messages\.json$/i)[1]; for (const m of JSON.parse(t)) out.push({ kind: 'message', id: String(m.ID), payload: { chat: names[c] || c, chat_id: c, mine: true, text: m.Contents, attachment: m.Attachments ? 'attachment' : undefined, at: String(m.Timestamp).replace(' ', 'T').replace(/(\d)$/, '$1Z') } }); });
    yield* out;
  }, 'discord'],
  telegram: ['result.json from Telegram Desktop', async function* (p) {
    const j = JSON.parse(fs.readFileSync(p, 'utf8')), me = j.personal_information?.user_id;
    for (const c of j.chats?.list || [j]) for (const m of c.messages || []) if (m.type === 'message') yield { kind: 'message', id: `${c.id}/${m.id}`, payload: { chat: c.name || 'Saved messages', chat_id: c.id, from: m.from, mine: m.from_id === `user${me}`, text: [m.text].flat().map((t) => t?.text ?? t).join(''), attachment: m.media_type || (m.photo ? 'photo' : undefined), at: new Date(Number(m.date_unixtime) * 1000).toISOString() } };
  }, 'telegram'],
  chatgpt: ['the ChatGPT export zip', async function* (p) {
    const x = await openExport(p), out = [];
    await each(x, /conversations[-\d]*\.json$/i, async (t) => { for (const c of JSON.parse(t)) { const ms = Object.values(c.mapping || {}).map((n) => n.message).filter((m) => m && ['user', 'assistant'].includes(m.author?.role)).sort((a, b) => (a.create_time || 0) - (b.create_time || 0)).map((m) => [m.author.role, (m.content?.parts || []).filter((q) => typeof q === 'string').join('\n').trim()]).filter(([, q]) => q); if (ms.length) out.push({ kind: 'session', id: c.conversation_id || c.id, payload: { app: 'ChatGPT', title: c.title, at: new Date(c.create_time * 1000).toISOString(), end: new Date(c.update_time * 1000).toISOString(), messages: ms.length, text: P.redact(ms.map(([r, q]) => `${r === 'user' ? 'Me' : 'AI'}: ${q}`).join('\n\n')).slice(0, 300_000) } }); } });
    yield* out;
  }, 'ai-chats'],
  youtube: ['watch-history.json from Google Takeout', async function* (p) {
    const x = await openExport(p), out = [];
    await each(x, /watch-history\.json$/i, async (t) => { for (const v of JSON.parse(t)) if (v.titleUrl) out.push({ kind: 'watched', id: `${v.time}/${v.titleUrl}`, payload: { title: v.title.replace(/^Watched /, ''), url: v.titleUrl, detail: v.subtitles?.[0]?.name, at: v.time, type: 'YouTube' } }); });
    yield* out;
  }, 'youtube'],
  bank: ['a bank CSV or OFX file (add --account, --currency, and --us for month-first dates)', async function* (p) {
    const t = fs.readFileSync(p, 'utf8'), o = { account: opt.account || path.basename(p).replace(/\.\w+$/, ''), currency: opt.currency || 'NZD', us: opt.us };
    yield* /<STMTTRN>/i.test(t) ? P.ofxRows(t, o) : P.bankRows(await csv(t), o);
  }, 'bank-file'],
  takeout: ['a Google Takeout zip (run it once for each file)', async function* (p) {
    const x = await openExport(p);
    for (const n of x.names) {
      const product = n.match(/My Activity\/([^/]+)\/My ?Activity\.html$/)?.[1], history = /\/(watch|search)-history\.html$/.test(n);
      if (history || (product && !/^(Ads|Google Analytics|Developers|Help|Google Help|Discover|Voice Match)$/.test(product))) {
        const rows = P.takeoutActivity(await x.read(n), { product, blocked: config.blocked_sites });
        // YouTube's own history files cover what was watched and searched. My Activity adds only likes and subscriptions.
        yield* product === 'YouTube' ? rows.filter((r) => r.kind === 'activity') : rows;
      } else if (/\/subscriptions\.csv$/.test(n)) yield { kind: 'note', id: 'youtube-subscriptions', payload: { title: 'YouTube subscriptions', text: (await csv(await x.read(n))).map((r) => r['channel title'] || r.col2).filter(Boolean).join('\n'), at: new Date().toISOString() } };
      else if (/\(your places\)\/Reviews\.json$/.test(n)) for (const f of JSON.parse(await x.read(n)).features || []) yield { kind: 'note', id: `review/${P.hash(JSON.stringify(f.geometry) + f.properties.date)}`, payload: { title: `Google review: ${f.properties.location?.name || 'a place'}`, text: [`${f.properties.five_star_rating_published} stars`, f.properties.location?.address, f.properties.review_text_published].filter(Boolean).join('\n'), at: f.properties.date, url: f.properties.google_maps_url } };
      else if (/\/(Labelled places|Saved places)\.json$/i.test(n)) for (const f of JSON.parse(await x.read(n)).features || []) yield { kind: 'note', id: `place/${P.hash(JSON.stringify(f.geometry))}`, payload: { title: `Saved place: ${f.properties.name || f.properties.location?.name || 'unnamed'}`, text: [f.properties.address || f.properties.location?.address, f.geometry?.coordinates?.slice().reverse().join(', ')].filter(Boolean).join('\n'), at: f.properties.date } };
    }
  }, 'google-activity'],
  flights: ['the CSV export from the Flighty app', async function* (p) { yield* P.flightRows(await csv(fs.readFileSync(p, 'utf8'))); }, 'flights'],
  dosh: ['a statement CSV from Dosh (add --own "Your Bank Name", and --account for a wallet other than Everyday)', async function* (p) {
    yield* P.doshRows(await csv(fs.readFileSync(p, 'utf8')), { account: `Dosh ${opt.account || 'Everyday'}`, own: String(opt.own || '').split(',').map((s) => s.trim()).filter(Boolean), tz: opt.tz });
  }, 'dosh'],
  emerge: ['the zip of transactions from Emerge (add --own "Your Bank Name" so top-ups from yourself are not income)', async function* (p) {
    const x = await openExport(p), out = [];
    // The file without an account name repeats all the others.
    await each(x, / - [^/]*\.csv$/i, async (t, n) => { const rows = await csv(t), account = `Emerge ${path.basename(n).split(' - ')[0].trim()}`; out.push(...P.emergeRows(rows, { account, own: String(opt.own || '').split(',').map((s) => s.trim()).filter(Boolean), tz: opt.tz }), ...P.emergeAccount(rows, { account, tz: opt.tz })); });
    yield* out;
  }, 'emerge'],
  school: ['a CSV, or a saved results page from the school portal (add --type results, attendance, exams or timetable)', async function* (p) {
    const t = fs.readFileSync(p, 'utf8');
    yield* P.schoolRows(/<table/i.test(t) ? P.htmlTables(t) : await csv(t), opt.type || 'results');
  }, 'school', 'school'],
  'slack-text': ['a folder of text channel exports (add --tz, --me and --area)', async function* (p) {
    for (const f of fs.readdirSync(p).filter((n) => n.endsWith('.md'))) yield* P.slackText(fs.readFileSync(path.join(p, f), 'utf8'), f.replace('.md', ''), { tz: opt.tz, me: opt.me });
  }, 'slack'],
};

const opt = {};
async function importFile(type, p) {
  if (!IMPORTS[type] || !p) { console.log('Imports:\n' + Object.entries(IMPORTS).map(([k, [d]]) => `  ${k.padEnd(14)} ${d}`).join('\n')); return; }
  const [, read, source, area] = IMPORTS[type];
  const meta = { source: opt.source || source, account: opt.account || 'import', area: opt.area || area || 'personal' };
  let batch = [], n = 0, changed = 0;
  const send = async () => { if (batch.length) { changed += (await post('/ingest/v1/records', { records: batch })).changed; n += batch.length; batch = []; if (n % 50_000 < 1000) log(`${n} sent`); } };
  for await (const r of read(expand(p))) { batch.push({ ...meta, ...r }); if (batch.length >= 1000) await send(); }
  await send();
  if (n) await post('/ingest/v1/feed', { source: meta.source, account: meta.account, live: false });
  console.log(n ? `Imported ${n} records, ${changed} new or changed.` : 'Found nothing to import in that file.');
}

const argv = process.argv.slice(2), args = [];
for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; else args.push(argv[i]); }
const [command, ...rest] = args;
if (command === 'run') await run();
else if (command === 'import') await importFile(...rest);
else if (command === 'once') {
  if (!rest.length || rest.some((r) => ['imessage', 'calls', 'whatsapp'].includes(r))) await collect('contacts');
  for (const n of (rest.length ? rest : enabled()).filter((x) => x !== 'contacts' || rest.includes(x))) { if (!COLLECTORS[n]) throw new Error(`Unknown collector ${n}`); const r = await collect(n); console.log(`${n.padEnd(14)} ${r.ok ? `${r.n} new or changed` : r.error}`); }
  console.log(`${await flush()} sent`);
} else if (command === 'status') {
  for (const n of enabled()) { const l = cursor(`last/${n}`); console.log(`${n.padEnd(14)} ${!l ? 'not run yet' : l.ok ? `ok, ${new Date(l.at).toLocaleString()}` : l.error}`); }
  console.log(`${S.count.get().n} records waiting to be sent`);
} else console.log('Use: run, once, status or import');
