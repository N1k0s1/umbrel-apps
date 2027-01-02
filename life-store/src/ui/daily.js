import { go } from './app.js';
import { markdown } from './ask.js';
import { $, api, appName, ask, cancel, card, dateOf, dayFrom, el, fmt, guard, hm, plural, say, shortDate, shortDay, timeText } from './core.js';
import { eventDialog } from './events.js';
import { goalRow } from './goals.js';
import { withWho } from './people.js';
import { tick } from './reminders.js';

/** What to ask for, for one part of life. Saving writes that briefing again. */
async function promptDialog(area, again) {
  const p = await api(`briefing/prompt?for=${encodeURIComponent(area)}`), box = el('textarea', { rows: 14, maxLength: 4000, value: p.prompt, 'aria-label': 'What to write' });
  const back = el('button', { type: 'button', className: 'plain', textContent: 'Put the original back', onclick: () => { box.value = p.original; box.focus(); } });
  ask(`What goes in ${area ? `the ${p.name} briefing` : 'the whole briefing'}`, el('form', { onsubmit: guard(async () => { await api('briefing/prompt', { for: area, prompt: box.value }); $('dialog').close(); await again(); say('Saved. It is being written again.'); }) },
    el('p', { className: 'soft small', textContent: 'Say it the way you would to a person: what to start with, what to leave out, how long, and how it should sound. It can only use what Sauron has.' }), box, el('div', { className: 'actions' }, el('button', { className: 'main', textContent: 'Save and write again' }), cancel(), back)));
}
/** Looks again until the words have changed, for as long as the page is open. */
function watch(area, was, again, tries = 40) { const here = location.pathname + location.search; setTimeout(async () => { if (location.pathname + location.search !== here || !tries) return; const w = (await api(`briefing${area ? `?for=${encodeURIComponent(area)}` : ''}`).catch(() => null))?.written; if (w && w.at !== was && !w.writing) again(); else watch(area, was, again, tries - 1); }, 8000); }
function writtenCard(n, b, area, again) {
  const w = b.written, body = w.body && markdown(el('div', { className: 'told' }), w.body), late = w.writing && Date.now() - new Date(w.asked) > 6 * 60_000;
  const write = el('button', { type: 'button', className: 'plain', textContent: w.body ? 'Write it again' : 'Write it now', disabled: w.writing && !late, onclick: guard(async () => { await api('briefing/write', { for: area }); await again(); }) });
  if (w.writing && !late) watch(area, w.at, again);
  return card(n, 'wide', 'spark', 'Your briefing', el('button', { type: 'button', className: 'end plain', textContent: 'Edit', 'aria-label': 'Edit what goes in this briefing', onclick: guard(() => promptDialog(area, again)) }), body || el('p', { className: 'soft', textContent: w.writing ? 'It is being written. This takes a minute or two.' : 'It is written early each morning. You can also have it now.' }),
    el('div', { className: 'wfoot small soft' }, el('span', { textContent: late ? 'It has not been written yet. The machine that writes it may be off.' : w.writing && w.body ? 'Being written again.' : w.at ? `Written at ${timeText(w.at)}` : '' }), write));
}
function weatherCard(n, w) {
  const t = w.today, bit = (name, value) => el('span', {}, el('span', { className: 'small soft', textContent: name }), el('strong', { textContent: value }));
  return card(n, 'wide', 'sun', `Weather${w.place ? ` in ${w.place}` : ''}`, null, el('div', { className: 'wx' }, el('div', { className: 'wnow' }, el('strong', { textContent: `${w.now.temp}\u00b0` }), el('span', {}, w.now.words, el('span', { className: 'small soft cut', textContent: `${t.low}\u00b0 to ${t.high}\u00b0 today` }))),
    el('div', { className: 'wbits' }, bit('Rain', `${t.rain ?? 0}%`), bit('Wind', `${t.wind} kn ${t.from}`), bit('Gusts', `${t.gusts} kn`), bit('UV', String(t.uv)), bit('Sunset', t.sunset))),
    el('div', { className: 'whours' }, w.hours.map((h) => el('span', {}, el('span', { className: 'small soft', textContent: h.time }), el('strong', { textContent: `${h.temp}\u00b0` }), el('span', { className: 'small', textContent: h.words }), el('span', { className: 'small soft', textContent: `${h.rain ?? 0}%, ${h.wind} kn` })))),
    el('p', { className: 'small soft wtom' }, `Tomorrow: ${w.tomorrow.words.toLowerCase()}, ${w.tomorrow.low}\u00b0 to ${w.tomorrow.high}\u00b0, wind to ${w.tomorrow.wind} kn. `, el('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer', textContent: 'Open-Meteo' })));
}

