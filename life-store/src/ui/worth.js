import { counts, go } from './app.js';
import { ago, api, dateOf, dayFrom, el, guard, icon, isoDay, say, shortDay, undoing } from './core.js';
import { remind } from './reminders.js';

const LOOKS = { mail: ['reply', 'Email'], text: ['wave', 'Text'], promise: ['ring', 'You said you would'], waiting: ['again', 'Waiting on them'], birthday: ['gift', 'Birthday'], money: ['card', 'Money'], health: ['moon', 'Sleep'], source: ['set', 'Settings'], owed: ['coin', 'Owed'] };
/** Where doing it happens. */
const place = (x) => x.url?.startsWith('/') ? x.url : x.person ? `/people/${x.person.id}${x.kind === 'mail' ? '?tab=email' : x.kind === 'text' || x.kind === 'waiting' ? '?tab=message' : ''}` : x.kind === 'mail' ? '/replies' : null;
const when = (x, today) => !x.due ? '' : x.due < today ? `was due ${shortDay(x.due)}` : x.due === today ? 'today' : x.due === dayFrom(today, 1) ? 'tomorrow' : `${x.kind === 'birthday' ? 'on' : 'by'} ${shortDay(x.due)}`;

function row(x, today, again) {
  const [i, kind] = LOOKS[x.kind] || ['spark', ''], to = place(x), act = (what, message, more) => guard(async () => { const { id } = await api('insights/mark', { key: x.key, what, ...more }); await again(); counts(); say(message, undoing(id, again)); });
  const later = () => { const d = new Date(); d.setDate(d.getDate() + (d.getHours() < 5 ? 0 : 1)); d.setHours(8, 0, 0, 0); return d.toISOString(); };
  const due = when(x, today), about = [x.person && x.kind !== 'birthday' && x.person.name, x.detail && x.detail !== x.title ? x.detail : null, due, x.at && !due && ['mail', 'text', 'promise', 'waiting'].includes(x.kind) ? ago(x.at).toLowerCase() : null].filter(Boolean);
  return el('li', { className: 'worth-row' }, el('span', { className: `dot k-${x.kind}`, title: kind }, icon(i)),
    el(to ? 'button' : 'div', { className: 'g', ...(to && { onclick: () => go(to) }) }, el('span', { className: 'what', textContent: x.title }), el('span', { className: `small ${x.due && x.due <= today ? 'late' : 'soft'} cut`, textContent: about.join(' \u00b7 ') })),
    el('span', { className: 'worth-acts' }, x.kind !== 'source' && el('button', { className: 'mini-act', title: 'Remind me', 'aria-label': `Remind me: ${x.title}`, onclick: () => remind({ title: x.title, person: x.person || undefined, path: to || '/' }, again) }, icon('bell')), el('button', { className: 'mini-act', title: 'Tomorrow', 'aria-label': `Tomorrow: ${x.title}`, onclick: act('snooze', 'Back tomorrow at 8am.', { until: later() }) }, icon('moon')), el('button', { className: 'mini-act', title: 'Not useful', 'aria-label': `Not useful: ${x.title}`, onclick: act('gone', 'You will not see that again.') }, icon('cross')), el('button', { className: 'mini-act yes', title: 'Done', 'aria-label': `Done: ${x.title}`, onclick: act('done', 'Done.') }, icon('check'))));
}
/** A list that looks after itself. Dealing with something brings up the next. */
export function worthList(first, shown = 6) {
  const ul = el('ul', { className: 'worth-list' }); let data = first, most = shown;
  const again = async () => { data = await api('insights'); draw(); };
  const draw = () => ul.replaceChildren(...data.insights.slice(0, most).map((x) => row(x, data.today, again)), data.insights.length > most ? el('li', { className: 'more-row' }, el('button', { className: 'plain', textContent: `Show ${Math.min(10, data.insights.length - most)} more`, onclick: () => { most += 10; draw(); } })) : '', data.insights.length ? '' : el('li', { className: 'empty', textContent: 'Nothing needs you right now. New things appear here by themselves.' }));
  draw(); return ul;
}
