import { counts, signIn } from './app.js';

export const $ = (id) => document.getElementById(id);

/** Everything is placed as text, never as HTML, because much of it was written by other people. */
export const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null) { if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(3).filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};

export const page = $('page');

/** The server says which version it is with every answer. Once that is a newer one than these pages came from, the next page is loaded afresh. */
let version; export let outdated = false;
export async function api(path, body) {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const v = r.headers.get('x-version'); if (v) { version ??= v; outdated = v !== version; }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { signIn(); throw new Error('Sign in first.'); }
  if (!r.ok) throw new Error(j.error || 'That did not work.');
  return j;
}

export let toastTimer;

const toast = document.getElementById('toast');
/** Inside an open window when there is one, because everything behind it is out of reach. */
const seat = () => { const d = document.getElementById('dialog'), home = d.open ? d : document.body; if (toast.parentNode !== home) home.append(toast); };
document.getElementById('dialog').addEventListener('close', seat);
export function say(message, undo) {
  seat(); toast.replaceChildren(el('span', { textContent: message }), undo ? el('button', { textContent: 'Undo', onclick: undo }) : '');
  toast.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, undo ? 9000 : 5000);
}

export const guard = (fn) => async (ev) => { ev?.preventDefault?.(); const b = ev?.submitter || ev?.currentTarget; if (b?.tagName === 'BUTTON') b.disabled = true; try { await fn(ev); } catch (e) { say(e.message); } finally { if (b?.tagName === 'BUTTON') b.disabled = false; } };

export const plural = (n, one, many = one + 's') => `${Number(n).toLocaleString()} ${n === 1 ? one : many}`;

export const fmt = (o) => new Intl.DateTimeFormat(undefined, o);

export const dayText = (d) => fmt({ day: 'numeric', month: 'short' }).format(new Date(d)), timeText = (d) => fmt({ hour: 'numeric', minute: '2-digit' }).format(new Date(d));

export const fullDay = (d) => fmt({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(d));

export const midnight = (d) => new Date(d).setHours(0, 0, 0, 0);

export function ago(d) {
  if (!d) return 'Never';
  const n = Math.round((midnight(Date.now()) - midnight(d)) / 86_400_000);
  if (n <= 0) return 'Today'; if (n === 1) return 'Yesterday'; if (n < 14) return `${n} days ago`; if (n < 60) return `${Math.round(n / 7)} weeks ago`; if (n < 730) return `${Math.round(n / 30.4)} months ago`;
  return `${Math.round(n / 365.25)} years ago`;
}

export function birthdayText(b) {
  const [, y, m, d] = b.match(/^(\d{4}|-)-(\d\d)-(\d\d)$/) || []; if (!m) return b;
  const text = fmt({ day: 'numeric', month: 'long' }).format(new Date(2024, m - 1, d)); if (y === '-') return text;
  const now = new Date(), age = now.getFullYear() - y - (now < new Date(now.getFullYear(), m - 1, d) ? 1 : 0); return `${text} ${y} (${age})`;
}

export const APPS = { imessage: 'iMessage', whatsapp: 'WhatsApp', instagram: 'Instagram', linkedin: 'LinkedIn', slack: 'Slack', discord: 'Discord', gmail: 'Email', granola: 'Granola', calendar: 'Calendar', calls: 'Phone', messenger: 'Messenger', telegram: 'Telegram', 'personal-os': 'Personal OS' };

export const appName = (s) => APPS[s] || String(s || '').replace(/^./, (c) => c.toUpperCase());

export function addressText(key) { const [, kind, rest] = key.match(/^(\w+):(.*)$/s); return kind === 'chat' ? `${appName(rest.split(':')[0])} chat` : rest; }

/** Which picture stands for each person, by id. Everyone else has their initials, and so does a picture that does not load. */
let pictures = {};
const dress = (f) => { const of = pictures[f.dataset.person], had = f.querySelector('img'); if (had?.dataset.of === of) return; had?.remove(); if (!of) return; const i = el('img', { alt: '', decoding: 'async', onerror: () => i.remove() }); i.dataset.of = of; i.src = `/api/face?of=${of}`; f.append(i); };
export const faceOf = (id) => pictures[id];
export const loadFaces = async () => { pictures = await api('faces/who'); for (const f of document.querySelectorAll('.face[data-person]')) dress(f); };

export function face(name, big, id) {
  const initials = String(name || '?').replace(/[^\p{L}\p{N}\s+]/gu, '').trim().split(/\s+/).filter(Boolean); let h = 0; for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) % 360;
  const f = el('span', { className: 'face' + (big ? ' big' : ''), textContent: ([...(initials[0] || '?')][0] + (initials.length > 1 ? [...initials.at(-1)][0] : '')).toUpperCase(), 'aria-hidden': 'true' }); f.style.setProperty('--h', h); if (id) { f.dataset.person = id; dress(f); } return f;
}

