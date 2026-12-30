import { go } from './app.js';
import { $, api, ask, cancel, el, guard, options, say, shortDate, undoing } from './core.js';

const bare = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
/** One goal: what it is, how far along, and a way to say it moved. */
export function goalRow(g, today, again, areas) {
  const step = (by) => guard(async () => { const { id } = await api('goals/step', { id: g.id, by }); await again(); say(`${g.title}: ${bare(Math.max(0, g.now + by))} of ${bare(g.target)}.`, undoing(id, again)); });
  const done = guard(async () => { const { id } = await api('goals/done', { id: g.id, done: !g.done_at }); await again(); say(g.done_at ? 'Back on your list.' : 'Reached. Nice.', undoing(id, again)); });
  const about = [g.target && `${bare(g.now)} of ${bare(g.target)}`, !g.done_at && g.due && el('span', { className: g.due < today ? 'late' : '', textContent: g.due < today ? `was due ${shortDate(g.due)}` : `by ${shortDate(g.due)}` }), areas && g.area && (areas.find((a) => a.id === g.area)?.name || g.area)].filter(Boolean).flatMap((x, i) => (i ? [' \u00b7 ', x] : [x]));
  const bar = g.target && !g.done_at ? el('span', { className: 'goalbar' }, el('i')) : ''; bar && bar.style.setProperty('--v', `${Math.min(100, g.now / g.target * 100)}%`);
  return el('li', { className: 'goal' }, el('button', { type: 'button', className: 'tick', role: 'checkbox', 'aria-checked': String(!!g.done_at), 'aria-label': `Reached: ${g.title}`, onclick: done }),
    el('button', { type: 'button', className: 'g', onclick: () => goalDialog(g, again, areas) }, el('span', { className: `what${g.done_at ? ' got' : ''}`, textContent: g.title }), about.length ? el('span', { className: 'small soft' }, about) : '', bar),
    g.target && !g.done_at && el('button', { type: 'button', 'aria-label': `One more: ${g.title}`, textContent: '+1', onclick: step(1) }));
}

export async function goalDialog(g, again, areas) {
  areas ||= (await api('goals')).areas;
  const f = { title: el('input', { value: g?.title || '', required: true, maxLength: 300, autocomplete: 'off' }), area: el('select', {}, options([['', 'No part'], ...areas.map((a) => [a.id, a.name])], g?.area || '')), due: el('input', { type: 'date', value: g?.due || '' }), target: el('input', { type: 'number', min: '0', step: 'any', inputMode: 'decimal', value: g?.target ?? '', placeholder: 'If you can count it' }), why: el('textarea', { value: g?.why || '' }) };
  const remove = g && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('goals/remove', { id: g.id }); $('dialog').close(); await again(); say('Goal removed.', undoing(id, again)); }) });
  ask(g ? 'Edit goal' : 'New goal', el('form', { onsubmit: guard(async () => { const { id } = await api('goals/save', { ...(g && { id: g.id }), title: f.title.value, area: f.area.value, due: f.due.value, target: f.target.value, why: f.why.value }); $('dialog').close(); await again(); say(g ? 'Saved.' : 'Goal added.', undoing(id, again)); }) },
    el('label', {}, 'Goal', f.title), el('div', { className: 'half' }, el('label', {}, 'By', f.due), el('label', {}, 'Number to reach', f.target)), el('label', {}, 'Part of life', f.area), el('label', {}, 'Why it matters', f.why), el('div', { className: 'actions' }, remove, cancel(), el('button', { className: 'main', textContent: g ? 'Save' : 'Add' }))));
  f.title.focus();
}

export async function goalsPage() {
  document.title = 'Goals, Sauron'; const { goals, areas } = await api('goals'), today = new Date().toLocaleDateString('en-CA'), again = () => go('/goals', true), open = goals.filter((g) => !g.done_at), done = goals.filter((g) => g.done_at);
  const groups = [...areas, { id: null, name: areas.length ? 'Everything else' : 'Goals' }].map((a) => [a.name, open.filter((g) => (a.id === null ? !areas.some((x) => x.id === g.area) : g.area === a.id))]).filter(([, rows]) => rows.length);
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Goals' })), el('button', { className: 'main', textContent: 'New goal', onclick: () => goalDialog(null, again, areas) })),
    open.length ? groups.flatMap(([name, rows]) => [groups.length > 1 || name !== 'Everything else' ? el('h2', { className: 'loose', textContent: name }) : '', el('ul', { className: 'panel' }, rows.map((g) => goalRow(g, today, again)))]) : el('p', { className: 'panel empty', textContent: 'No goals yet. Add the first one in your own words.' }),
    done.length ? el('details', { style: 'margin-top:24px' }, el('summary', { textContent: `Reached (${done.length})` }), el('ul', { className: 'panel', style: 'margin-top:10px' }, done.map((g) => goalRow(g, today, again, areas)))) : ''].flat(3);
}
