import { $, ago, api, appName, el, face, guard, plural, say, undoing } from './core.js';
import { peopleTabs } from './people.js';
import { remind } from './reminders.js';

export function rhythmPicker(p, t, value, pick) {
  const s = el('select', { 'aria-label': `How often to keep in touch with ${p.name}` }, [['', 'Not decided'], ...t.rhythms.map((r) => [r.days, r.name]), ['never', 'Do not suggest']].map(([v, name]) => el('option', { value: v, textContent: name, selected: String(v) === String(value ?? '') })));
  if (pick) s.onchange = guard(() => pick(s.value === '' ? null : s.value === 'never' ? 'never' : Number(s.value))); return s;
}

export async function touchPage() {
  const box = el('div'), filter = el('input', { type: 'search', placeholder: 'Filter people', 'aria-label': 'Filter people', oninput: () => drawBoard() }); let drawBoard;
  const draw = async () => {
    const t = await api('touch'), due = t.people.filter((p) => p.due), last = (p) => (p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never talked'), named = (n) => t.rhythms.find((r) => r.days === n)?.name;
    const act = async (path, body, message) => { const { id } = await api(path, body); await draw(); say(message, undoing(id, draw)); };
    const set = (p, every) => act('touch/set', { person: p.id, every }, every === null ? `${p.name} is off the board.` : every === 'never' ? `${p.name} will not be suggested.` : `${p.name}: ${named(every).toLowerCase()}.`);
    const later = () => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(8, 0, 0, 0); return d.toISOString(); };
    const who = (p, text) => el('a', { className: 'g', href: `/people/${p.id}` }, el('b', { className: 'cut' }, p.name, p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' })), el('span', { className: 'small soft cut', textContent: text }));
    const row = (p, text, ...more) => el('li', { className: 'touchrow' }, face(p.name, false, p.id), who(p, text), el('div', { className: 'actions' }, more));
    const until = (p) => { const n = Math.round((new Date(p.snoozed_until > p.due_at ? p.snoozed_until : p.due_at) - Date.now()) / 864e5); return p.due ? 'Due' : n < 1 ? 'Next tomorrow' : n < 14 ? `Next in ${plural(n, 'day')}` : n < 60 ? `Next in ${Math.round(n / 7)} weeks` : `Next in ${Math.round(n / 30.4)} months`; };
    const why = { favourite: 'A favourite', quiet: 'You used to talk often', often: 'You talk often' }, match = (p) => p.name.toLowerCase().includes(filter.value.trim().toLowerCase());
    /** Drag a card, or use its menu. days is null for people nobody has decided about. */
    const column = ({ days, name }, some, note) => {
      const c = el('section', { className: 'panel col', 'aria-label': name }, el('h3', {}, name, el('span', { className: 'soft', textContent: some.length })), note && el('p', { className: 'small soft', textContent: note }), some.length ? some.map((p) => { const one = el('div', { className: 'mini', draggable: true }, face(p.name, false, p.id), who(p, last(p)), rhythmPicker(p, t, days ?? '', (every) => set(p, every)), el('span', { className: 'chip mini-chip' + (p.due ? ' on' : ''), textContent: days ? until(p) : why[p.why] })); one.ondragstart = (ev) => ev.dataTransfer.setData('text/plain', `touch:${p.id}`); return one; }) : el('p', { className: 'drop small soft', textContent: filter.value ? 'Nobody matches.' : days ? 'Nobody yet. Drag someone here to give them this rhythm.' : 'Everyone is decided.' }));
      c.ondragover = (ev) => { ev.preventDefault(); c.classList.add('over'); }; c.ondragleave = (ev) => { if (!c.contains(ev.relatedTarget)) c.classList.remove('over'); };
      c.ondrop = guard(async (ev) => { ev.preventDefault(); c.classList.remove('over'); const p = [...t.people, ...t.suggestions].find((x) => `touch:${x.id}` === ev.dataTransfer.getData('text/plain')); if (p && (t.people.includes(p) ? p.every : null) !== days) await set(p, days); }); return c;
    };
    const boardAt = box.querySelector('.board')?.scrollLeft || 0;
    drawBoard = () => { const b = el('div', { className: 'board' }, column({ days: null, name: 'Not decided yet' }, t.suggestions.filter(match), 'Suggested from who you talk to, or used to.'), t.rhythms.map((r) => column(r, t.people.filter((p) => p.every === r.days && match(p))))), old = box.querySelector('.board'); if (old) old.replaceWith(b); return b; };
    box.replaceChildren(...(due.length ? [el('h2', { textContent: `Due (${due.length})` }), el('ul', { className: 'panel', style: 'margin-bottom:22px' }, due.map((p) => row(p, `${named(p.every)}. ${last(p)}`, el('button', { textContent: 'Next week', onclick: guard(() => act('touch/snooze', { person: p.id, until: later() }, `${p.name} comes back in a week.`)) }), el('button', { textContent: 'Remind me', onclick: () => remind({ title: `Message ${p.name}`, person: p, path: `/people/${p.id}` }) }))))] : []), drawBoard());
    box.querySelector('.board').scrollLeft = boardAt;
  };
  await draw(); document.title = 'Keep in touch, Sauron';
  return [peopleTabs('/touch'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Keep in touch' }), el('p', { textContent: 'Drag people into a column to say how often. Real messages, calls and emails count by themselves.' })), el('div', { className: 'boardfilter' }, filter)), box];
}