export const starred = (p) => p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' });

export const icon = (name) => drawing(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`);

export const options = (rows, value) => rows.map(([v, t]) => el('option', { value: v, textContent: t, selected: String(v) === String(value) }));

export function ask(title, ...kids) { const d = $('dialog'); if (d.contains(toast)) document.body.append(toast); d.replaceChildren(el('h2', { textContent: title }), ...kids.flat(3).filter(Boolean)); if (!d.open) d.showModal(); if (!toast.hidden) seat(); return d; }

export const cancel = (t = 'Cancel') => el('button', { type: 'button', textContent: t, onclick: () => $('dialog').close() });

/** The server marks matches with ** so nothing has to be placed as HTML. */
export const marked = (text) => String(text).split('**').map((part, i) => (i % 2 ? el('mark', { textContent: part }) : part));

/** The clipboard API needs https, which this app does not have on a private network, so fall back to the old way. */
export async function toClipboard(text, html) {
  // With html, pasting into a document keeps the headings and lists, and pasting into plain text still gives the words.
  if (html) { const put = (ev) => { ev.preventDefault(); ev.clipboardData.setData('text/plain', text); ev.clipboardData.setData('text/html', html); }; document.addEventListener('copy', put, { once: true, capture: true }); try { if (document.execCommand('copy')) return; } finally { document.removeEventListener('copy', put, { capture: true }); } }
  if (navigator.clipboard && isSecureContext) return navigator.clipboard.writeText(text);
  const t = el('textarea', { value: text, readOnly: true, style: 'position:fixed;left:-9999px' }), home = $('dialog').open ? $('dialog') : document.body;
  home.append(t); t.focus(); t.select(); const ok = document.execCommand('copy'); t.remove(); if (!ok) throw new Error('The browser would not copy. Use Download instead.');
}

export const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const dayFrom = (day, n) => { const d = dateOf(day); d.setDate(d.getDate() + n); return isoDay(d); };

/** Apple Reminders gets the change from the Mac, so undo stops working for the few seconds it is on its way. */
export const undoing = (id, again) => guard(async () => { await api('undo', { id }); await again(); counts(); say('Undone.'); });

/** Drawings are made from our own numbers. Nothing anyone else wrote may go in here. */
export const drawing = (markup) => { const t = document.createElement('template'); t.innerHTML = markup; return t.content.firstElementChild; };

export const ICON = { home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', tray: 'M4 13l2.500-8h11L20 13v6H4zM4 13h5l1 2.500h4l1-2.500h5', dots: 'M5 12h.01M12 12h.01M19 12h.01', alarm: 'M12 20a7 7 0 100-14 7 7 0 000 14zM12 9.500V13l2.500 1.500M4.500 7L7 4.500M19.500 7L17 4.500', gym: 'M7 7v10M17 7v10M4 9.500v5M20 9.500v5M7 12h10', run: 'M14.500 5.500a1.500 1.500 0 100-3 1.500 1.500 0 000 3zM8 9.500l4-2 3 2.500 3 1M12 7.500l-1.500 5.500 3.500 3-1 5M10.500 13L8 16.500H4.500', bike: 'M6 18.500a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM18 18.500a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM6 15l4-7h5l3 7M10 8l3 7h-7M14 5.500h2', foil: 'M5 4c6 0 11 3.500 12 9L5 9zM10 11v6M4 17h15l-2 2H6z', sail: 'M12 3v13M12 4c4 3 6 7 6 10h-6M12 6c-3 3-5 5.500-5.500 8H12M4 17.500h16L18 21H6z', swim: 'M3 17c2-1.500 4-1.500 6 0s4 1.500 6 0 4-1.500 6 0M5 13l5-4 3.500 4M16.500 9a1.500 1.500 0 100-3 1.500 1.500 0 000 3z', walk: 'M13 5.500a1.500 1.500 0 100-3 1.500 1.500 0 000 3zM12 8l-1 6 3 3 1 4M11 14l-2.500 7M12 8l-3.500 2v3M12 8l2 3 3 1', plane: 'M10.500 13.500L3 11l1-1.500 8 .5 4.500-5c1-1 3-1 3.500-.5s.5 2.500-.5 3.500l-5 4.500.5 8-1.500 1z', saved: 'M6 4h12v16l-6-4.500L6 20z', link: 'M10 14a4 4 0 005.700 0l3-3A4 4 0 0013 5.300l-1 1M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1', face: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 10h.01M15 10h.01M8.500 14.500c2 2 5 2 7 0', touch: 'M12 20C5 15.500 3.500 12 3.500 9a4.300 4.300 0 018.500-1 4.300 4.300 0 018.500 1c0 3-1.500 6.500-8.500 11z', play: 'M8 5l11 7-11 7z', pause: 'M7 5h3v14H7zM14 5h3v14h-3z', next: 'M5 5.500l9 6.500-9 6.500zM17 5.500h2v13h-2z', back: 'M19 5.500l-9 6.500 9 6.500zM5 5.500h2v13H5z', loud: 'M4 9.500h3.500L12 5.500v13l-4.500-4H4zM15.500 9a4 4 0 010 6M18 6.500a8 8 0 010 11', mute: 'M4 9.500h3.500L12 5.500v13l-4.500-4H4zM16 9.500l5 5M21 9.500l-5 5', music: 'M9 18V5l11-2v13M6.500 20.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM17.500 18.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z', sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.500a3.500 3.500 0 100-7 3.500 3.500 0 000 7z', reply: 'M10 8V4l-7 7 7 7v-4c5 0 8 1.500 11 5-1-7-5-11-11-11z', cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5', ring: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8z', moon: 'M20 14.500A8.500 8.500 0 019.500 4 8.500 8.500 0 1020 14.500z', card: 'M3 6h18v12H3zM3 10h18M7 15h3', wave: 'M4 5h16v11H9l-5 4z', year: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4z', screen: 'M3 5h18v11H3zM9 20h6M12 16v4', sum: 'M5 20V11M12 20V4M19 20v-6', doc: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5', spark: 'M12 3l2.500 6.500L21 12l-6.500 2.500L12 21l-2.500-6.500L3 12l6.500-2.500z', user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c.5-4.500 3.500-7 8-7s7.500 2.500 8 7', users: 'M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM2.500 20c.5-4 3-6 6.500-6s6 2 6.500 6M16 4.500a3.500 3.500 0 010 6.300M18 14.500c2 .8 3.200 2.700 3.500 5.500', note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8 9h8M8 13h4', bell: 'M6 17V11a6 6 0 0112 0v6l2 1H4zM10 21h4', gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2 0-5-.5-5-2.500S10 2 12 7c2-5 5-4.500 5-2.500S14 7 12 7z', trend: 'M3 17l6-6 4 4 8-9M15 6h6v6', safe: 'M4 5h16v14H4zM12 15.500a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM12 8.500V7M7 19v2M17 19v2', coin: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v10M15 9.500c-.5-1-1.500-1.500-3-1.500-1.800 0-3 .8-3 2s1 1.700 3 2 3 .8 3 2-1.200 2-3 2c-1.500 0-2.500-.5-3-1.500', find: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5', set: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 9.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM8 19.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z', book: 'M6 3h12v18H6zM9 8h6M9 12h6M6 3v18', send: 'M12 19V5M6 11l6-6 6 6', check: 'M5 12.500l4.500 4.500L19 7.500', cross: 'M6 6l12 12M18 6L6 18', again: 'M20 12a8 8 0 11-2.500-5.800M20 3v4h-4' };

/** opens is where a tap anywhere on the card goes, unless it lands on something that does its own thing. */
export const opens = (c, href, go) => { const h = c.querySelector('h2'), words = [...h.childNodes].find((x) => x.nodeType === 3), a = el('a', { href: typeof href === 'function' ? href() : href, className: 'ctitle' }, words.textContent); words.replaceWith(a); c.classList.add('opens'); c.addEventListener('click', (ev) => { if (!ev.target.closest('a, button, input, select, summary') && !String(getSelection())) go(typeof href === 'function' ? href() : a.getAttribute('href')); }); return c; };

export const card = (n, size, icon, title, end, ...kids) => { const c = el('section', { className: `glass card ${size}` }, el('h2', {}, drawing(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[icon]}"/></svg>`), title, end && (end.nodeType ? end : el('span', { className: 'end', textContent: end }))), kids); c.style.setProperty('--n', n); return c; };

