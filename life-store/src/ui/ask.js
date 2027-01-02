import { planDialog } from './agenda.js';
import { counts } from './app.js';
import { $, api, appName, ask, cancel, drawing, el, fmt, guard, icon, marked, midnight, options, page, say, shortDay, timeText, toClipboard, undoing } from './core.js';
import { composeDialog } from './mailbox.js';
import { player, settled } from './music.js';

/* ---------- Markdown, made of elements. Nothing here is ever placed as HTML, because answers quote other people. ---------- */

/** Web, email and pages of this app. Anything else stays as text. */
function safe(href) {
  if (/^\/(?![/\\]|api\/|ingest\/)[^\s\\]*$/.test(href)) return { href, ...(href.startsWith('/settings') && { 'data-full': '' }) };
  if (/^mailto:[^\s]+$/i.test(href)) return { href };
  try { const u = new URL(href); return /^https?:$/.test(u.protocol) && !u.username ? { href: u.href, target: '_blank', rel: 'noopener noreferrer', host: u.host } : null; } catch { return null; }
}
/** A link says which site it goes to unless its words already do, so one from a stranger cannot pass as something else. */
function link(words, href) {
  const to = safe(href); if (!to) return words;
  const { host, ...props } = to, a = el('a', props, words); return host && !a.textContent.includes(host) ? [a, el('span', { className: 'small soft', textContent: ` (${host})` })] : a;
}

