import { go } from './app.js';
import { $, addressText, ago, api, appName, ask, birthdayText, cancel, card, dateOf, dayText, el, face, fmt, guard, icon, isoDay, plural, say, undoing } from './core.js';
import { eventDay, momentDialog, momentRow } from './events.js';
import { copyForAi, entry, showChat, waitingRow } from './mail.js';
import { areas, choosePerson, groupPeople, peopleTabs, setAreas } from './people.js';
import { remind, reminderRow } from './reminders.js';
import { rhythmPicker } from './touch.js';

export const TABS = [['overview', 'Overview'], ['email', 'Emails'], ['message', 'Messages'], ['call', 'Calls'], ['meeting', 'Meetings'], ['details', 'Manage']];

export async function personPage(id) {
  let [p, list] = await Promise.all([api(`person?id=${id}`), api('areas')]), keep, todo, tags = []; setAreas(list); if (String(p.id) !== id) history.replaceState(null, '', `/people/${p.id}${location.search}`);
  id = p.id; document.title = `${p.name}, Life Store`;
  const head = el('div'), side = el('aside', { className: 'side', 'aria-label': 'About them' }), tabs = el('div', { className: 'utabs', role: 'tablist' }), body = el('div', { role: 'tabpanel' }); let tab = new URLSearchParams(location.search).get('tab') || 'overview';
  const extras = async () => { [keep, todo] = await Promise.all([api(`touch?person=${id}`), api(`reminders?person=${id}`)]); };
  const again = async () => { p = await api(`person?id=${id}`); await extras(); draw(); if (tab === 'overview') await story(); if (tab === 'details') details(); };
  /** Save, redraw, and offer to undo the change that was just made. */
  const save = async (path, data, message) => { await api(path, data); p = await api(`person?id=${id}`); await extras(); $('dialog').close(); draw(); if (tab === 'details') details(); const last = p.history.find((h) => !h.undone_at); say(message || 'Saved.', last && undoing(last.id, again)); };
  const change = (patch, message) => save('people/change', { id, patch }, message);
  /** A small box for one thing. Every Add and every value on the page opens one of these. */
  const one = (title, inputs, send, remove) => { ask(title, el('form', { onsubmit: guard(send) }, inputs, el('div', { className: 'actions' }, remove && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(remove) }), el('span', { className: 'grow' }), cancel(), el('button', { className: 'main', textContent: 'Save' })))); $('dialog').querySelector('input, textarea')?.focus(); };
  const line = (label, input) => el('label', {}, label, input), box = (value, props = {}) => el('input', { value: value || '', autocomplete: 'off', ...props });

  const EDIT = {
    name: () => { const i = box(p.name, { required: true }); one('Name', line('Name', i), () => change({ name: i.value })); },
    company: () => { const i = box(p.company); one('Company or school', line('Company or school', i), () => change({ company: i.value })); },
    birthday: () => { const [, y, md] = (p.birthday || '').match(/^(\d{4}|-)-(\d\d-\d\d)$/) || [], i = el('input', { type: 'date', value: md ? `${y === '-' ? 2000 : y}-${md}` : '' }), no = el('input', { type: 'checkbox', checked: y === '-' }); one('Birthday', [line('Birthday', i), el('label', { className: 'tickline' }, no, 'I do not know the year')], () => change({ birthday: !i.value ? '' : no.checked ? `--${i.value.slice(5)}` : i.value }), p.birthday && (() => change({ birthday: '' }))); },
    met: () => { const t = el('textarea', { value: p.met || '' }); one('How you met', line('How you met', t), () => change({ met: t.value })); },
    contact: () => { const i = box('', { placeholder: 'Email address or phone number', required: true }); one('Email or phone', line('Email address or phone number', i), () => save('people/address', { person: id, value: i.value })); },
    note: (n) => { const t = el('textarea', { value: n?.body || '', required: true, style: 'min-height:150px' }); one(n ? 'Note' : `A note about ${p.name}`, line('Note', t), () => save('people/note', n ? { id: n.id, body: t.value } : { person: id, body: t.value }), n && (() => save('people/note', { id: n.id, body: '' }, 'Note removed.'))); },
    field: (f) => { const l = box(f?.label, { required: true, placeholder: 'Boat, coffee order, allergy' }), v = box(f?.value, { required: true }); one(f ? f.label : 'Something else', [line('What it is', l), line('Value', v)], () => save('people/field', { person: id, id: f?.id, label: l.value, value: v.value }), f && (() => save('people/field', { person: id, id: f.id, label: f.label, value: '' }, 'Removed.'))); },
    relate: () => { const type = box('', { placeholder: 'Brother, coach, flatmate', list: 'ties' }); choosePerson(`Who does ${p.name} know?`, id, (o) => { if (!type.value.trim()) { type.focus(); throw new Error('Say how they are connected.'); } return save('people/relate', { person: id, other: o.id, type: type.value }); }, el('div', {}, el('datalist', { id: 'ties' }, ['Partner', 'Mum', 'Dad', 'Parent', 'Child', 'Brother', 'Sister', 'Friend', 'Flatmate', 'Colleague', 'Boss', 'Coach', 'Teacher'].map((x) => el('option', { value: x }))), line('How they are connected', type))); },
  };

  function draw() {
    const born = p.birthday?.match(/^(\d{4})-(\d\d)-(\d\d)$/), now = new Date(), age = born && now.getFullYear() - born[1] - (now < new Date(now.getFullYear(), born[2] - 1, born[3]) ? 1 : 0);
    const fact = (name, k, v) => v && el('span', { className: 'fact' }, icon(name), el('span', { className: 'soft', textContent: k }), el('b', {}, v)), mine = p.areas || [];
    const flip = (a) => guard(async () => { await api('people/change', { id, patch: { areas: mine.includes(a) ? mine.filter((x) => x !== a) : [...mine, a] } }); await again(); });
    head.replaceChildren(el('div', { className: 'phead' }, el('span', { className: 'pface' }, face(p.name, true), el('button', { className: 'fav' + (p.favourite ? ' on' : ''), 'aria-pressed': String(p.favourite), 'aria-label': 'Favourite', textContent: p.favourite ? '★' : '☆', onclick: guard(() => change({ favourite: !p.favourite }, p.favourite ? 'Taken off favourites.' : 'Added to favourites.')) })),
      el('div', { className: 'grow' }, el('h1', {}, el('button', { className: 'asis', title: 'Change the name', textContent: p.name, onclick: EDIT.name })), el('p', { className: 'soft', textContent: [p.company, age && `${age} years old`, p.is_me && 'This is you', p.hidden && 'Hidden from your list'].filter(Boolean).join(' \u00b7 ') }),
        el('div', { className: 'pfacts' }, fact('wave', 'Last talked', p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never'), fact('cal', 'Last met', told?.met_at ? ago(told.met_at) : null), fact('gift', 'Birthday', p.birthday && birthdayText(p.birthday)))),
      el('div', { className: 'pdo' }, el('button', { textContent: 'Remind me', onclick: () => remind({ person: p, path: `/people/${id}` }, again) }), el('button', { textContent: 'Copy for AI', onclick: () => copyForAi(p) }), el('button', { className: 'main', textContent: 'Add an event', onclick: () => momentDialog({ with: [{ id, name: p.name }] }, again) }))),
      el('div', { className: 'pgroup' }, areas.slice(0, 5).map((a) => el('button', { className: 'chip' + (mine.includes(a.id) ? p.guessed ? ' guess on' : ' on' : ''), 'aria-pressed': String(mine.includes(a.id)), title: p.guessed && mine.includes(a.id) ? 'A guess from the accounts you talk on. Press to keep it.' : '', textContent: a.name, onclick: p.guessed && mine.includes(a.id) ? guard(async () => { await api('people/change', { id, patch: { areas: mine } }); await again(); }) : flip(a.id) })), el('span', { className: 'bar' }), p.tags.map((t) => el('span', { className: 'chip group' }, el('a', { href: `/people?show=all&tag=${encodeURIComponent(t)}`, textContent: t }), el('button', { className: 'x', 'aria-label': `Take out of ${t}`, textContent: '\u00d7', onclick: guard(() => save('people/group', { ids: [id], tag: t, on: false }, `Out of ${t}.`)) }))), el('button', { className: 'chip add', textContent: '+ Group', onclick: guard(async () => { if (!tags.length) tags = (await api('people?show=favourites')).tags; groupPeople([id], tags, again); }) }),
        !p.hidden && !p.is_me && el('span', { className: 'rhythm' }, icon('again'), rhythmPicker(p, keep, keep.people[0]?.every, (every) => save('touch/set', { person: id, every }, every > 0 ? 'Saved. You will see them when it is time.' : 'Saved.')))));
    const n = { email: p.emails, message: p.messages, call: p.calls, meeting: 0 };
    tabs.replaceChildren(...TABS.filter(([k]) => !(k in n) || n[k]).map(([k, t]) => el('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: guard(() => open(k)) }, t, n[k] ? el('span', { className: 'soft', textContent: n[k].toLocaleString() }) : '')));

    const card = (name, title, add, ...kids) => el('section', { className: 'glass scard' }, el('h2', {}, icon(name), title, add && el('button', { className: 'addbtn', textContent: 'Add', 'aria-label': `Add to ${title}`, onclick: guard(add) })), kids);
    const row = (k, v, edit) => el('button', { className: 'frow', onclick: edit }, el('span', { className: 'small soft', textContent: k }), el('span', { className: 'fv', textContent: v })), chip = (t, edit) => el('button', { className: 'chip add', textContent: `+ ${t}`, onclick: edit }), empty = (t) => el('p', { className: 'small soft none', textContent: t });
    const reach = p.identities.filter((i) => /^(email|phone):/.test(i.key)).slice(0, 5).map((i) => { const mailTo = i.key.startsWith('email:'), v = i.key.slice(6); return el('a', { className: 'frow', href: `${mailTo ? 'mailto' : 'tel'}:${v}`, 'data-full': '' }, el('span', { className: 'small soft', textContent: mailTo ? 'Email' : 'Phone' }), el('span', { className: 'fv', textContent: v })); });
    side.replaceChildren(
      card('user', 'About', null, p.birthday && row('Birthday', birthdayText(p.birthday), EDIT.birthday), p.company && row('Company or school', p.company, EDIT.company), p.met && row('How you met', p.met, EDIT.met), reach, p.fields.map((f) => row(f.label, f.value, () => EDIT.field(f))), el('div', { className: 'chips more' }, !p.birthday && chip('Birthday', EDIT.birthday), !p.company && chip('Company', EDIT.company), !p.met && chip('How you met', EDIT.met), chip('Email or phone', EDIT.contact), chip('Something else', () => EDIT.field()))),
      card('note', 'Notes', () => EDIT.note(), p.notes.length ? p.notes.slice(0, 6).map((x) => el('button', { className: 'frow noted', onclick: () => EDIT.note(x) }, el('span', { className: 'fv', textContent: x.body.length > 300 ? x.body.slice(0, 300) + '...' : x.body }), el('span', { className: 'small soft', textContent: dayText(x.created_at) }))) : empty('Anything worth remembering.')),
      card('users', 'People they know', EDIT.relate, p.relationships.length ? p.relationships.map((r) => el('div', { className: 'frow pal' }, face(r.name), el('a', { className: 'g', href: `/people/${r.other_id}` }, el('b', { className: 'cut', textContent: r.name }), el('span', { className: 'small soft', textContent: r.type })), el('button', { className: 'x', 'aria-label': `Remove ${r.name}`, textContent: '\u00d7', onclick: guard(() => save('people/relate', { remove: r.id }, 'Removed.')) }))) : empty('Family, flatmates, teammates.'), told?.often.length ? el('div', { className: 'often' }, el('span', { className: 'small soft', textContent: 'Often at the same events' }), el('div', { className: 'chips' }, told.often.map((o) => el('a', { className: 'chip', href: `/people/${o.id}`, textContent: o.name })))) : ''),
      card('bell', 'Reminders', () => remind({ person: p, path: `/people/${id}` }, again), todo.reminders.length ? el('ul', { className: 'todo' }, todo.reminders.map((r) => reminderRow(r, todo.today, again, true))) : empty('Nothing to remember.')));
  }

  /** What happened together, by month. Messages and email are one quiet line, because the tabs hold them. */
  let told, months = 12;
  async function story() {
    const [s, r] = await Promise.all([api(`story?id=${id}`), api(`replies?person=${id}`)]); told = s; draw(); if (tab !== 'overview') return;
    const by = new Map(), at = (m) => by.get(m) || by.set(m, { items: [] }).get(m), last = s.latest;
    for (const m of s.months) at(m.month).n = m; for (const e of s.entries) at(isoDay(new Date(e.at)).slice(0, 7)).items.push(e); const today = isoDay(new Date()), soon = [...s.coming, ...s.moments.filter((m) => m.day > today).map((m) => ({ ...m, kind: 'moment' }))]; for (const m of s.moments) if (m.day <= today) at(m.day.slice(0, 7)).items.push({ ...m, kind: 'moment' });
    const all = [...by].sort((a, b) => (a[0] < b[0] ? 1 : -1)), words = (n) => [n?.messages && plural(n.messages, 'message'), n?.emails && plural(n.emails, 'email'), n?.calls && plural(n.calls, 'call')].filter(Boolean).join(', ');
    const go = (n) => guard(() => open(n.messages ? 'message' : n.emails ? 'email' : 'call'));
    const list = el('div', { className: 'months' }), drawMonths = () => list.replaceChildren(...all.slice(0, months).map(([m, { n, items }]) => el('section', {}, el('div', { className: 'mhead' }, el('h3', { textContent: fmt({ month: 'long', year: 'numeric' }).format(dateOf(m + '-01')) }), n && el('button', { className: 'quietline', textContent: words(n), onclick: go(n) })), items.length ? el('ul', { className: 'story' }, items.sort((a, b) => eventDay(b) - eventDay(a)).map((e) => momentRow(e, again))) : '')), all.length > months ? el('p', { className: 'empty' }, el('button', { textContent: 'Show older', onclick: () => { months += 24; drawMonths(); } })) : '');
    drawMonths();
    body.replaceChildren(r.threads.length ? el('div', { className: 'waiting' }, el('h3', { className: 'month', textContent: 'Waiting for your reply' }), r.threads.map((w) => waitingRow(w, again))) : '',
      last ? el('button', { className: 'latest', onclick: guard(() => open(last.kind)) }, icon('wave'), el('span', { className: 'g' }, el('span', { className: 'small soft', textContent: `${last.mine ? 'You' : p.name}, ${ago(last.at).toLowerCase()} on ${appName(last.source)}` }), el('span', { className: 'cut', textContent: last.kind === 'email' ? last.title : (last.snippet || '').replace(/\s+/g, ' ') }))) : '',
      soon.length ? el('section', {}, el('div', { className: 'mhead' }, el('h3', { textContent: 'Coming up' })), el('ul', { className: 'story' }, soon.map((e) => momentRow(e, again)))) : '', all.length ? list : el('p', { className: 'empty', textContent: 'Nothing with them yet. Add an event, or an email address or phone number to connect their messages.' }));
  }

  const q = el('input', { type: 'search', placeholder: `Search everything with ${p.name}`, 'aria-label': `Search everything with ${p.name}` }); let asked = 0, wait;
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(async () => { const text = q.value.trim(), n = ++asked; tabs.hidden = !!text; if (!text) return open(tab); const r = await api(`find?person=${id}&q=${encodeURIComponent(text)}`); if (n === asked) body.replaceChildren(...results(r)); }), 220); };
  async function open(k) { tab = k; draw(); history.replaceState(null, '', `/people/${id}${k === 'overview' ? '' : `?tab=${k}`}`); if (k === 'details') details(); else if (k === 'message') await chats(); else if (k === 'overview') await story(); else await feed(k); }
  /** The newest conversation in each app, ready to read. */
  async function chats() {
    const { entries } = await api(`timeline?id=${id}&kind=message&limit=100`), by = new Map(); for (const e of entries) if (!by.has(e.source)) by.set(e.source, e);
    if (!by.size) return body.replaceChildren(el('p', { className: 'empty', textContent: 'No messages with them.' }));
    const box = el('div'), pick = el('div', { className: 'seg', role: 'group', 'aria-label': 'App', style: 'margin-bottom:12px', hidden: by.size < 2 });
    const see = async (s) => { pick.replaceChildren(...[...by.keys()].map((k) => el('button', { 'aria-pressed': String(k === s), textContent: appName(k), onclick: guard(() => see(k)) }))); box.replaceChildren(); await showChat(by.get(s), box); requestAnimationFrame(() => box.querySelector('.chat').scrollTo(0, 1e6)); };
    await see([...by.keys()][0]); body.replaceChildren(pick, box);
  }
  async function feed(kind) {
    const list = el('div'), more = el('p', { className: 'empty' }); let month = '', panel, offset = 0;
    const next = async () => {
      const r = await api(`timeline?id=${id}&offset=${offset}&kind=${kind}`);
      for (const e of r.entries) { const m = fmt({ month: 'long', year: 'numeric' }).format(new Date(e.at)); if (m !== month) { month = m; panel = el('div', { className: 'panel' }); list.append(el('h3', { className: 'month', textContent: m }), panel); } panel.append(entry(e)); }
      offset = r.next; more.replaceChildren(r.next ? el('button', { textContent: 'Show older', onclick: guard(next) }) : ''); more.hidden = !r.next;
      if (!list.children.length) list.append(el('p', { className: 'empty', textContent: 'Nothing here.' }));
    };
    await next(); body.replaceChildren(list, more);
  }
  function details() {
    const line = (v, ...buttons) => el('div', {}, el('span', { className: 'v' }, v), el('span', { className: 'actions' }, buttons)), act = (t, fn) => el('button', { className: 'plain', textContent: t, onclick: guard(fn) });
    const lines = (rows, empty) => el('div', { className: 'panel lines' }, rows.length ? rows : el('div', { className: 'soft', textContent: empty }));
    const move = (i) => choosePerson(`Whose is ${addressText(i.key)}?`, id, (o) => save('people/address', { move: i.id, to: o.id }, `Moved to ${o.name}.`), el('div', { className: 'actions', style: 'justify-content:flex-start;margin-bottom:10px' }, el('button', { textContent: 'Someone new', onclick: guard(() => save('people/address', { move: i.id, to: 'new' }, 'Moved to a new person.')) }), el('button', { textContent: 'Nobody', onclick: guard(() => save('people/address', { move: i.id }, 'Taken off.')) })));
    body.replaceChildren(
      el('h2', { style: 'margin-top:0', textContent: 'Addresses and numbers' }), el('p', { className: 'small soft', textContent: 'These decide whose messages and emails show here. If one is wrong, move it.' }), lines(p.identities.map((i) => line([addressText(i.key), i.name && i.name !== p.name ? el('span', { className: 'soft', textContent: `  ${i.name}` }) : ''], act('Move', () => move(i)))), 'None yet.'),
      el('h2', { textContent: 'Your changes' }), lines(p.history.map((h) => line([h.label, el('div', { className: 'small soft', textContent: `${ago(h.at)}${h.undone_at ? ', undone' : ''}` })], h.undone_at ? '' : act('Undo', async () => { await api('undo', { id: h.id }); await again(); say('Undone.'); }))), 'You have not changed anything here.'),
      el('h2', { textContent: 'More' }), el('div', { className: 'actions', style: 'justify-content:flex-start' }, el('button', { textContent: 'Merge with someone', onclick: () => choosePerson(`Who else is ${p.name}?`, id, (o) => save('people/merge', { keep: id, other: o.id }, `Merged with ${o.name}.`), el('p', { className: 'soft', textContent: `Their history joins ${p.name}. You can undo it.` })) }), el('button', { textContent: p.hidden ? 'Show in my list' : 'Hide from my list', onclick: guard(() => change({ hidden: !p.hidden }, p.hidden ? 'Back in your list.' : 'Hidden.')) }), el('button', { textContent: p.is_me ? 'This is not me' : 'This is me', onclick: guard(() => change({ is_me: !p.is_me }, p.is_me ? 'Back in your list.' : 'Marked as you.')) })));
  }
  await extras(); if (tab === 'meeting') tab = 'overview'; await open(TABS.some(([k]) => k === tab) ? tab : 'overview'); if (!told) api(`story?id=${id}`).then((s) => { told ||= s; draw(); }, () => {});
  return [peopleTabs('/people'), el('section', { className: 'main-pane phero' }, head), el('div', { className: 'person' }, el('section', { className: 'main-pane' }, el('div', { className: 'ptools' }, tabs, q), body), side)];
}
