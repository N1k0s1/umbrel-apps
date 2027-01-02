import { todoTabs } from './people.js';
import { counts } from './app.js';
import { $, ago, api, appName, ask, cancel, dateOf, dayFrom, el, guard, isoDay, menu, page, plural, say, shortDay, timeText, undoing } from './core.js';
import { readWhen } from './when.js';

export const dueText = (r, today) => (!r.due ? '' : (r.day === today ? 'Today' : r.day === dayFrom(today, 1) ? 'Tomorrow' : r.day === dayFrom(today, -1) ? 'Yesterday' : shortDay(r.day)) + (r.due.length > 10 ? `, ${timeText(r.due)}` : ''));

export const tick = (r, again) => el('button', { className: 'tick', role: 'checkbox', 'aria-checked': String(r.done), 'aria-label': r.title, onclick: guard(async () => { const { id } = await api('reminders/change', { key: r.key, patch: { done: !r.done } }); await again(); counts(); say(r.done ? 'Back on your list.' : 'Ticked off.', undoing(id, again)); }) });

export function reminderRow(r, today, again, small) {
  const note = (r.note || '').split('\n').find((x) => x.trim() && !/^https?:\/\/\S+$/.test(x.trim())), when = r.done ? (r.done_at ? `Done ${ago(r.done_at).toLowerCase()}` : 'Done') : dueText(r, today);
  const about = [when && el('span', { className: !r.done && r.day && r.day < today ? 'late' : '', textContent: when }), !small && r.list, r.repeats && 'Repeats', r.waiting && 'Waiting for your Mac', r.source && `In ${appName(r.source)}`].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]));
  return el('li', {}, r.key ? tick(r, again) : el('span', { className: 'tick off', 'aria-hidden': 'true' }), el(r.key ? 'button' : 'div', { className: 'g', ...(r.key && { onclick: () => remind({ r }, again) }) }, el('span', { className: 'what', textContent: r.title }), note && !small && el('span', { className: 'small soft cut', textContent: note }), about.length ? el('span', { className: 'small soft' }, about) : ''),
    !small && r.person && el('a', { className: 'tag', href: `/people/${r.person.id}`, textContent: r.person.name }), !small && !r.person && r.page && r.page !== '/' && el('a', { className: 'tag', href: r.page, textContent: 'Open' }));
}

/** Makes a reminder, or changes one when given r. path is the page it leads back to. */
export function remind({ r, title = '', person, path }, after) {
  const d = r?.due ? new Date(r.due.length === 10 ? dateOf(r.due) : r.due) : null, today = isoDay(new Date());
  const f = { title: el('input', { value: r?.title ?? title, required: true, maxLength: 500, autocomplete: 'off', placeholder: person ? `Call ${person.name}` : 'Post the form' }), day: el('input', { type: 'date', value: d ? isoDay(d) : '' }), time: el('input', { type: 'time', value: d && r.due.length > 10 ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '' }), note: el('textarea', { value: r?.note || '' }) };
  const evening = new Date().getHours() < 17, quick = [[evening ? 'This evening' : 'Tomorrow evening', dayFrom(today, evening ? 0 : 1), '18:00'], ['Tomorrow morning', dayFrom(today, 1), '09:00'], ['In a week', dayFrom(today, 7), '09:00'], ...(r?.due ? [['No date', '', '']] : [])];
  const due = () => { if (f.time.value && !f.day.value) f.day.value = isoDay(new Date()); return !f.day.value ? null : f.time.value ? new Date(`${f.day.value}T${f.time.value}`).toISOString() : f.day.value; };
  ask(r ? 'Edit reminder' : person ? `Remind me about ${person.name}` : 'New reminder', el('form', { onsubmit: guard(async () => {
    const want = { title: f.title.value.trim(), note: f.note.value.trim(), due: due() }; let id;
    if (r) {
      const same = r.due && want.due && r.due.length > 10 && want.due.length > 10 ? Math.floor(new Date(r.due) / 6e4) === Math.floor(new Date(want.due) / 6e4) : r.due === want.due, patch = { ...(want.title !== r.title && { title: want.title }), ...(want.note !== (r.note || '').trim() && { note: want.note }), ...(!same && { due: want.due }) };
      if (!Object.keys(patch).length) return $('dialog').close();
      ({ id } = await api('reminders/change', { key: r.key, patch }));
    } else ({ id } = await api('reminders/add', { ...want, person: person?.id, page: path && location.origin + path }));
    $('dialog').close(); const again = after || (async () => {}); await again(); counts(); say(r ? 'Saved.' : 'Reminder added. Your Mac passes it on to your phone.', undoing(id, again));
  }) }, el('label', {}, 'Reminder', f.title), el('div', { className: 'seg', style: 'margin-bottom:14px' }, quick.map(([t, day, time]) => el('button', { type: 'button', textContent: t, onclick: () => { f.day.value = day; f.time.value = time; } }))),
    el('div', { className: 'half' }, el('label', {}, 'Day', f.day), el('label', {}, 'Time', f.time)), el('label', {}, 'Note', f.note), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: r ? 'Save' : 'Add' }))));
  f.title.focus();
}