/** The day ahead, for everything or for one part of life. The push each morning opens it. */
export async function briefingPage() {
  document.title = 'Briefing, Sauron'; const area = new URLSearchParams(location.search).get('for') || '', b = await api(`briefing${area ? `?for=${encodeURIComponent(area)}` : ''}`), again = () => go(location.pathname + location.search, true);
  const tabs = el('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Part of life' }, [{ id: '', name: 'Everything' }, ...b.areas].map((a) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(a.id === area), textContent: a.name, onclick: () => go(`/briefing${a.id ? `?for=${encodeURIComponent(a.id)}` : ''}`, true) })));
  const list = (rows) => el('ul', {}, rows), line = (when, what, cls = '', more) => el('li', { className: `li ${cls}` }, when !== null && el('span', { className: 'when', textContent: when }), what, more);
  const days = b.events.map((e) => line(e.all_day ? 'All day' : e.from < b.today ? `Until ${timeText(e.end_at)}` : timeText(e.at), el('span', { className: 'g stack' }, el('button', { className: 'mtitle', textContent: e.title || 'No title', onclick: guard(() => eventDialog(e.ref, again)) }), withWho(e.people))));
  const due = b.reminders.map((r) => line(r.day < b.today ? shortDate(r.day) : r.due.length > 10 ? timeText(r.due) : 'Today', el('span', { className: 'g', textContent: r.title }), r.day < b.today ? 'late' : '', r.key && tick(r, again)));
  const said = (x) => { const to = x.kind === 'mail' && !x.person ? '/replies' : x.person ? `/people/${x.person.id}${x.kind === 'mail' ? '?tab=email' : x.kind === 'text' ? '?tab=message' : ''}` : null, about = [x.person?.name, x.due && (x.due < b.today ? `was due ${shortDate(x.due)}` : x.due === b.today ? 'today' : `by ${shortDate(x.due)}`)].filter(Boolean).join(' \u00b7 '); return line(null, el(to ? 'a' : 'span', { className: 'g', ...(to && { href: to }) }, x.title, about && el('span', { className: 'small soft cut', textContent: about }))); };
  const chats = b.fresh.chats.map((c) => line(null, el('span', { className: 'g' }, c.name, el('span', { className: 'small soft cut', textContent: appName(c.source) })), '', el('span', { className: 'soft', textContent: plural(c.n, 'message') })));
  let n = 0; const part = (icon, title, rows, end, wide) => rows.length && card(n++, wide ? 'wide' : '', icon, title, end || null, list(rows));
  const y = b.yesterday, numbers = y ? [['Steps', y.steps && Math.round(y.steps).toLocaleString()], ['Phone', y.phone_minutes && hm(y.phone_minutes)], ['Computer', y.screen_minutes && hm(y.screen_minutes)], ['Coding', y.coding_minutes && hm(y.coding_minutes)], ['Messages', y.messages && y.messages.toLocaleString()]].filter(([, v]) => v) : [];
  const parts = [writtenCard(n++, b, area, again), b.weather && weatherCard(n++, b.weather), b.one_thing && card(n++, 'wide', 'spark', 'You said today\u2019s one thing is', null, el('p', { className: 'onething', textContent: b.one_thing })),
    part('cal', 'Today', days), part('gift', 'Birthdays', b.birthdays.map((p) => line(p.day === b.today ? 'Today' : shortDay(p.day), el('a', { className: 'g', href: `/people/${p.id}`, textContent: p.turns ? `${p.name} turns ${p.turns}` : p.name })))), part('bell', 'Due', due, el('a', { className: 'end', href: '/reminders', textContent: 'All' })), part('reply', 'Waiting for you to reply', b.reply.map(said), el('a', { className: 'end', href: '/replies', textContent: 'All email' })), part('ring', 'You said you would', b.promised.map(said)), part('again', 'Waiting on them', b.waiting.map(said)),
    part('trend', 'Goals', b.goals.map((g) => goalRow(g, b.today, again)), el('a', { className: 'end', href: '/goals', textContent: 'All' })), part('wave', 'Since last night', [...(b.fresh.emails ? [line(null, el('span', { className: 'g', textContent: 'Email' }), '', el('span', { className: 'soft', textContent: plural(b.fresh.emails, 'email') }))] : []), ...chats]), numbers.length > 0 && card(n++, '', 'trend', 'Yesterday', null, el('div', { className: 'wbits' }, numbers.map(([k, v]) => el('span', {}, el('span', { className: 'small soft', textContent: k }), el('strong', { textContent: v })))))].filter(Boolean);
  const d = dateOf(b.today);
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(d) }), el('p', { className: 'soft', textContent: b.sleep ? `You slept ${hm(b.sleep.hours * 60)}.` : 'Your briefing.' }))), tabs,
    el('div', { className: 'brief' }, parts.length ? parts : el('p', { className: 'panel empty wide', textContent: 'Nothing here today.' })), el('p', { className: 'briefmore small' }, el('a', { className: 'button onscene', href: `/journal?day=${dayFrom(b.today, -1)}`, textContent: 'What you wrote yesterday' }))];
}