const INLINE = /(\\[\\`*_{}[\]()#+\-.!|~>])|(`+)([^`]|[^`][\s\S]*?[^`])\2(?!`)|!?\[([^\]\n]{0,400})\]\(\s*<?([^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*)>?(?:\s+["'][^"'\n]*["'])?\s*\)|\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|(?<![\p{L}\p{N}])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}])|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([^*\n]*[^\s*])\*(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])|(https?:\/\/[^\s<>()[\]"'`*]*[^\s<>()[\]"'`*.,;:!?])|(\n)/u;

function inline(text, depth = 0) {
  const out = []; let s = String(text);
  while (s) {
    const m = depth < 6 && s.match(INLINE); if (!m) { out.push(s); break; }
    if (m.index) out.push(s.slice(0, m.index));
    const [all, esc, , code, words, href, strong, strong2, gone, em, em2, url] = m, kids = (t) => inline(t, depth + 1);
    out.push(...[esc ? esc[1] : code !== undefined ? el('code', { textContent: code.trim() || code }) : href !== undefined ? link(words ? kids(words) : [href], href) : strong || strong2 ? el('strong', {}, kids(strong || strong2)) : gone ? el('s', {}, kids(gone)) : em || em2 ? el('em', {}, kids(em || em2)) : url ? link([url], url) : el('br')].flat());
    s = s.slice(m.index + all.length);
  }
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/, HEAD = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/, RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/, ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/, QUOTE = /^ {0,3}> ?/, SPLIT = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = (row) => { const out = ['']; const t = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, ''); for (let i = 0, code = false; i < t.length; i++) { if (t[i] === '`') code = !code; if (t[i] === '\\' && t[i + 1] === '|') { out[out.length - 1] += '|'; i++; } else if (t[i] === '|' && !code) out.push(''); else out[out.length - 1] += t[i]; } return out.map((c) => c.trim()); };

/** Cuts text into blocks, so an answer that is still arriving only has its last one drawn again. */
function blocks(text) {
  const rows = String(text).replace(/\r\n?/g, '\n').split('\n'), out = []; let i = 0;
  const starts = (r, n) => !r.trim() || FENCE.test(r) || HEAD.test(r) || RULE.test(r) || ITEM.test(r) || QUOTE.test(r) || (r.includes('|') && SPLIT.test(n || '') && (n || '').includes('-') && (n || '').includes('|'));
  while (i < rows.length) {
    const from = i, r = rows[i], fence = r.match(FENCE);
    if (!r.trim()) { i++; continue; }
    if (fence) { i++; while (i < rows.length && !(rows[i].trim().startsWith(fence[1]) && !rows[i].trim().slice(fence[1].length).replaceAll(fence[1][0], ''))) i++; i++; out.push({ kind: 'code', code: rows.slice(from + 1, Math.min(i - 1, rows.length)).join('\n') }); }
    else if (HEAD.test(r)) { i++; const [, n, t] = r.match(HEAD); out.push({ kind: 'head', n: n.length, t }); }
    else if (RULE.test(r)) { i++; out.push({ kind: 'rule' }); }
    else if (QUOTE.test(r)) { while (i < rows.length && QUOTE.test(rows[i])) i++; out.push({ kind: 'quote', t: rows.slice(from, i).map((x) => x.replace(QUOTE, '')).join('\n') }); }
    else if (ITEM.test(r)) { i++; while (i < rows.length && (rows[i].trim() ? ITEM.test(rows[i]) || /^\s{2,}/.test(rows[i]) || !starts(rows[i], rows[i + 1]) : /^\s*(\s{2,}\S|[-*+]\s|\d{1,9}[.)]\s)/.test(rows[i + 1] || ''))) i++; out.push({ kind: 'list', rows: rows.slice(from, i) }); }
    else if (r.includes('|') && starts(r, rows[i + 1])) { i += 2; while (i < rows.length && rows[i].includes('|') && rows[i].trim()) i++; out.push({ kind: 'table', head: cells(r), align: cells(rows[from + 1]), body: rows.slice(from + 2, i).map(cells) }); }
    else { i++; while (i < rows.length && !starts(rows[i], rows[i + 1])) i++; out.push({ kind: 'text', t: rows.slice(from, i).map((x) => x.trim()).join('\n') }); }
    out.at(-1).raw = rows.slice(from, i).join('\n');
  }
  return out;
}

function list(rows, depth) {
  const first = rows[0].match(ITEM), at = first[1].length, items = []; let own = null;
  for (const r of rows) { const m = r.match(ITEM); if (m && m[1].length <= at + 1) items.push(own = { t: m[3], rest: [] }); else own.rest.push(r); }
  const strip = (some) => { const n = Math.min(...some.filter((r) => r.trim()).map((r) => r.match(/^\s*/)[0].length)); return some.map((r) => r.slice(n)); };
  return el(/\d/.test(first[2]) ? 'ol' : 'ul', /\d/.test(first[2]) && parseInt(first[2], 10) !== 1 ? { start: parseInt(first[2], 10) } : {}, items.map((x) => { const tick = x.t.match(/^\[([ xX])\]\s+(.*)$/); return el('li', {}, tick && (tick[1] === ' ' ? '\u2610 ' : '\u2611 '), inline(tick ? tick[2] : x.t), x.rest.some((r) => r.trim()) && depth < 6 ? blocks(strip(x.rest).join('\n')).map((b) => draw(b, depth + 1)) : ''); }));
}

function draw(b, depth = 0) {
  if (b.kind === 'code') return el('pre', { tabIndex: 0 }, el('code', { textContent: b.code }));
  if (b.kind === 'head') return el(b.n < 3 ? 'h2' : 'h3', {}, inline(b.t));
  if (b.kind === 'rule') return el('hr');
  if (b.kind === 'quote') return el('blockquote', {}, depth < 6 ? blocks(b.t).map((x) => draw(x, depth + 1)) : b.t);
  if (b.kind === 'list') return list(b.rows, depth);
  if (b.kind === 'text') return el('p', {}, inline(b.t));
  const side = (i) => ({ style: /^:.*:$/.test(b.align[i] || '') ? 'text-align:center' : /:$/.test(b.align[i] || '') ? 'text-align:right' : null });
  return el('div', { className: 'wide-table', tabIndex: 0, role: 'group', 'aria-label': 'Table' }, el('table', {}, el('thead', {}, el('tr', {}, b.head.map((c, i) => el('th', { scope: 'col', ...side(i) }, inline(c))))), el('tbody', {}, b.body.map((r) => el('tr', {}, b.head.map((_, i) => el('td', side(i), inline(r[i] ?? ''))))))));
}

/** Draws Markdown into a box. Blocks that have not changed are left alone, so text can be selected while more arrives. */
export function markdown(box, text) {
  const next = blocks(text), had = box.raws || [];
  next.forEach((b, i) => { if (had[i] === b.raw && i < next.length - 1 && box.children[i]) return; const e = draw(b); if (box.children[i]) box.children[i].replaceWith(e); else box.append(e); });
  while (box.children.length > next.length) box.lastChild.remove();
  box.raws = next.map((b) => b.raw); return box;
}

/* ---------- things it offers to save ---------- */

const OFFER = /^[ \t]{0,3}```save[ \t]*\n[\s\S]*?(^[ \t]{0,3}```[ \t]*$|$(?![\s\S]))/gm, STARTING = /(^|\n)[ \t]{0,3}```(s(a(ve?)?)?)?$/;
/** The answer without the part meant for the card. While it is being written, a block that has only begun is left out too. */
const spoken = (text, writing) => { const t = text.replace(OFFER, ''); return (writing ? t.replace(STARTING, '') : t).trimEnd(); };
const LOOKS = { owed: 'coin', split: 'coin', paid: 'check', category: 'card', reminder: 'bell', time: 'bell', note: 'note', detail: 'user', event: 'cal', journal: 'doc', page: 'book', home: 'sun', draft: 'reply', email: 'reply', invite: 'cal', change: 'check', goal: 'trend', progress: 'trend', touch: 'user', budget: 'card', link: 'doc', alarm: 'bell', wake: 'sun', training: 'ring', play: 'music', playing: 'music' };
/** What it may offer, in the owner's words, for the options. */
const MAY = { owed: 'Who owes what', split: 'Split a payment', paid: 'Mark as paid back', category: 'File a payment', reminder: 'Add a reminder', change: 'Tick off or move a reminder', note: 'Note about a person', detail: 'Fact about a person', event: 'Something that happened', training: 'Log training', journal: 'Add to the journal', page: 'New note', draft: 'Draft a reply', email: 'Start an email', invite: 'Start a calendar event', goal: 'New goal', progress: 'Move a goal along', touch: 'Keep in touch', budget: 'Set a budget', link: 'Keep a link', alarm: 'Alarm on the iPhone', time: 'Change a time at home for one day', wake: 'Change the usual morning', home: 'Lights and things at home', play: 'Play music at home' };
const opened = (o) => (o.what === 'email' ? composeDialog({ ...o, account: o.account || undefined }) : planDialog({ ...o, at: new Date(o.at) }));

/** A card for what one answer offers. The words on it come from Sauron, which has checked who and what they are about. */
function offerCard(box, turn) {
  const show = ({ offers }) => {
    const act = (n, undo, on) => async () => { try { show(await api('ask/save', { turn, n, undo, on })); await settled(); box.scrollIntoView({ block: 'nearest' }); } catch (e) { await look(); throw e; } counts(); };
    const open = offers.filter((o) => !o.saved && !o.problem && !o.open && !o.choices && !o.live);
    box.replaceChildren(...offers.map((o) => { const to = o.person ? `/people/${o.person}` : o.to, row = el('div', { className: 'offer' + (o.saved ? ' saved' : '') }, el('span', { className: 'dot' }, icon(o.saved ? 'check' : LOOKS[o.kind] || 'note')),
      el('div', { className: 'g' }, el('strong', { textContent: o.title }), o.detail && el('span', { className: 'small soft odetail', textContent: o.detail }), o.problem && el('span', { className: 'small bad', textContent: o.problem })),
      o.saved ? el('span', { className: 'oacts' }, to && el('a', { className: 'button', href: to, textContent: 'Open' }), !o.fixed && el('button', { type: 'button', className: 'plain', textContent: o.kind === 'play' ? 'Play again' : 'Undo', 'aria-label': `${o.kind === 'play' ? 'Play again' : 'Undo'}: ${o.title}`, onclick: guard(act(o.n, true)) })) : o.open ? el('button', { type: 'button', className: 'main', textContent: o.open.what === 'email' ? 'Check and send' : 'Check and add', onclick: guard(() => opened(o.open)) }) : o.choices ? el('div', { className: 'owhere', role: 'group', 'aria-label': 'Where' }, o.choices.map((c) => el('button', { type: 'button', textContent: c.on, title: c.now ? `Playing ${c.now}` : '', 'aria-label': `${o.title} on ${c.on}`, onclick: guard(act(o.n, undefined, c.on)) }))) : !o.problem && !o.live && el('button', { type: 'button', className: open.length > 1 ? '' : 'main', textContent: o.verb || 'Save', 'aria-label': `${o.verb || 'Save'}: ${o.title}`, onclick: guard(act(o.n)) })); return o.live?.length ? player(o.live, row) : row; }),
      open.length > 1 ? el('div', { className: 'offerall' }, el('button', { type: 'button', className: 'main', textContent: `Save all ${open.length}`, onclick: guard(async () => { try { for (const o of open) await api('ask/save', { turn, n: o.n }); } finally { await look(); counts(); } }) })) : '');
    box.hidden = !offers.length;
  };
  const look = async () => show(await api(`ask/offers?turn=${turn}`));
  return look();
}

/* ---------- what it is doing, in plain words ---------- */

const PLACES = { message: 'your messages', email: 'your email', event: 'your calendar', meeting: 'your meetings', page: 'your browsing', file: 'your files', note: 'your notes', commit: 'your code', 'ai-chat': 'your AI chats', call: 'your calls', reminder: 'your reminders', contact: 'your contacts' };
const TABLES = [[/spending|money|budget|account|balance/, 'your money'], [/people|person/, 'the people you know'], [/health|workout|sleep/, 'your health'], [/app_usage|screen/, 'your screen time'], [/plays/, 'your music'], [/days/, 'your days']];
const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '');
function place({ name, input = {} }) {
  if (name === 'WebSearch') return 'the web'; if (name === 'life_weather') return 'the forecast';
  if (name === 'life_search') return PLACES[input.kind] || (['gmail', 'outlook', 'imap'].includes(input.source) ? 'your email' : input.source === 'calendar' ? 'your calendar' : input.source ? appName(input.source) : 'everything');
  if (name === 'life_day') return isDay(input.date) ? shortDay(input.date) : 'one day';
  if (name === 'life_sql') return TABLES.find(([re]) => re.test(input.query || ''))?.[1] || PLACES[(input.query || '').match(/kind\s*=\s*'([\w-]+)'/)?.[1]] || 'your records';
  return ['life_item', 'life_open', 'life_schema', 'life_status'].includes(name) ? null : 'your notes';
}
const doing = (t) => (t.name === 'WebSearch' ? `Searching the web${t.input?.query ? ` for "${t.input.query.slice(0, 60)}"` : ''}` : t.name === 'life_weather' ? `Checking the forecast${t.input?.place ? ` for ${t.input.place.slice(0, 60)}` : ''}` : t.name === 'life_search' ? `Searching ${place(t)}${t.input?.query ? ` for "${t.input.query.length > 50 ? t.input.query.slice(0, 48) + '...' : t.input.query}"` : ''}` : ['life_item', 'life_open'].includes(t.name) ? 'Reading one closely' : t.name === 'life_sql' ? `Going through ${place(t)}` : t.name === 'life_schema' || t.name === 'life_status' ? 'Checking what is here' : `Looking at ${place(t)}`);
/** Every search is shown in full, because its words left this app. */
function looked(list) { const some = [...new Set((list || []).map(place).filter(Boolean))], few = some.length > 4 ? [...some.slice(0, 3), `${some.length - 3} more`] : some; const searches = [...new Set((list || []).filter((t) => t.name === 'WebSearch' && t.input?.query).map((t) => `"${t.input.query}"`))];
  return few.length ? `Looked at ${few.length > 1 ? `${few.slice(0, -1).join(', ')} and ${few.at(-1)}` : few[0]}${searches.length ? `. Searched the web for ${searches.join(', ')}` : ''}` : ''; }

/* ---------- the page ---------- */

const DRAW = { menu: 'M4 7h16M4 12h16M4 17h10', plus: 'M12 5v14M5 12h14', up: 'M12 19V6M6 11l6-6 6 6', stop: 'M7 7h10v10H7z', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', again: 'M20 12a8 8 0 11-2.500-5.800M20 3v4h-4', pen: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3', bin: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', down: 'M12 5v13M6 13l6 6 6-6', link: 'M10 14l4-4M8 11l-2 2a3.500 3.500 0 005 5l2-2M16 13l2-2a3.500 3.500 0 00-5-5l-2 2' };
const pic = (name) => drawing(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${DRAW[name]}"/></svg>`);
const store = { get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private browsing */ } } };
const small = matchMedia('(max-width: 760px)');

