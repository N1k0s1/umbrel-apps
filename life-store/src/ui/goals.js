import { go } from './app.js';
import { $, api, ask, cancel, el, guard, hm, options, plural, say, shortDate, shortDay, undoing } from './core.js';

const bare = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const COUNTS = [['', 'I tick it myself'], ['run', 'Runs'], ['gym', 'Gym sessions'], ['bike', 'Bike rides'], ['foil', 'Windfoil sessions'], ['sail', 'Sailing'], ['swim', 'Swims'], ['walk', 'Walks'], ['social', 'Minutes on social media, at most']];
const UNIT = { run: 'run', gym: 'session', bike: 'ride', foil: 'session', sail: 'sail', swim: 'swim', walk: 'walk', other: 'session' };
/** One that repeats: today or this week, and a dot for each one before. */
function repeatRow(g, today, again, areas) {
  const self = !g.counts, period = g.every === 'week' ? 'this week' : 'today', amount = (v) => (g.counts === 'social' ? hm(v) : bare(v)), first = g.past.find((p) => !p.over), on = self && g.every === 'day' ? !!g.met : g.met && !g.at_most;
  const now = g.now === null ? 'Your phone has not sent today yet' : self && g.target === 1 ? (g.met ? `Done ${period}` : `Not yet ${period}`) : `${amount(g.now)} of ${amount(g.target)}${g.at_most ? ' at most' : ''} ${period}`;
  let run = 0; for (const p of g.past.toReversed()) { if (!p.over && p.hit === null) continue; if (!p.hit) break; run++; }
  const about = [now, run > 1 && `${run} ${g.every === 'week' ? 'weeks' : 'days'} in a row`, areas && g.area && (areas.find((a) => a.id === g.area)?.name || g.area)].filter(Boolean).join(' \u00b7 ');
  const tick = self ? el('button', { type: 'button', className: 'tick', role: 'checkbox', 'aria-checked': String(!!on), 'aria-label': `${g.every === 'day' ? 'Today' : 'Once more'}: ${g.title}`, onclick: () => (on ? guard(async () => { const { id } = await api('goals/tick', { id: g.id, on: false }); await again(); say('Taken back.', undoing(id, again)); })() : tickDialog(g, again)) }) : el('span', { className: 'tick auto', role: 'img', 'aria-checked': String(!!on), 'aria-label': on ? 'Reached' : 'Counts itself' });
  const dot = (p) => el('i', { className: p.hit ? 'yes' : p.hit === false ? 'no' : '', title: `${shortDate(p.first)}: ${p.value === null ? 'nothing recorded' : amount(p.value)}` });
  return el('li', { className: 'goal' }, tick, el('button', { type: 'button', className: 'g', onclick: () => goalDialog(g, again, areas) }, el('span', { className: 'what', textContent: g.title }), el('span', { className: `small ${first?.hit === false ? 'late' : 'soft'}`, textContent: about }), g.past.length > 1 && el('span', { className: 'pastdots', role: 'img', 'aria-label': `Reached ${g.past.filter((p) => p.hit).length} of the last ${g.past.length}` }, g.past.map(dot))),
    g.counts in UNIT && el('a', { className: 'button', href: '/training', textContent: 'Log' }));
}
/** Ticking takes a line, for the goals that are about how you were and not what you did. It can be left empty. */
function tickDialog(g, again) {
  const note = el('input', { autocomplete: 'off', maxLength: 2000, placeholder: 'What did you do about it today?' });
  ask(g.title, el('form', { onsubmit: guard(async () => { const { id } = await api('goals/tick', { id: g.id, note: note.value }); $('dialog').close(); await again(); say('Ticked for today.', undoing(id, again)); }) }, el('label', {}, 'One line, if you like', note), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Tick it' })))); note.focus();
}

/** One goal: what it is, how far along, and a way to say it moved. */
export function goalRow(g, today, again, areas) {
  if (g.every && !g.done_at) return repeatRow(g, today, again, areas);
  const step = (by) => guard(async () => { const { id } = await api('goals/step', { id: g.id, by }); await again(); say(`${g.title}: ${bare(Math.max(0, g.now + by))} of ${bare(g.target)}.`, undoing(id, again)); });
  const done = guard(async () => { const { id } = await api('goals/done', { id: g.id, done: !g.done_at }); await again(); say(g.done_at ? 'Back on your list.' : 'Reached. Nice.', undoing(id, again)); });
  const about = [g.target ? `${bare(g.now)} of ${bare(g.target)}` : g.counts && `${bare(g.now)} ${UNIT[g.counts]}${g.now === 1 ? '' : 's'} so far`, !g.done_at && g.due && el('span', { className: g.due < today ? 'late' : '', textContent: g.due < today ? `was due ${shortDate(g.due)}` : `by ${shortDate(g.due)}` }), areas && g.area && (areas.find((a) => a.id === g.area)?.name || g.area)].filter(Boolean).flatMap((x, i) => (i ? [' \u00b7 ', x] : [x]));
  const bar = g.target && !g.done_at ? el('span', { className: 'goalbar' }, el('i')) : ''; bar && bar.style.setProperty('--v', `${Math.min(100, g.now / g.target * 100)}%`);
  return el('li', { className: 'goal' }, el('button', { type: 'button', className: 'tick', role: 'checkbox', 'aria-checked': String(!!g.done_at), 'aria-label': `Reached: ${g.title}`, onclick: done }),
    el('button', { type: 'button', className: 'g', onclick: () => goalDialog(g, again, areas) }, el('span', { className: `what${g.done_at ? ' got' : ''}`, textContent: g.title }), about.length ? el('span', { className: 'small soft' }, about) : '', bar),
    g.target && !g.done_at && !g.counts && el('button', { type: 'button', 'aria-label': `One more: ${g.title}`, textContent: '+1', onclick: step(1) }));
}

export async function goalDialog(g, again, areas) {
  areas ||= (await api('goals')).areas;
  const f = { title: el('input', { value: g?.title || '', required: true, maxLength: 300, autocomplete: 'off' }), area: el('select', {}, options([['', 'No part'], ...areas.map((a) => [a.id, a.name])], g?.area || '')), due: el('input', { type: 'date', value: g?.due || '' }), target: el('input', { type: 'number', min: '0', step: 'any', inputMode: 'decimal', value: g?.target ?? '', placeholder: 'If you can count it' }), why: el('textarea', { value: g?.why || '' }), every: el('select', {}, options([['', 'Once'], ['day', 'Every day'], ['week', 'Every week']], g?.every || '')), counts: el('select', {}, options(COUNTS, g?.counts || '')) };
  const over = g?.every && el('button', { type: 'button', className: 'plain', textContent: g.done_at ? 'Start again' : 'Finished with it', onclick: guard(async () => { const { id } = await api('goals/done', { id: g.id, done: !g.done_at }); $('dialog').close(); await again(); say(g.done_at ? 'Back on your list.' : 'Moved to Reached.', undoing(id, again)); }) });
  const remove = g && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('goals/remove', { id: g.id }); $('dialog').close(); await again(); say('Goal removed.', undoing(id, again)); }) });
  ask(g ? 'Edit goal' : 'New goal', el('form', { onsubmit: guard(async () => { const { id } = await api('goals/save', { ...(g && { id: g.id }), title: f.title.value, area: f.area.value, due: f.due.value, target: f.target.value, why: f.why.value, every: f.every.value, counts: f.counts.value }); $('dialog').close(); await again(); say(g ? 'Saved.' : 'Goal added.', undoing(id, again)); }) },
    el('label', {}, 'Goal', f.title), el('div', { className: 'half' }, el('label', {}, 'How often', f.every), el('label', {}, 'Counted by', f.counts)), el('div', { className: 'half' }, el('label', {}, 'By', f.due), el('label', {}, 'Number to reach', f.target)), el('label', {}, 'Part of life', f.area), el('label', {}, 'Why it matters', f.why), el('div', { className: 'actions' }, remove, over, cancel(), el('button', { className: 'main', textContent: g ? 'Save' : 'Add' }))));
  f.title.focus();
}

