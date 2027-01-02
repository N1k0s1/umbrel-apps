import { counts, go, known, route } from './app.js';
import { $, addressText, ago, api, appName, ask, cancel, el, face, guard, options, say, starred, undoing } from './core.js';

/** The pages inside one part of the app. The last word in each is the count it shows. */
const subTabs = (label, pages) => (on) => el('div', { className: 'glass pick sub', role: 'navigation', 'aria-label': label }, pages.map(([href, t, short, count]) => el('a', { href, 'aria-current': href === on ? 'page' : null }, el('span', { className: 'long', textContent: t }), el('span', { className: 'short', textContent: short }), count && el('span', { className: 'count', 'data-count': count, hidden: !known[count], textContent: known[count] || '' }))));
export const peopleTabs = subTabs('People', [['/people', 'Everyone', 'All'], ['/touch', 'Keep in touch', 'In touch'], ['/faces', 'Faces', 'Faces'], ['/matches', 'Same person?', 'Same?', 'matches']]);
export const todoTabs = subTabs('Reminders', [['/reminders', 'Reminders', 'Reminders', 'reminders'], ['/replies', 'Needs reply', 'Needs reply', 'replies']]);

export const personRow = (p, props = {}) => el('a', { className: 'row', href: `/people/${p.id}`, ...props }, face(p.name, false, p.id),
  el('span', { className: 'what' }, el('strong', {}, p.name, starred(p)), el('span', { className: 'small soft' }, [p.company, ...(p.tags || [])].filter(Boolean).join(', '))),
  el('span', { className: 'right small soft' }, ago(p.last_at), el('br'), p.last_at ? appName(p.last_source) : ''));

/** Parts of life and their names, kept from the last list. */
export let areas = []; export const setAreas = (list) => { areas = list; };
export const areaName = (id) => areas.find((a) => a.id === id)?.name || id;