async function* lines(res) {
  let rest = ''; const d = new TextDecoder(), rd = res.body.getReader();
  try { for (;;) { const { value, done } = await rd.read(); if (done) return; const all = (rest + d.decode(value, { stream: true })).split('\n'); rest = all.pop(); for (const l of all) if (l) yield JSON.parse(l); } } finally { rd.cancel().catch(() => {}); }
}

/** Where the assistant is. Saving tries it straight away. */
function connection(now, after) {
  const address = el('input', { type: 'url', required: true, value: now.address || '', placeholder: 'http://192.0.2.10:18790', autocomplete: 'off', spellcheck: false }), token = el('input', { type: 'password', required: !now.set, autocomplete: 'off', placeholder: now.set ? 'Leave empty to keep the one saved' : '' });
  return el('form', { onsubmit: guard(async () => { const r = await api('ask/settings', { address: address.value, token: token.value }); token.value = ''; after(r); say(r.connected ? 'Connected.' : r.problem); }) }, el('label', {}, 'Address', address), el('label', {}, 'Token', token),
    el('div', { className: 'actions' }, now.set && el('button', { type: 'button', className: 'danger', textContent: 'Disconnect', onclick: guard(async () => { after(await api('ask/settings', { off: true })); say('Disconnected. Your chats are still here.'); }) }), now.set && cancel(), el('button', { className: 'main', textContent: now.set ? 'Save' : 'Connect' })));
}

