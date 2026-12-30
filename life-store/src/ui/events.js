import { go } from './app.js';
import { $, ago, api, appName, ask, cancel, dateOf, el, fmt, fullDay, guard, icon, isoDay, say, timeText, undoing } from './core.js';
import { choosePerson, peopleTabs, whoPicker, withWho } from './people.js';
import { remind } from './reminders.js';

export const eventDay = (e) => e.day ? dateOf(e.day) : new Date(e.at);

/** One thing that happened. me is whose page it is on, so they are not listed again. */
export function momentRow(e, again, { dated } = {}) {
  const page = e.kind === 'journal', own = page || e.kind === 'moment' || e.moment, d = eventDay(e), often = e.repeats ? `${e.repeats}${e.count > 1 ? `, ${e.count} so far` : ''}` : e.count > 1 ? `${e.count} times this month` : '';
  return el('li', { className: 'moment' }, dated && el('span', { className: 'mdate' }, el('b', { textContent: fmt({ day: 'numeric', month: 'short' }).format(d) }), el('span', { className: 'small soft', textContent: fmt({ weekday: 'short' }).format(d) })), el('span', { className: 'dot' + (own ? ' own' : '') }, icon(page ? 'book' : own ? 'spark' : e.kind === 'meeting' ? 'doc' : 'cal')),
    el('div', { className: 'g' }, el('button', { className: 'mtitle', textContent: e.title || 'No title', onclick: guard(() => (page ? go(`/journal?day=${e.day}`) : own ? momentDialog({ ...e, id: e.moment || e.id }, again) : eventDialog(e.ref, again))) }), el('span', { className: 'small soft' }, [!dated && fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(d), !own && !e.all_day && timeText(e.at), often, own && e.place].filter(Boolean).join(' \u00b7 ')), withWho(e.people)));
}

export async function eventDialog(ref, again = async () => {}) {
  const e = await api(`event?ref=${ref}`), text = (e.body || '').trim();
  const who = whoPicker(e.people.map((p) => ({ ...p, fixed: !p.guest })), async (p, added) => { if (added) { await api('event/people', { ref, person: p.id }); p.guest = (await api(`event?ref=${ref}`)).people.find((x) => x.id === p.id)?.guest; } else await api('event/people', { remove: p.guest }); await again(); });
  // What to know before seeing them, for anything still to come.
  const before = el('div', { className: 'before' }); if (e.people.length && new Date(e.end_at || e.at) > new Date()) api(`brief?ref=${ref}`).then((b) => before.replaceChildren(...b.people.flatMap((p) => { const last = p.last[0], lines = [p.about, ...p.open.map((o) => `${o.kind === 'waiting' ? 'Waiting on them' : 'You said'}: ${o.title}`), p.met && `Last met ${ago(p.met.at).toLowerCase()}: ${p.met.title}`, last && `${last.mine ? 'You' : 'They'}, ${ago(last.at).toLowerCase()}: ${last.kind === 'email' ? last.title : last.text}`, ...p.notes.map((x) => `${x.label ? `${x.label}: ` : ''}${x.value}`)].filter(Boolean); return lines.length ? [el('h3', { textContent: p.name }), el('ul', {}, lines.map((l) => el('li', { className: 'small', textContent: l })))] : []; })), () => {});
  ask(e.title || 'No title', el('p', { className: 'soft', textContent: `${fullDay(e.at)}${e.all_day ? '' : `, ${timeText(e.at)}${e.end_at ? ` to ${timeText(e.end_at)}` : ''}`}` }), text ? el('p', { className: 'body eventbody', textContent: text.length > 3000 ? text.slice(0, 3000) + '...' : text }) : '',
    e.kind === 'event' ? [el('h3', { textContent: 'Who was there' }), el('p', { className: 'small soft', textContent: 'People you add here show on their page too. For something that repeats, they are added to all of it.' }), who.node] : e.people.length ? el('p', {}, withWho(e.people)) : '',
    before,
    el('div', { className: 'actions', style: 'margin-top:18px' }, /^https:/.test(e.url || '') && el('a', { className: 'button', href: e.url, target: '_blank', rel: 'noopener noreferrer', textContent: `Open in ${appName(e.source)}` }), el('button', { type: 'button', textContent: 'Remind me', onclick: () => remind({ title: e.title || '', path: '/events' }, again) }), cancel('Close')));
}