export async function goalsPage() {
  document.title = 'Goals, Sauron'; const { goals, areas, nights } = await api('goals'), today = new Date().toLocaleDateString('en-CA'), again = () => go('/goals', true), open = goals.filter((g) => !g.done_at), done = goals.filter((g) => g.done_at);
  const groups = [...areas, { id: null, name: areas.length ? 'Everything else' : 'Goals' }].map((a) => [a.name, open.filter((g) => (a.id === null ? !areas.some((x) => x.id === g.area) : g.area === a.id))]).filter(([, rows]) => rows.length);
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Goals' })), el('button', { className: 'main', textContent: 'New goal', onclick: () => goalDialog(null, again, areas) })),
    open.length ? groups.flatMap(([name, rows]) => [groups.length > 1 || name !== 'Everything else' ? el('h2', { className: 'loose', textContent: name }) : '', el('ul', { className: 'panel' }, rows.map((g) => goalRow(g, today, again)))]) : el('p', { className: 'panel empty', textContent: 'No goals yet. Add the first one in your own words.' }),
    nights?.length ? [el('h2', { className: 'loose', textContent: 'Insta and TikTok after 9pm' }), el('ul', { className: 'panel' }, nights.map((n) => el('li', { className: 'tnight' }, el('span', { className: 'g', textContent: shortDay(n.night) }), el('span', { className: 'small soft', textContent: n.apps.join(' and ') }), el('strong', { textContent: `${plural(n.times, 'time')}, ${hm(n.minutes)}` }))))] : '',
    done.length ? el('details', { style: 'margin-top:24px' }, el('summary', { textContent: `Reached (${done.length})` }), el('ul', { className: 'panel', style: 'margin-top:10px' }, done.map((g) => goalRow(g, today, again, areas)))) : ''].flat(3);
}