let starters = null, startersAt = 0;
export async function askPage() {
  if (Date.now() - startersAt > 6e5) { starters = null; startersAt = Date.now(); }
  const url = new URLSearchParams(location.search), asked = url.get('q'); let now = await api('ask'), chats = now.chats, current = null, job = null, mode = store.get('askModel') || 'quick', turn = 0, web = false; if (!store.get('askModel')) api('ask/options').then((o) => { mode = o.model; modes(); }, () => {});
  const reveal = !matchMedia('(prefers-reduced-motion: reduce)').matches, ends = new AbortController();

  /* the pieces that stay */
  const log = el('div', { className: 'asklog', role: 'log', 'aria-label': 'Chat', tabIndex: 0 }), chatlist = el('div', { className: 'asklist' }), notice = el('div', { className: 'asknote', role: 'status', hidden: true });
  const title = el('div', { className: 'asktitle' }), latest = el('button', { type: 'button', className: 'asklatest', 'aria-label': 'Go to the latest', title: 'Go to the latest', hidden: true, onclick: () => bottom(true) }, pic('down'));
  const box = el('textarea', { rows: 1, maxLength: 15_000, placeholder: 'Ask anything about your life', 'aria-label': 'Your question', enterKeyHint: 'send' });
  const go = el('button', { className: 'main asksend', 'aria-label': 'Send', title: 'Send' }, pic('up'));
  const pick = el('div', { className: 'askmode', role: 'group', 'aria-label': 'How hard to think' }), find = el('input', { type: 'search', placeholder: 'Search chats', 'aria-label': 'Search chats' });
  const fresh = () => el('button', { type: 'button', className: 'asknew', onclick: () => { begin(); shut(); } }, pic('plus'), 'New chat');
  const side = el('aside', { className: 'panel askside', id: 'askside', 'aria-label': 'Past chats' }, fresh(), find, chatlist, el('button', { type: 'button', className: 'plain askconn', onclick: () => { ask('Your assistant', el('p', { className: 'soft', textContent: 'Claude Code, on a machine of yours that is always on. It can read Sauron and nothing else.' }), connection(now, (r) => { $('dialog').close(); status(r); })); } }, pic('link'), 'Connection')); side.insertBefore(el('button', { type: 'button', className: 'plain askconn askopts', onclick: guard(optionsDialog) }, pic('menu'), 'Options'), side.lastChild);
  const drawer = el('button', { type: 'button', className: 'askdrawer', 'aria-label': 'Past chats', title: 'Past chats', 'aria-controls': 'askside', 'aria-expanded': 'false', onclick: () => (side.classList.contains('shown') ? shut() : show()) }, pic('menu')), shade = el('div', { className: 'askshade', onclick: () => shut() });
  const form = el('form', { className: 'askform', onsubmit: (ev) => { ev.preventDefault(); if (job) stop(); else send(box.value); } }, box, el('div', { className: 'askunder' }, pick, go));
  const root = el('div', { className: 'askpage' }, side, shade, el('section', { className: 'panel askmain', 'aria-label': 'Chat' }, el('div', { className: 'askhead' }, drawer, title), el('div', { className: 'askmid' }, log, latest), notice, form));
  const here = () => root.isConnected;

  const show = () => { side.classList.add('shown'); shade.classList.add('shown'); drawer.setAttribute('aria-expanded', 'true'); side.querySelector('button').focus(); };
  const shut = () => { if (!side.classList.contains('shown')) return; side.classList.remove('shown'); shade.classList.remove('shown'); drawer.setAttribute('aria-expanded', 'false'); if (small.matches && side.contains(document.activeElement)) drawer.focus(); };
  const grow = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px`; };
  const keep = () => store.set('askDraft', box.value.trim() ? box.value : '');
  const near = () => log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  const bottom = (smooth) => { log.scrollTo({ top: log.scrollHeight, behavior: smooth && reveal ? 'smooth' : 'instant' }); };
  const busy = (on) => { go.replaceChildren(pic(on ? 'stop' : 'up')); go.setAttribute('aria-label', on ? 'Stop' : 'Send'); go.title = on ? 'Stop' : 'Send'; go.classList.toggle('on', on); log.setAttribute('aria-busy', String(on)); };

  pick.append(...[['fast', 'Fast', 'Haiku. Quickest, for simple things'], ['quick', 'Normal', 'Sonnet. For most things'], ['deeper', 'Deeper', 'Opus. Slower, for harder questions']].map(([k, t, about]) => el('button', { type: 'button', textContent: t, title: about, value: k, onclick: () => { mode = k; store.set('askModel', k); modes(); } })));
  /** About them, how long answers are, questions to keep at hand, and what it may offer. */
  async function optionsDialog() {
    const o = await api('ask/options'), about = el('textarea', { value: o.about, rows: 5, maxLength: 4000, placeholder: 'I am learning to wing foil. Use 24-hour times. Be blunt.' }), length = el('select', {}, options([['short', 'Short'], ['normal', 'Normal'], ['long', 'Full']], o.length)), model = el('select', {}, options([['fast', 'Fast'], ['quick', 'Normal'], ['deeper', 'Deeper']], o.model)), starters = el('textarea', { value: o.starters.join('\n'), rows: 4, placeholder: 'One question on each line' }), web = el('input', { type: 'checkbox', checked: !o.off.includes('web') }), may = o.kinds.filter((k) => k !== 'web').map((k) => [k, el('input', { type: 'checkbox', checked: !o.off.includes(k) })]);
    ask('Options for Ask', el('form', { onsubmit: guard(async () => { const r = await api('ask/options', { about: about.value, length: length.value, model: model.value, starters: starters.value.split('\n'), off: [...may, ['web', web]].filter(([, b]) => !b.checked).map(([k]) => k) }); mode = r.model; store.set('askModel', r.model); modes(); starters_(); $('dialog').close(); say('Saved.'); }) }, el('label', {}, 'What it should know about you, and how to answer', about), el('div', { className: 'half' }, el('label', {}, 'Answers', length), el('label', {}, 'Start with', model)), el('label', {}, 'Your own questions, shown on a new chat', starters),
      el('fieldset', { className: 'askmay' }, el('legend', { textContent: 'The web' }), el('p', { className: 'small soft', textContent: 'The words of a search go to a search engine. It is told to keep private things out of them, and you can see each one under the answer.' }), el('div', {}, el('label', { className: 'ag-tick' }, web, 'Search the web in chats about my life'))),
      el('fieldset', { className: 'askmay' }, el('legend', { textContent: 'What it may offer to do' }), el('p', { className: 'small soft', textContent: 'It only offers. Nothing happens until you tap.' }), el('div', {}, may.map(([k, b]) => el('label', { className: 'ag-tick' }, b, MAY[k] || k)))), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Save' }))));
  }
  const starters_ = () => { starters = null; if (!current && !job) empty(); };
  const modes = () => { for (const b of pick.children) b.setAttribute('aria-pressed', String(b.value === mode)); };

  /** Says when the assistant cannot be reached, without getting in the way of what is being typed. */
  function status(s) {
    if (s) now = { ...now, address: undefined, problem: undefined, ...s };
    const off = now.set && now.connected === false; notice.hidden = !off; side.querySelector('.askconn').hidden = !now.set;
    if (off) notice.replaceChildren(el('span', { textContent: now.problem }), el('button', { type: 'button', textContent: 'Try again', onclick: guard(async () => { status(await api('ask?check=1')); if (now.connected) say('It is answering again.'); }) }));
    if (!current && !job) empty();
  }

  function rows(some = chats, searching) {
    const today = midnight(Date.now()), group = (c) => { const n = Math.round((today - midnight(c.at)) / 864e5); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 8 ? 'Last 7 days' : new Date(c.at).getFullYear() === new Date().getFullYear() ? fmt({ month: 'long' }).format(new Date(c.at)) : fmt({ month: 'long', year: 'numeric' }).format(new Date(c.at)); };
    let was = null; const out = [];
    for (const c of some) {
      const g = searching ? null : group(c); if (g && g !== was) out.push(el('h3', { textContent: was = g }));
      out.push(el('a', { href: `/ask?chat=${c.id}`, ...(c.id === current?.id && { 'aria-current': 'page' }), onclick: (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); shut(); open(c.id, true); } }, el('span', { className: 'cut', textContent: c.title }), c.snippet && el('span', { className: 'small soft asksnip' }, marked(c.snippet)), c.writing && el('span', { className: 'askdot', role: 'img', 'aria-label': 'Answering' })));
    }
    chatlist.replaceChildren(...(out.length ? out : [el('p', { className: 'small soft', textContent: searching ? 'Nothing found.' : 'Your chats will be kept here.' })]));
  }
  const relist = async () => { if (!here()) return; const q = find.value.trim(), r = await api(q ? `ask/search?q=${encodeURIComponent(q)}` : 'ask?only=chats').catch(() => null); if (!r || !here() || q !== find.value.trim()) return; if (!q) chats = r.chats; rows(r.chats, !!q); };

  function heading() {
    document.title = `${current?.title || 'Ask'}, Sauron`;
    title.replaceChildren(...(current?.id ? [el('h1', { className: 'cut', textContent: current.title }), ...(current.web ? [el('span', { className: 'tag', textContent: 'Web' })] : []), el('button', { type: 'button', 'aria-label': 'Rename', title: 'Rename', onclick: rename }, pic('pen')), el('button', { type: 'button', 'aria-label': 'Delete', title: 'Delete', onclick: guard(remove) }, pic('bin'))] : [el('h1', { textContent: 'Ask' })]), ...(small.matches && (current || job) ? [el('button', { type: 'button', 'aria-label': 'New chat', title: 'New chat', onclick: () => begin() }, pic('plus'))] : []));
  }
  function rename() {
    const f = el('input', { value: current.title, required: true, maxLength: 120, autocomplete: 'off' }), c = current;
    ask('Rename this chat', el('form', { onsubmit: guard(async () => { const { id } = await api('ask/rename', { id: c.id, title: f.value }); $('dialog').close(); const again = async () => { const x = await api(`ask/chat?id=${c.id}`); c.title = x.title; if (current === c) heading(); await relist(); }; await again(); say('Renamed.', undoing(id, again)); }) }, el('label', {}, 'Name', f), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Save' })))); f.select();
  }
  async function remove() { const c = current, { id } = await api('ask/delete', { id: c.id }); begin(); await relist(); say('Chat deleted.', undoing(id, async () => { await relist(); if (here() && !current && !job) await open(c.id, true); })); }

  /** A new chat: something to start from, or how to connect. */
  function empty() {
    if (!now.set) return log.replaceChildren(el('div', { className: 'askempty connect' }, el('h2', { textContent: 'Connect your assistant' }), el('p', { className: 'soft', textContent: 'Ask is not set up yet. It uses Claude Code on a machine of yours that is always on. Run agent/ask-install.sh there, then put in the address and token it gives you.' }), connection(now, status)));
    const kind = (on, t, about) => el('button', { type: 'button', 'aria-pressed': String(web === on), title: about, textContent: t, onclick: () => { web = on; box.placeholder = on ? 'Ask the web' : 'Ask anything about your life'; empty(); box.focus(); } });
    log.replaceChildren(el('div', { className: 'askempty' }, el('h2', { textContent: 'What do you want to know?' }), el('div', { className: 'askmode askkind', role: 'group', 'aria-label': 'Where to look' }, kind(false, 'My life', 'Everything in Sauron, and the web when that helps.'), kind(true, 'The web', 'Searches the web. It cannot see anything of yours.')), web ? el('p', { className: 'soft small', textContent: 'This chat can search the web, and sees nothing of yours. That keeps your records out of searches.' }) : el('div', { className: 'askstart' }, [...(starters || []).slice(0, 4).map((q) => el('button', { type: 'button', textContent: q, onclick: () => send(q) })), el('button', { type: 'button', textContent: 'What can you answer instantly?', onclick: () => send('phrases') })])));
    if (!starters) api('ask/starters').then((r) => { starters = r.starters; if (here() && !current && !job && now.set) empty(); }, () => {});
  }

  /* ---------- turns ---------- */

  const dayLine = (at) => el('p', { className: 'askday', textContent: fmt({ weekday: 'short', day: 'numeric', month: 'short', ...(new Date(at).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }).format(new Date(at)) });
  const mine = (text) => el('div', { className: 'askme' }, el('span', { className: 'hear', textContent: 'You asked: ' }), text);
  /** One answer. set() draws it again as it changes. */
  function answer(t) {
    const status = el('p', { className: 'askdoing small soft' }), text = el('div', { className: 'askmd' }), tools = el('div', { className: 'askdo' }), card = el('div', { className: 'offers', hidden: true }), e = el('div', { className: 'askit' }, status, text, card, tools); let carded = false;
    const a = { e, t, last: false, shown: t.text.length, set() {
      const writing = a.t.state === 'writing', on = a.t.looked.at(-1), told = writing ? (on && !a.fed ? doing(on) : a.t.text ? '' : 'Thinking') : looked(a.t.looked);
      if (status.textContent !== told) status.textContent = told; status.hidden = !told; status.classList.toggle('on', writing); e.classList.toggle('writing', writing);
      markdown(text, spoken(a.t.text.slice(0, a.shown), writing));
      if (writing && a.fed && a.t.text.slice(0, a.shown).search(OFFER) >= 0) { status.textContent = 'Getting that ready to save'; status.hidden = false; }
      if (writing) return tools.replaceChildren();
      if (!carded && a.t.id && a.t.text.search(OFFER) >= 0) { carded = true; const stick = near(); offerCard(card, a.t.id).then(async () => { if (stick) bottom(); await settled(); if (stick) bottom(); }, (err) => { carded = false; say(err.message); }); }
      const why = a.t.state === 'failed' ? a.t.error || 'Something went wrong while answering.' : a.t.state === 'stopped' ? 'Stopped.' : '', b = (icon, name, fn) => el('button', { type: 'button', 'aria-label': name, title: name, onclick: guard(fn) }, pic(icon));
      tools.replaceChildren(...[why && el('span', { className: a.t.state === 'failed' ? 'bad' : 'small soft', textContent: why }), a.t.text && b('copy', 'Copy', async () => { await toClipboard(spoken(a.t.text)); say('Copied.'); }), a.last && b('again', a.t.model === 'instant' ? 'Ask Claude instead' : 'Ask again', () => again()), a.t.at && el('span', { className: 'small soft asktime', textContent: `${{ deeper: 'Deeper, ', fast: 'Fast, ', instant: 'Instant, ' }[a.t.model] || ''}${timeText(a.t.at)}` })].filter(Boolean));
    } };
    a.set(); return a;
  }
  let shown = [];
  function fill() {
    const out = []; let day = midnight(Date.now()); shown = [];
    for (const t of current.turns) { const d = midnight(t.at || Date.now()); if (d !== day) { out.push(dayLine(t.at)); day = d; } if (t.role === 'me') out.push(mine(t.text)); else { const a = answer(t); shown.push(a); out.push(a.e); } }
    if (shown.length) { shown.at(-1).last = true; shown.at(-1).set(); }
    log.replaceChildren(...out); latest.hidden = true;
  }

  function begin(quiet) { web = false; box.placeholder = 'Ask anything about your life'; turn++; job = null; current = null; shown = []; busy(false); heading(); rows(); empty(); latest.hidden = true; if (!quiet) { history.pushState(null, '', '/ask'); if (!small.matches) box.focus(); } }

  async function open(id, push) {
    const mineTurn = ++turn; job = null; busy(false);
    if (push) { history.pushState(null, '', `/ask?chat=${id}`); current = { id, title: chats.find((c) => c.id === id)?.title || '', turns: [] }; heading(); if (!find.value) rows(); log.replaceChildren(el('p', { className: 'askdoing on small soft', textContent: 'Opening' })); }
    try { const c = await api(`ask/chat?id=${id}`); if (mineTurn !== turn) return; current = c; } catch (e) { if (mineTurn === turn) { begin(true); history.replaceState(null, '', '/ask'); say(e.message); } return; }
    heading(); if (!find.value) rows(); fill(); requestAnimationFrame(() => bottom());
    if (current.turns.at(-1)?.state === 'writing') { const a = shown.at(-1); watch(a, () => fetch(`/api/ask/follow?chat=${id}`), true); }
  }

  /** Reads an answer as it arrives, and lets it out a few words at a time so it reads smoothly. */
  async function watch(a, start, joining) {
    const me = job = { a }; const mineTurn = turn; let ended = false, frame = 0, kept = joining; busy(true);
    const step = () => { frame = 0; if (mineTurn !== turn) return; const left = a.t.text.length - a.shown; if (left > 0) { let to = reveal ? a.shown + Math.max(2, Math.ceil(left / 14)) : a.t.text.length; const gap = a.t.text.slice(to).search(/\s/); to = gap < 0 || gap > 30 ? to : to + gap; a.shown = Math.min(a.t.text.length, to); const stick = near(); a.set(); if (stick) bottom(); } if (a.shown < a.t.text.length) next(); else if (ended) finish(); };
    const next = () => { frame ||= document.hidden ? setTimeout(step, 100) : requestAnimationFrame(step); };
    const finish = () => { a.t.state = ended.type === 'error' ? 'failed' : ended.state || 'done'; a.t.error = ended.error; a.t.at ||= new Date().toISOString(); a.last = true; if (job === me) { job = null; busy(false); } const stick = near(); a.set(); if (stick) bottom(); relist(); };
    try {
      const res = await start();
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'That did not work.'), { refused: true, status: res.status }); }
      for await (const e of lines(res)) {
        if (!here() || mineTurn !== turn) return; // it goes on being written, and is there on the next visit
        if (e.type === 'chat') { a.t.id = e.answer; current.id = e.chat; current.title = e.title; history.replaceState(null, '', `/ask?chat=${e.chat}`); heading(); relist(); if (e.instant) a.t.model = 'instant'; else if (now.connected !== true) status({ connected: true }); if (me.stopping) stop(); }
        else if (e.type === 'text') { if (kept) { kept = false; a.t.text = ''; a.shown = Math.min(a.shown, e.text.length); } a.t.text += e.text; a.fed = true; next(); }
        else if (e.type === 'tool') { const i = a.t.looked.findIndex((x) => x.id === e.id); if (i < 0) a.t.looked.push(e); else a.t.looked[i] = e; a.fed = false; const stick = near(); a.set(); if (stick) bottom(); }
        else if (e.type === 'done' || e.type === 'error') ended = e;
      }
      if (!ended) throw new Error('cut');
      if (joining && !a.fed && ended.type === 'done') return open(current.id); // it finished just before this joined
      if (a.shown >= a.t.text.length) finish(); else next();
    } catch (e) {
      if (!here() || mineTurn !== turn) return;
      if (e.refused || !current?.id) throw Object.assign(e, { refused: true });
      a.t.looked = []; if (!joining) say('The connection dropped. Picking it up again.'); setTimeout(() => { if (here() && mineTurn === turn) open(current.id); }, 1500);
    }
  }

  async function post(body, a) {
    try { await watch(a, () => fetch('/api/ask/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })); return true; } catch (e) {
      job = null; busy(false); const s = e.status ? e.message : 'Sauron is not answering. Check your connection.'; if (e.status === 401) { location.reload(); return false; }
      if (e.status === 502) status({ connected: false, problem: e.message }); else say(s); return false;
    }
  }

  async function send(raw) {
    const text = raw.trim(); if (!text || job) return;
    if (!now.set) { say('Connect your assistant first. What you typed is kept.'); if (raw !== box.value) { box.value = raw; grow(); keep(); } return; }
    const was = current ? { ...current, turns: current.turns.slice() } : null, typed = box.value, before = shown.at(-1);
    if (!current) { current = { id: null, title: 'New chat', turns: [], web }; log.replaceChildren(); }
    if (before) { before.last = false; before.set(); }
    const t = { role: 'it', text: '', state: 'writing', looked: [], model: mode }, a = answer(t), q = mine(text); current.turns.push({ role: 'me', text }, t); log.append(q, a.e); shown.push(a); box.value = ''; grow(); keep(); bottom();
    const mineTurn = turn;
    if (await post({ chat: current.id || undefined, text, model: mode, web: !current.id && web ? true : undefined }, a) || mineTurn !== turn) return;
    // Nothing was kept, so put everything back as it was.
    current = was; shown.pop(); q.remove(); a.e.remove(); if (before) { before.last = true; before.set(); } if (!was) empty(); heading(); box.value = typed.trim() ? typed : text; grow(); keep(); box.focus();
  }

  async function again() {
    if (job || !current?.id) return; const old = shown.at(-1), t = { role: 'it', text: '', state: 'writing', looked: [], model: mode }, a = answer(t), c = current, mineTurn = turn;
    old.e.replaceWith(a.e); shown[shown.length - 1] = a; a.e.scrollIntoView({ block: 'nearest' });
    if (!await post({ chat: c.id, again: true, model: mode }, a) && mineTurn === turn) { a.e.replaceWith(old.e); shown[shown.length - 1] = old; }
    else if (mineTurn === turn && t.state === 'failed' && !t.text) { const why = t.error; await open(c.id); say(why); } // the old answer is still there
  }

  function stop() { if (!job) return; if (!current?.id) { job.stopping = true; return; } go.disabled = true; api('ask/stop', { chat: current.id }).catch((e) => say(e.message)).finally(() => { go.disabled = false; }); }

  /* ---------- keys, and things that change around it ---------- */

  box.addEventListener('input', () => { grow(); keep(); });
  box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); if (!job) send(box.value); } });
  go.addEventListener('pointerdown', (ev) => ev.preventDefault()); // the keyboard on a phone stays up
  log.addEventListener('scroll', () => { latest.hidden = near(); }, { passive: true });
  let typing; find.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(relist, 180); });
  const on = (what, name, fn) => what.addEventListener(name, (ev) => { if (ends.signal.aborted) return; if (root.parentNode === null && root.dataset.was) return ends.abort(); fn(ev); }, { signal: ends.signal });
  on(document, 'keydown', (ev) => { if (ev.key === 'Escape' && !$('dialog').open) { if (side.classList.contains('shown')) shut(); else if (job && root.contains(document.activeElement)) stop(); } });
  on(document, 'visibilitychange', async () => { if (document.hidden || !here()) return; relist(); if (current?.id && !job) { const c = await api(`ask/chat?id=${current.id}`).catch(() => null); if (c && c.id === current?.id && !job && (c.turns.length !== current.turns.length || c.turns.at(-1)?.state === 'writing')) open(c.id); } });
  on(small, 'change', () => { shut(); heading(); });
  // A phone's keyboard covers the page instead of shrinking it, so the page is made to fit what is left.
  const fit = () => { const v = visualViewport, up = small.matches && here() && document.activeElement === box && v.height < innerHeight - 120; document.body.classList.toggle('asktyping', up); if (up) { const stick = near(); root.style.setProperty('--h', `${v.height}px`); scrollTo(0, 0); if (stick) bottom(); } else root.style.removeProperty('--h'); };
  if (window.visualViewport) on(visualViewport, 'resize', fit); new MutationObserver((_, o) => { if (here()) root.dataset.was = '1'; else if (root.dataset.was) { o.disconnect(); ends.abort(); document.body.classList.remove('asktyping'); } }).observe(page, { childList: true });

  modes(); heading(); rows(); status(); box.value = asked ?? store.get('askDraft');
  const id = Number(url.get('chat')); if (id > 0) open(id); else empty();
  setTimeout(() => { if (!here()) return; grow(); if (id > 0) bottom(); if (asked || (!small.matches && now.set)) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } });
  if (now.set) api('ask?check=1').then((r) => { if (here() && !job) status({ set: r.set, address: r.address, connected: r.connected, problem: r.problem }); }, () => {});
  return [root];
}
