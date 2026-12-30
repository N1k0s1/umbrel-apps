import { go } from './app.js';
import { $, api, ask, dayFrom, el, face, guard, icon, isoDay, say, shortDay, undoing } from './core.js';
import { momentDialog } from './events.js';
import { addSomebody } from './people.js';
import { remind } from './reminders.js';
import { readWhen } from './when.js';

const PAGES = [['Home', '/', 'spark'], ['Briefing', '/briefing', 'spark'], ['Ask', '/ask', 'wave'], ['People', '/people', 'users'], ['Keep in touch', '/touch', 'again'], ['Events', '/events', 'cal'], ['Faces', '/faces', 'user'], ['Same person?', '/matches', 'users'], ['Needs reply', '/replies', 'reply'], ['Reminders', '/reminders', 'bell'], ['Goals', '/goals', 'trend'], ['Links', '/links', 'doc'], ['Trips', '/trips', 'send'], ['Your year', '/year', 'year'], ['Saved posts', '/saved', 'gift'], ['Monthly report', '/report', 'sum'], ['Money', '/money', 'card'], ['Sleep', '/days?what=sleep', 'moon'], ['Steps', '/days?what=steps', 'ring'], ['Screen time', '/days?what=screen', 'screen'], ['Phone time', '/days?what=phone', 'screen'], ['Coding', '/days?what=code', 'ring'], ['Messages by day', '/days?what=messages', 'wave'], ['Music', '/days?what=songs', 'ring'], ['Journal', '/journal', 'book'], ['Notes', '/knowledge', 'note'], ['Search', '/search', 'find'], ['Settings', '/settings', 'set']];
const DO = [['New reminder', 'bell', () => remind({})], ['New note', 'note', () => go('/knowledge?new=1')], ['Follow today\u2019s outline', 'book', () => go('/journal?outline=1')], ['Write in today\u2019s journal', 'book', () => go('/journal')], ['Add an event', 'cal', () => momentDialog({}, async () => {})], ['Add somebody', 'user', () => addSomebody()]];

/** One box for everything: go somewhere, find someone, ask, or write a reminder in plain words. Opens with Cmd or Ctrl and K, or with /. */
export function openPalette() {
  const q = el('input', { type: 'search', placeholder: 'Go to, find, ask or remind', 'aria-label': 'Go to, find, ask or remind', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal' }), out = el('div', { id: 'pal', role: 'listbox', className: 'finds' }); let rows = [], on = 0, asked = 0, wait, found = [];
  const close = () => $('dialog').close(), run = (r) => { close(); r.run(); };
  const paint = () => { [...out.querySelectorAll('[role=option]')].forEach((b, i) => { b.setAttribute('aria-selected', String(i === on)); if (i === on) b.scrollIntoView({ block: 'nearest' }); }); };
  const draw = () => {
    const text = q.value.trim(), low = text.toLowerCase(), fits = (t) => t.toLowerCase().split(/\s+/).some((w) => w.startsWith(low)) || t.toLowerCase().includes(low), w = text ? readWhen(text) : {}; rows = [];
    const wordy = text.split(/\s+/).length > 2, page = PAGES.filter(([t]) => !text || fits(t)).map(([t, href, i]) => ({ t, i, run: () => (href === '/settings' ? location.assign(href) : go(href)) })), acts = DO.filter(([t]) => !text || fits(t)).map(([t, i, f]) => ({ t, i, run: f }));
    const reminder = text && w.title && { t: `Remind me: ${w.title}`, s: w.day ? `${w.day === isoDay(new Date()) ? 'Today' : w.day === dayFrom(isoDay(new Date()), 1) ? 'Tomorrow' : shortDay(w.day)}${w.time ? `, ${w.time}` : ''}` : 'No date', i: 'bell', run: guard(async () => { const due = w.day ? w.time ? new Date(`${w.day}T${w.time}`).toISOString() : w.day : null, { id } = await api('reminders/add', { title: w.title.replace(/^./, (c) => c.toUpperCase()), due }); say('Reminder added.', undoing(id, async () => {})); }) };
    const people = found.slice(0, 5).map((p) => ({ t: p.name, s: p.company || '', face: p.id, run: () => go(`/people/${p.id}`) })), questions = text ? [{ t: `Ask: ${text}`, i: 'wave', run: () => go(`/ask?q=${encodeURIComponent(text)}`) }, { t: `Search for ${text}`, i: 'find', run: () => go(`/search?q=${encodeURIComponent(text)}`) }] : [];
    rows = !text ? [...page.slice(0, 12), ...acts] : w.day && reminder ? [reminder, ...people, ...questions, ...page, ...acts] : /\?$|^(who|what|when|where|why|how|did|do|is|are|have|can|should)\b/i.test(text) ? [...questions, ...people, ...page, ...acts, reminder] : [...(wordy ? [] : page.slice(0, 3)), ...people, ...(wordy ? [reminder] : []), ...questions, ...acts, ...(wordy ? [] : [reminder])];
    rows = rows.filter(Boolean).slice(0, 14); on = 0; out.replaceChildren(...rows.map((r, i) => el('button', { type: 'button', role: 'option', className: 'palrow', onclick: () => run(r), onpointermove: () => { if (on !== i) { on = i; paint(); } } }, r.face ? face(r.t, false, r.face) : el('span', { className: 'dot' }, icon(r.i)), el('span', { className: 'cut', textContent: r.t }), r.s ? el('span', { className: 'small soft', textContent: r.s }) : ''))); paint();
  };
  q.oninput = () => { found = found.filter((p) => p.name.toLowerCase().includes(q.value.trim().toLowerCase())); draw(); clearTimeout(wait); const text = q.value.trim(), n = ++asked; if (text.length > 1 && text.split(/\s+/).length < 4) wait = setTimeout(async () => { try { const r = await api(`people?show=all&sort=last&q=${encodeURIComponent(text)}`); if (n === asked) { found = r.people; const at = on; draw(); if (at < rows.length) { on = at; paint(); } } } catch { /* the rest still works */ } }, 140); };
  q.onkeydown = (ev) => { if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); on = (on + (ev.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; paint(); } else if (ev.key === 'Enter' && rows[on]) { ev.preventDefault(); run(rows[on]); } };
  const d = ask('', q, out); d.classList.add('palette'); d.addEventListener('close', () => d.classList.remove('palette'), { once: true }); d.querySelector('h2').remove(); draw(); q.focus();
}
document.addEventListener('keydown', (ev) => {
  const typing = ev.target.closest?.('input, textarea, select, [contenteditable]'), k = (ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'k';
  if ($('nav').hidden || !(k || (ev.key === '/' && !typing && !ev.metaKey && !ev.ctrlKey))) return; ev.preventDefault(); if (!$('dialog').open) openPalette(); else if ($('dialog').classList.contains('palette')) $('dialog').close();
});