export const dateOf = (day) => { const [y, m, d] = day.split('-'); return new Date(y, m - 1, d); };

export const hm = (minutes) => { const m = Math.round(minutes); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

export const shortDate = (day) => fmt({ day: 'numeric', month: 'short' }).format(dateOf(day));

export const shortDay = (day) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(dateOf(day));

/**
 * A button with the less common things behind it, so a row shows only what is done most. items is a list, or what makes one, of [words, what to do or an address, { danger }]. Empty ones are left out.
 * It is a popover, so a press anywhere else closes it, and so does Escape.
 */
export function menu(label, items, button) {
  const b = button || el('button', { type: 'button', className: 'dotmenu' }, icon('dots')); b.setAttribute('aria-label', label); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); let shut = 0;
  b.onclick = (ev) => {
    ev.stopPropagation(); if (Date.now() - shut < 250) return; const list = el('div', { className: 'menu', role: 'menu', 'aria-label': label, popover: 'auto' }), close = () => list.hidePopover();
    list.append(...(typeof items === 'function' ? items() : items).filter(Boolean).map(([t, to, more = {}]) => (typeof to === 'string' ? el('a', { role: 'menuitem', tabIndex: -1, href: to, textContent: t, ...(/^(https?|mailto|tel|sms):/.test(to) && { 'data-full': '', ...(to.startsWith('http') && { target: '_blank', rel: 'noopener noreferrer' }) }), onclick: () => setTimeout(close) }) : el('button', { type: 'button', role: 'menuitem', tabIndex: -1, className: more.danger ? 'danger' : '', textContent: t, onclick: () => { close(); guard(async () => to())(); } }))));
    list.addEventListener('toggle', (e) => { b.setAttribute('aria-expanded', String(e.newState === 'open')); if (e.newState === 'closed') { shut = Date.now(); list.remove(); } });
    list.onkeydown = (e) => { const all = [...list.children], i = all.indexOf(document.activeElement), to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); all[to].focus(); } };
    (b.closest('dialog') || document.body).append(list); list.showPopover(); const r = b.getBoundingClientRect(), w = list.offsetWidth, h = list.offsetHeight, below = r.bottom + 6 + h < innerHeight - 8 || r.top < h + 14;
    list.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`; list.style.top = `${below ? Math.min(r.bottom + 6, innerHeight - h - 8) : r.top - h - 6}px`; list.firstElementChild?.focus({ preventScroll: true });
  };
  return b;
}

/** What an email says once "Hi Ann," is out of the way. */
export const gist = (text) => { const t = String(text || '').replace(/\s+/g, ' ').trim(), rest = t.replace(/^(hi|hey|hello|kia ora|dear|good (morning|afternoon|evening)|morning)\b[^,.!?:]{0,40}[,.!:]\s*/i, ''); return rest.length > 8 ? rest : t; };

/** Small labels on charts, by pointer or keyboard. */
export function hint(ev) {
  const t = ev.target.closest?.('[data-tip]'), tip = $('tip'); tip.hidden = !t; if (!t) return; tip.textContent = t.dataset.tip;
  const r = (t.querySelector('span') || t).getBoundingClientRect(), half = tip.offsetWidth / 2 + 8; tip.style.left = `${Math.max(half, Math.min(innerWidth - half, r.left + r.width / 2))}px`; tip.style.top = `${Math.max(44, r.top)}px`;
}

document.addEventListener('pointerover', hint); document.addEventListener('focusin', hint); addEventListener('scroll', () => { $('tip').hidden = true; }, true);