/** Something the owner writes down: a trip, a birthday dinner, a first meeting. */
export function momentDialog(m, again) {
  const f = { title: el('input', { value: m.title || '', required: true, maxLength: 300, autocomplete: 'off', placeholder: 'Dinner at the club' }), day: el('input', { type: 'date', required: true, value: m.day || isoDay(new Date()) }), place: el('input', { value: m.place || '', autocomplete: 'off' }), body: el('textarea', { value: m.body || '' }) }, who = whoPicker([...(m.with || []), ...(m.people || [])].filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i));
  ask(m.id ? 'Edit event' : 'Add an event', el('form', { onsubmit: guard(async () => { const { id } = await api('moment', { ...(m.id && { id: m.id }), title: f.title.value, day: f.day.value, place: f.place.value, body: f.body.value, people: who.chosen.map((p) => p.id) }); $('dialog').close(); await again(); say(m.id ? 'Saved.' : 'Added.', undoing(id, again)); }) },
    el('label', {}, 'What happened', f.title), el('div', { className: 'half' }, el('label', {}, 'Day', f.day), el('label', {}, 'Place', f.place)), el('div', { className: 'field' }, el('span', { className: 'flabel', textContent: 'Who was there' }), who.node), el('label', {}, 'Notes', f.body),
    el('div', { className: 'actions' }, m.id && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('moment', { remove: m.id }); $('dialog').close(); await again(); say('Removed.', undoing(id, again)); }) }), el('span', { className: 'grow' }), cancel(), el('button', { className: 'main', textContent: m.id ? 'Save' : 'Add' }))));
  if (!m.id) f.title.focus();
}

export async function eventsPage() {
  const at = { when: new URLSearchParams(location.search).get('when') === 'coming' ? 'coming' : 'past', person: null, all: false, q: '' }, box = el('div'), whenBox = el('div', { className: 'glass pick', role: 'group', 'aria-label': 'When' }), q = el('input', { type: 'search', placeholder: 'Search events', 'aria-label': 'Search events' }), whoBox = el('span'), all = el('input', { type: 'checkbox' }); let wait, asked = 0;
  const load = async () => {
    const n = ++asked; whenBox.replaceChildren(...[['past', 'Past'], ['coming', 'Coming up']].map(([k, t]) => el('button', { textContent: t, 'aria-pressed': String(k === at.when), onclick: guard(async () => { at.when = k; await load(); }) })));
    whoBox.replaceChildren(el('button', { className: 'button', textContent: at.person ? `With ${at.person.name} \u00d7` : 'With anyone', onclick: guard(async () => { if (at.person) { at.person = null; await load(); } else choosePerson('Events with', null, async (p) => { $('dialog').close(); at.person = p; await load(); }); }) }));
    const list = el('div'), more = el('p', { className: 'empty' }); let month = '', ul, offset = 0;
    const next = async () => { const r = await api('events?' + new URLSearchParams({ when: at.when, offset, ...(at.person && { person: at.person.id }), ...(at.q && { q: at.q }), ...(at.all && { all: 1 }) })); if (n !== asked) return;
      for (const e of r.entries) { if (e.month !== month) { month = e.month; ul = el('ul', { className: 'panel story' }); list.append(el('h2', { textContent: fmt({ month: 'long', year: 'numeric' }).format(dateOf(month + '-01')) }), ul); } ul.append(momentRow(e, load, { dated: true })); }
      offset = r.next; more.replaceChildren(r.next ? el('button', { textContent: 'Show more', onclick: guard(next) }) : ''); more.hidden = !r.next; if (!list.children.length) list.append(el('div', { className: 'panel empty', textContent: at.when === 'coming' ? 'Nothing coming up with anyone.' : 'Nothing here yet. Add an event, or tick the box to see your whole calendar.' })); };
    await next(); if (n === asked) box.replaceChildren(list, more);
  };
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(async () => { at.q = q.value.trim(); await load(); }), 220); }; all.onchange = guard(async () => { at.all = all.checked; await load(); });
  await load(); document.title = 'Events, Sauron';
  return [peopleTabs('/events'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Events' }), el('p', { textContent: 'What you have done, and who with. Your calendar fills this in.' })), whenBox, el('button', { className: 'main', textContent: 'Add an event', onclick: () => momentDialog({}, load) })), el('div', { className: 'filters three' }, q, whoBox, el('label', { className: 'tickline' }, all, 'Include events with nobody in them')), box];
}