export function addSomebody() {
  const name = el('input', { required: true, autocomplete: 'off' });
  ask('Add somebody', el('form', { onsubmit: guard(async () => { const { id } = await api('people/add', { name: name.value }); await go(`/people/${id}`); }) }, el('label', {}, 'Name', name), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' })))); name.focus();
}

export function choosePerson(title, not, then, extra) {
  const q = el('input', { type: 'search', placeholder: 'Search for a person', 'aria-label': 'Search for a person' }), out = el('div', { className: 'panel' }); let n = 0, wait;
  const find = guard(async () => { const m = ++n, { people } = await api('people?show=all&sort=last' + (q.value.trim() ? `&q=${encodeURIComponent(q.value.trim())}` : '')); if (m === n) out.replaceChildren(...people.filter((p) => p.id !== not).slice(0, 30).map((p) => el('button', { className: 'row', type: 'button', onclick: guard(() => then(p)) }, face(p.name, false, p.id), el('span', { className: 'what' }, el('strong', { textContent: p.name }), el('span', { className: 'small soft', textContent: p.company || '' })), el('span', { className: 'small soft', textContent: ago(p.last_at) })))); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(find, 180); }; ask(title, extra || '', q, out, el('div', { className: 'actions' }, cancel())); find(); q.focus();
}

/** People as chips, with a search to add more. changed(person, added) runs on each change, and can refuse by throwing. */
export function whoPicker(start, changed = async () => {}) {
  const chosen = [...start], chips = el('div', { className: 'chips' }), q = el('input', { type: 'search', placeholder: 'Add somebody', 'aria-label': 'Add somebody', autocomplete: 'off' }), out = el('div', { className: 'panel found', hidden: true }); let n = 0, wait;
  const draw = () => chips.replaceChildren(...chosen.map((p) => el('span', { className: 'tag' }, el('a', { href: `/people/${p.id}`, textContent: p.name }), !p.fixed && el('button', { type: 'button', className: 'x', 'aria-label': `Take ${p.name} off`, textContent: '\u00d7', onclick: guard(async () => { await changed(p, false); chosen.splice(chosen.indexOf(p), 1); draw(); }) }))));
  const find = guard(async () => { const m = ++n, text = q.value.trim(); if (!text) { out.hidden = true; return; } const { people } = await api(`people?show=all&sort=last&q=${encodeURIComponent(text)}`); if (m !== n) return; out.hidden = false; out.replaceChildren(...people.filter((p) => !chosen.some((c) => c.id === p.id)).slice(0, 6).map((p) => el('button', { className: 'row', type: 'button', onclick: guard(async () => { const one = { id: p.id, name: p.name }; await changed(one, true); chosen.push(one); q.value = ''; out.hidden = true; draw(); q.focus(); }) }, face(p.name, false, p.id), el('span', { className: 'what' }, el('strong', { textContent: p.name }), el('span', { className: 'small soft', textContent: p.company || '' })), el('span', { className: 'small soft', textContent: ago(p.last_at) }))), people.length ? '' : el('p', { className: 'soft small', style: 'padding:10px 16px;margin:0', textContent: 'Nobody matches that.' })); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(find, 180); }; q.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); out.querySelector('button')?.click(); } };
  draw(); return { node: el('div', { className: 'who-pick' }, chips, q, out), chosen };
}

/** "With Ann, Bo and you", each one a link. */
export const withWho = (people) => people?.length ? el('span', { className: 'small soft with' }, 'With ', people.slice(0, 12).flatMap((p, i) => [i ? ', ' : '', el('a', { href: `/people/${p.id}`, textContent: p.name })]), people.length > 12 ? ` and ${people.length - 12} more` : '', ' and you') : null;

/** The groups and parts of life several people can be put in at once. */
export function groupPeople(ids, tags, then) {
  const name = el('input', { list: 'groups', required: true, autocomplete: 'off', placeholder: 'Sailing, rowing club, family' }), send = async (tag) => { const { id } = await api('people/group', { ids, tag }); $('dialog').close(); await then(); say(`Added to ${tag}.`, undoing(id, then)); };
  ask(ids.length > 1 ? `Add ${ids.length} people to a group` : 'Add to a group', el('form', { onsubmit: guard(() => send(name.value.trim())) }, el('datalist', { id: 'groups' }, tags.map((t) => el('option', { value: t.tag }))), el('label', {}, 'Group', name), tags.length ? el('div', { className: 'chips', style: 'margin-bottom:14px' }, tags.slice(0, 14).map((t) => el('button', { type: 'button', className: 'chip', textContent: t.tag, onclick: guard(() => send(t.tag)) }))) : '', el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' })))); name.focus();
}

/** One person saved several times becomes one. The fullest name is offered first, then whoever was talked to last. */
export function mergePeople(list, then) {
  const best = [...list].sort((a, b) => /\s/.test(b.name.trim()) - /\s/.test(a.name.trim()) || new Date(b.last_at || 0) - new Date(a.last_at || 0))[0]; let keep = best.id;
  const send = guard(async () => { const { id } = await api('people/merge', { keep, others: list.map((p) => p.id).filter((x) => x !== keep) }), name = list.find((p) => p.id === keep).name; $('dialog').close(); await then(true); counts(); say(`Merged into ${name}.`, undoing(id, async () => { await then(true); counts(); })); });
  ask(`Merge ${list.length} people`, el('form', { onsubmit: send }, el('p', { className: 'soft', textContent: 'Which one do you want to keep? Messages, notes and groups from the rest move to them. You can undo it.' }),
    el('div', { className: 'panel mergelist', role: 'radiogroup', 'aria-label': 'Keep' }, list.map((p) => el('label', {}, el('input', { type: 'radio', name: 'keep', checked: p.id === keep, onchange: () => { keep = p.id; } }), face(p.name, false, p.id), el('span', { className: 'g' }, el('strong', { className: 'cut', textContent: p.name }), el('span', { className: 'small soft cut', textContent: [p.email, p.phone, p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never talked'].filter(Boolean).join(' \u00b7 ') }))))),
    el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Merge' }))));
}

/** Kept while moving between people, so Back returns to the same list. */
export const view = { show: 'talked', sort: localStorage.sort || 'last', area: '', group: '', q: '', shown: 80 };

export async function peoplePage() {
  const wanted = new URLSearchParams(location.search); if ([...wanted].length) { Object.assign(view, { show: wanted.get('show') || 'talked', area: wanted.get('area') || '', q: wanted.get('q') || '', group: wanted.get('tag') ? `t:${wanted.get('tag')}` : wanted.get('company') ? `c:${wanted.get('company')}` : '' }); history.replaceState(null, '', '/people'); }
  const table = el('div', { className: 'panel table' }), bar = el('div', { className: 'glass selbar', hidden: true }), picked = new Map(); let got, asked = 0, wait;
  const q = el('input', { type: 'search', placeholder: 'Search names, companies, addresses', 'aria-label': 'Search people', value: view.q });
  const show = el('select', { 'aria-label': 'Show' }, options([['talked', 'People I talk to'], ['favourites', 'Favourites'], ['all', 'Everybody'], ['other', 'Not people'], ['hidden', 'Hidden']], view.show)), sort = el('select', { 'aria-label': 'Sort by' }, options([['last', 'Last talked'], ['most', 'Most in 90 days'], ['name', 'Name'], ['added', 'Newest']], view.sort)), area = el('select', { 'aria-label': 'Relationship' }), group = el('select', { 'aria-label': 'Group or company' });
  let choosing = false; const choose = (on) => { choosing = on; table.classList.toggle('choosing', on); if (!on) { picked.clear(); draw(); drawBar(); } tools(); };
  const filters = el('div', { className: 'filters folded4' }, q, show, area, group, sort), fold = el('button', { type: 'button', className: 'onscene', 'aria-expanded': 'false', onclick: () => { const on = filters.classList.toggle('unfolded'); fold.setAttribute('aria-expanded', String(on)); } }), pickB = el('button', { type: 'button', className: 'onscene', onclick: () => choose(!choosing) });
  /** On a phone the four menus are behind one button, which says what is chosen. */
  const tools = () => { const said = [view.show !== 'talked' && show.selectedOptions[0]?.textContent, view.area && areaName(view.area), view.group && view.group.slice(2), view.sort !== 'last' && sort.selectedOptions[0]?.textContent].filter(Boolean); fold.textContent = said.length ? `Filter: ${said.join(', ')}` : 'Filter'; pickB.textContent = choosing ? 'Stop choosing' : 'Choose'; };
  const row = (p) => { const box = el('input', { type: 'checkbox', checked: picked.has(p.id), 'aria-label': `Select ${p.name}`, onchange: () => { if (box.checked) picked.set(p.id, p); else picked.delete(p.id); drawBar(); } });
    return el('div', { className: 'prow' }, el('label', { className: 'tickbox' }, box), el('a', { className: 'pname', href: `/people/${p.id}` }, face(p.name, false, p.id), el('span', {}, el('strong', { className: 'cut' }, p.name, starred(p)), p.company && el('span', { className: 'small soft cut', textContent: p.company }))), el('span', { className: 'pgroups' }, p.areas.slice(0, 3).map((a) => el('span', { className: 'chip mini-chip' + (p.guessed ? ' guess' : ''), title: p.guessed ? 'A guess from the accounts you talk on' : '', textContent: areaName(a) })), p.tags.slice(0, 3).map((t) => el('span', { className: 'chip mini-chip group', textContent: t }))),
      el('span', { className: 'small soft cut pmail', textContent: p.email || '' }), el('span', { className: 'small soft cut pphone', textContent: p.phone || '' }), el('span', { className: 'small soft plast' }, ago(p.last_at), p.last_at ? el('span', { className: 'cut', textContent: appName(p.last_source) }) : '')); };
  const draw = () => {
    const rows = got.people.slice(0, view.shown), fav = view.show !== 'favourites' && !view.q ? rows.filter((p) => p.favourite) : [], rest = rows.filter((p) => !fav.includes(p)), part = (t, n) => el('h3', { className: 'thead' }, t, el('span', { className: 'soft', textContent: n.toLocaleString() }));
    table.replaceChildren(...(fav.length ? [part('Favourites', fav.length), ...fav.map(row)] : []), ...(rest.length ? [part(fav.length ? 'Everybody else' : 'People', got.people.length - fav.length), ...rest.map(row)] : []),
      got.people.length > view.shown ? el('p', { className: 'empty' }, el('button', { textContent: `Show more of ${got.people.length.toLocaleString()}`, onclick: () => { view.shown += 200; draw(); } })) : got.people.length ? '' : el('p', { className: 'empty', textContent: view.q || view.group || view.area ? 'Nobody matches that.' : view.show === 'talked' ? 'Nobody yet. People appear here once your contacts, messages or email have synced.' : 'Nobody here yet.' }));
  };
  const drawBar = () => {
    bar.hidden = !picked.size; const ids = [...picked.keys()], put = (a) => guard(async () => { const { id } = await api('people/group', { ids, area: a }); await load(); say(`Marked as ${areaName(a)}.`, undoing(id, load)); });
    bar.replaceChildren(el('b', { textContent: `${picked.size} selected` }), el('button', { className: 'main', textContent: 'Add to a group', onclick: () => groupPeople(ids, got.tags, load) }), picked.size > 1 && picked.size < 12 && el('button', { textContent: 'Merge', onclick: () => mergePeople([...picked.values()], (clear) => { if (clear) picked.clear(); return load(); }) }), ...areas.slice(0, 4).map((a) => el('button', { textContent: a.name, onclick: put(a.id) })), el('button', { textContent: view.show === 'other' ? 'They are people' : 'Not people', onclick: guard(async () => { const yes = view.show === 'other'; await api('people/real', { ids, real: yes }); picked.clear(); await load(); say(yes ? 'Back in your list.' : 'Left out of your list. Find them under Not people.'); }) }), el('button', { className: 'plain', textContent: 'Clear', onclick: () => { picked.clear(); draw(); drawBar(); } }));
  };
  const load = async () => {
    const n = ++asked, [kind, what] = [view.group[0], view.group.slice(2)], r = await api('people?' + new URLSearchParams({ show: view.show, sort: view.sort, ...(view.q && { q: view.q }), ...(view.area && { area: view.area }), ...(kind === 't' && { tag: what }), ...(kind === 'c' && { company: what }) })); if (n !== asked) return;
    got = r; areas = r.areas; area.replaceChildren(...options([['', 'Any relationship'], ...areas.map((a) => [a.id, a.name])], view.area));
    group.replaceChildren(...options([['', 'Any group']], view.group), r.tags.length ? el('optgroup', { label: 'Groups' }, options(r.tags.map((t) => [`t:${t.tag}`, `${t.tag} (${t.n})`]), view.group)) : '', r.companies.length ? el('optgroup', { label: 'Companies' }, options(r.companies.map((c) => [`c:${c.company}`, `${c.company} (${c.n})`]), view.group)) : ''); if (view.group && group.value !== view.group) { group.append(el('option', { value: view.group, textContent: what, selected: true })); }
    draw(); drawBar(); tools();
  };
  const changed = guard(async () => { Object.assign(view, { show: show.value, sort: sort.value, area: area.value, group: group.value, q: q.value.trim(), shown: 80 }); localStorage.sort = sort.value; await load(); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(changed, 180); }; for (const s of [show, sort, area, group]) s.onchange = changed;
  await load(); document.title = 'People, Sauron';
  return [peopleTabs('/people'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'People' })), el('button', { className: 'main', textContent: 'Add somebody', onclick: addSomebody })), filters, el('div', { className: 'peopletools' }, fold, pickB), table, bar];
}

export async function matchesPage() {
  const rows = await api('matches'); document.title = 'Same person?, Sauron';
  const side = (id, name, keys) => el('div', {}, el('a', { href: `/people/${id}`, textContent: name }), el('div', { className: 'small soft' }, (keys || []).slice(0, 5).map((k) => el('div', { textContent: addressText(k) }))));
  const list = el('div', {}, rows.slice(0, 50).map((m) => { const box = el('div', { className: 'panel pad', style: 'margin-bottom:12px' }), decide = (same) => guard(async () => { const { id } = await api('matches/decide', { id: m.id, same }); box.remove(); counts(); say(same ? 'Merged.' : 'Kept apart.', guard(async () => { await api('undo', { id }); await route(); say('Undone.'); })); if (!list.children.length) await route(); }); box.append(el('p', { className: 'small soft', style: 'margin:0 0 8px', textContent: m.reason }), el('div', { className: 'pair' }, side(m.a_id, m.a_name, m.a_keys), side(m.b_id, m.b_name, m.b_keys)), el('div', { className: 'actions' }, el('button', { textContent: 'Different people', onclick: decide(false) }), el('button', { className: 'main', textContent: 'Same person', onclick: decide(true) }))); return box; }));
  return [peopleTabs('/matches'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Same person?' }), el('p', { className: 'soft', textContent: 'These look like one person saved twice. Check before joining them. The people you talk to most come first.' }))), rows.length ? list : el('div', { className: 'panel empty', textContent: 'Nothing to check.' })];
}