export const remindEmail = (e) => { const id = e.person || location.pathname.match(/^\/people\/(\d+)$/)?.[1]; remind({ title: `Reply to ${e.name ? `${e.name}: ` : ''}${(e.title || 'email').replace(/^((re|fwd?)\s*:\s*)+/i, '')}`, person: id && { id: Number(id), name: e.name || page.querySelector('.phead h1')?.textContent || '' }, path: id ? `/people/${id}?tab=email` : '/replies' }); };

export async function remindersPage() {
  const box = el('div'), pick = el('div', { className: 'glass pick', role: 'group', 'aria-label': 'Show' }); let show = 'open';
  const draw = async () => {
    const l = await api(`reminders?show=${show}`), week = dayFrom(l.today, 7), rows = l.reminders, waiting = rows.filter((r) => r.waiting).length, away = l.mac?.seen_at ? Date.now() - new Date(l.mac.seen_at) : Infinity;
    pick.replaceChildren(...[['open', 'To do'], ['done', 'Done']].map(([k, t]) => el('button', { textContent: t, 'aria-pressed': String(k === show), onclick: guard(async () => { show = k; await draw(); }) })));
    const group = (name, some, cls = '') => some.length ? [el('h2', { className: cls, textContent: `${name} (${some.length})` }), el('ul', { className: 'panel todo' }, some.map((r) => reminderRow(r, l.today, draw)))] : [];
    const why = { lost: 'was changed on your phone afterwards, so the phone\'s version was kept', failed: 'could not be saved to Apple Reminders' };
    const notes = [l.mac?.error && `Your Mac cannot reach Apple Reminders: ${l.mac.error}`, !l.mac && 'Apple Reminders is not connected yet. What you add here waits until it is.', l.mac && !l.mac.error && waiting && away > 5 * 6e4 && `${plural(waiting, 'change')} waiting for your Mac, last seen ${away < 5.4e6 ? plural(Math.round(away / 6e4), 'minute') : ago(l.mac.seen_at) === 'Today' ? plural(Math.round(away / 3.6e6), 'hour') : ''} ${ago(l.mac.seen_at) === 'Today' ? 'ago' : ago(l.mac.seen_at).toLowerCase()}. Your phone gets them once it is on.`, ...l.problems.map((x) => `"${x.title || 'A reminder'}" ${why[x.status]}${x.error ? `: ${x.error}` : '.'}`)].filter(Boolean);
    box.replaceChildren(notes.length ? el('div', { className: 'panel pad notes' }, notes.map((t) => el('p', { textContent: t }))) : '',
      ...(show === 'done' ? group('Done', rows) : [...group('Late', rows.filter((r) => r.day && r.day < l.today)), ...group('Today', rows.filter((r) => r.day === l.today)), ...group('Next 7 days', rows.filter((r) => r.day > l.today && r.day <= week)), ...group('Later', rows.filter((r) => r.day > week)), ...group('No date', rows.filter((r) => !r.day))]),
      rows.length ? '' : el('div', { className: 'panel empty', textContent: show === 'done' ? 'Nothing ticked off yet.' : 'Nothing to do.' }));
  };
  // One line in plain words, such as "call the bank tomorrow 9am". It says what it understood before it is added.
  const line = el('input', { autocomplete: 'off', maxLength: 500, placeholder: 'Call the bank tomorrow 9am', 'aria-label': 'Add a reminder in your own words' }), heard = el('p', { className: 'small onsky', hidden: true, role: 'status' }), read = () => { const w = readWhen(line.value); return { title: w.title.replace(/^./, (c) => c.toUpperCase()), due: w.day ? w.time ? new Date(`${w.day}T${w.time}`).toISOString() : w.day : null, day: w.day }; };
  line.oninput = () => { const r = line.value.trim() && read(); heard.hidden = !r; if (r) heard.textContent = `${r.title || 'Say what to do'}${r.due ? `, ${dueText(r, isoDay(new Date())).toLowerCase()}` : ', no date'}`; };
  const quick = el('form', { className: 'quickadd', onsubmit: guard(async () => { const r = read(); if (!r.title) return; const { id } = await api('reminders/add', { title: r.title, due: r.due }); line.value = ''; heard.hidden = true; show = 'open'; await draw(); counts(); say('Reminder added.', undoing(id, draw)); }) }, line, el('button', { className: 'main', textContent: 'Add' }));
  await draw(); document.title = 'Reminders, Sauron';
  return [todoTabs('/reminders'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Reminders' }), el('p', { textContent: 'The same list as Apple Reminders on your phone.' })), pick, menu('More for reminders', [['Add one with a note', () => remind({ title: line.value.trim() }, draw)]])), quick, heard, box];
}
