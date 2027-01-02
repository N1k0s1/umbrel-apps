import { go } from './app.js';
import { $, api, ask, cancel, dateOf, dayFrom, el, fmt, guard, hm, icon, options, plural, say, shortDay, timeText, undoing } from './core.js';
import { goalRow } from './goals.js';

const km = (n) => `${Number(n).toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 2 : 1 })} km`, LOOK = { run: 'run', gym: 'gym', bike: 'bike', foil: 'foil', sail: 'sail', swim: 'swim', walk: 'walk', other: 'ring' };
/** Minutes for each kilometre, which is how runners talk. */
const pace = (s) => { if (s.kind !== 'run' || !s.km || !s.minutes) return null; const t = Math.round(s.minutes * 60 / s.km); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} a km`; };
const local = (d) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

/** Logging one, or changing one that was logged here. */
export function sessionDialog(s, kinds, again) {
  const f = { kind: el('select', {}, options(Object.entries(kinds), s.kind)), at: el('input', { type: 'datetime-local', value: local(s.at || new Date()), required: true }), minutes: el('input', { type: 'number', min: '1', max: '1440', step: 'any', inputMode: 'decimal', value: s.minutes ? Math.round(s.minutes) : '' }), km: el('input', { type: 'number', min: '0', step: 'any', inputMode: 'decimal', value: s.km ?? '' }), sets: el('textarea', { value: s.sets || '', placeholder: 'Bench 60 x 8 x 3\nSquat 80 x 5 x 5' }), note: el('input', { value: s.note || '', autocomplete: 'off' }) };
  const far = el('label', {}, 'Kilometres', f.km), lifts = el('label', {}, 'What you lifted, if you want to', f.sets), fit = () => { far.hidden = f.kind.value === 'gym'; lifts.hidden = f.kind.value !== 'gym'; }; f.kind.addEventListener('change', fit); fit();
  const remove = s.id && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('training/remove', { id: s.id }); $('dialog').close(); await again(); say('Session removed.', undoing(id, again)); }) });
  ask(s.id ? 'Edit session' : 'Log a session', el('form', { onsubmit: guard(async () => {
    const { id } = await api('training/save', { ...(s.id && { id: s.id }), kind: f.kind.value, at: new Date(f.at.value).toISOString(), minutes: f.minutes.value, km: far.hidden ? '' : f.km.value, sets: lifts.hidden ? '' : f.sets.value, note: f.note.value });
    $('dialog').close(); await again(); say(s.id ? 'Saved.' : 'Logged.', undoing(id, again));
  }) }, el('div', { className: 'half' }, el('label', {}, 'What', f.kind), el('label', {}, 'Started', f.at)), el('div', { className: 'half' }, el('label', {}, 'Minutes', f.minutes), far), lifts, el('label', {}, 'Note', f.note), el('div', { className: 'actions' }, remove, cancel(), el('button', { className: 'main', textContent: s.id ? 'Save' : 'Log it' }))));
}

const FROM = { watch: 'from your watch', place: 'you were at the gym', you: 'logged by you' };
function sessionRow(s, kinds, again) {
  const trip = s.left_home && `left home ${timeText(s.left_home)}${s.got_home ? `, back ${timeText(s.got_home)}` : ''}`, about = [timeText(s.at), FROM[s.source], trip].filter(Boolean).join(' \u00b7 ');
  const inside = [el('span', { className: 'dot' }, icon(LOOK[s.kind] || 'ring')), el('span', { className: 'g stack' }, el('span', { className: 'what', textContent: [kinds[s.kind], s.km && km(s.km)].filter(Boolean).join(', ') }), el('span', { className: 'small soft', textContent: about }), (s.sets || s.note) && el('span', { className: 'small tsets', textContent: [s.sets, s.note].filter(Boolean).join('\n') })), el('span', { className: 'tnums' }, s.minutes ? el('strong', { textContent: hm(s.minutes) }) : '', pace(s) && el('span', { className: 'small soft', textContent: pace(s) }))];
  // One from the watch or the gym opens as a new one at the same time, so sets and a note can be added to it.
  return el('li', { className: 'tsession' }, el('button', { type: 'button', 'aria-label': `${kinds[s.kind]}, ${shortDay(s.day)}`, onclick: () => sessionDialog(s, kinds, again) }, inside));
}

export async function trainingPage() {
  document.title = 'Training, Sauron'; const days = Number(new URLSearchParams(location.search).get('days')) || 60, [d, { goals, areas }] = await Promise.all([api(`training?days=${days}`), api('goals')]), again = () => go(location.pathname + location.search, true);
  const monday = (day) => dayFrom(day, -((dateOf(day).getDay() + 6) % 7)), weeks = Map.groupBy(d.sessions, (s) => monday(s.day)), mine = goals.filter((g) => !g.done_at && g.counts && g.counts !== 'social'), log = (kind) => () => sessionDialog({ kind }, d.kinds, again);
  const name = (w) => (w === monday(d.today) ? 'This week' : w === dayFrom(monday(d.today), -7) ? 'Last week' : `Week of ${fmt({ day: 'numeric', month: 'long' }).format(dateOf(w))}`);
  const sum = (rows) => [plural(rows.length, 'session'), hm(rows.reduce((n, s) => n + (s.minutes || 0), 0)), rows.some((s) => s.kind === 'run' && s.km) && `${km(rows.reduce((n, s) => n + (s.kind === 'run' ? s.km || 0 : 0), 0))} run`].filter(Boolean).join(', ');
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Training' }), el('p', { className: 'soft', textContent: 'Your watch logs most of it. Add what it missed.' }))),
    el('div', { className: 'tquick' }, ['run', 'gym', 'bike', 'foil', 'other'].map((k) => el('button', { type: 'button', onclick: log(k) }, icon(LOOK[k]), k === 'other' ? 'Something else' : d.kinds[k]))),
    mine.length ? [el('h2', { className: 'loose', textContent: 'Goals' }), el('ul', { className: 'panel' }, mine.map((g) => goalRow(g, d.today, again, areas)))] : '',
    !d.knows_gym && el('p', { className: 'small onsky', style: 'margin-top:12px', textContent: 'Gym visits can log themselves: add a place called Gym in Home Assistant.' }),
    d.sessions.length ? [...weeks].map(([w, rows]) => [el('h2', { className: 'loose', textContent: name(w) }), el('ul', { className: 'panel' }, el('li', { className: 'tday small', textContent: sum(rows) }), [...Map.groupBy(rows, (s) => s.day)].map(([day, list]) => [el('li', { className: 'tday small soft', textContent: shortDay(day) }), list.map((s) => sessionRow(s, d.kinds, again))]))]) : el('p', { className: 'panel empty', textContent: `Nothing in the last ${days} days.` }),
    days < 3650 && el('p', { style: 'margin-top:14px' }, el('a', { className: 'button onscene', href: '/training?days=3650', textContent: 'Show everything' })),
  ].flat(4).filter(Boolean);
}
