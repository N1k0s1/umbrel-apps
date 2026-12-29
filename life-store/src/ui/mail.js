import { counts } from './app.js';
import { $, api, appName, ask, cancel, dayText, el, face, fullDay, guard, icon, marked, plural, say, shortDate, shortDay, timeText, toClipboard } from './core.js';
import { areaName, areas, personRow, setAreas, todoTabs } from './people.js';
import { remindEmail } from './reminders.js';

export function entry(e) {
  const holds = ['email', 'message'].includes(e.kind), out = el('div', { className: 'open', hidden: true });
  const title = e.kind === 'message' ? e.count ? `${appName(e.source)}, ${plural(e.count, 'message')}` : e.title || appName(e.source)  : e.title, often = e.repeats && `${e.repeats}${e.count > 1 ? `, ${e.count} so far` : ''}`, first = e.kind === 'message' && e.mine ? 'You: ' : e.kind === 'email' && e.mine ? 'You wrote: ' : '';
  const b = el('button', { 'aria-expanded': 'false', onclick: guard(async () => { if (!out.hidden) { out.hidden = true; b.setAttribute('aria-expanded', 'false'); return; } if (!out.children.length) await (e.kind === 'email' ? showThread(e, out) : e.kind === 'message' ? showChat(e, out) : showItem(e, out)); out.hidden = false; b.setAttribute('aria-expanded', 'true'); out.querySelector('.chat')?.scrollTo(0, 1e6); }) },
    el('span', { className: 'small soft' }, dayText(e.at), el('br'), timeText(e.at)), el('span', {}, el('span', { className: 't' + (e.unread ? ' new' : ''), textContent: title }), often && el('span', { className: 'small soft', textContent: `  ${often}` }), holds || e.snippet ? el('span', { className: 's', textContent: null }, first, marked((e.snippet || '').replace(/\s+/g, ' '))) : ''), el('span', { className: 'right small soft', textContent: { email: e.mine ? 'Sent' : e.unread ? 'Unread' : 'Email', message: e.count ? '' : appName(e.source), call: 'Call', meeting: 'Meeting', event: 'Calendar' }[e.kind] ?? appName(e.kind) }));
  return el('div', { className: 'entry', 'data-kind': e.kind }, b, out);
}

export async function showThread(e, out) {
  const mails = await api(`thread?ref=${e.ref}`);
  out.append(...mails.map((m) => { const text = (m.body || '').trim(), cut = text.search(/^\s*(On .{5,200}wrote:|-{2,}\s*(Original|Forwarded) message|From: .+\n(Sent|Date): )/ms), own = cut > 0 ? text.slice(0, cut).trim() : text; return el('div', { className: 'letter' }, el('div', { className: 'from' }, el('strong', { textContent: m.mine ? 'You' : (m.from || '').replace(/<.*/, '').replace(/"/g, '').trim() || m.from }), el('span', { className: 'small soft', textContent: `${fullDay(m.at)}, ${timeText(m.at)}` })), el('div', { className: 'body', textContent: own }), cut > 0 && el('details', {}, el('summary', { textContent: 'Earlier text' }), el('div', { className: 'body', textContent: text.slice(cut) })), m.attachments?.length ? el('p', { className: 'small soft', textContent: `Attached: ${m.attachments.join(', ')}` }) : ''); }),
    mails.at(-1).url && el('p', { style: 'margin-top:12px' }, el('a', { href: mails.at(-1).url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open in Gmail to reply' }), !e.waiting && el('button', { className: 'plain', textContent: 'Remind me', onclick: () => remindEmail(e) })));
}

export async function showChat(e, out) {
  const box = el('div', { className: 'chat', tabIndex: 0, 'aria-label': 'Messages' }), up = el('p'); let first = null;
  const bubbles = (ms) => { let day; return ms.flatMap((m) => { const d = fullDay(m.at), head = d !== day ? el('div', { className: 'day', textContent: d }) : ''; day = d; return [head, el('div', { className: 'bubble' + (m.mine ? ' mine' : ''), title: timeText(m.at), textContent: m.body })]; }); };
  const load = async () => { const r = await api(`chat?ref=${e.ref}${first ? `&before=${encodeURIComponent(first)}` : ''}`), h = box.scrollHeight; box.prepend(...bubbles(r.messages)); box.scrollTop += box.scrollHeight - h; first = r.older; up.replaceChildren(first ? el('button', { className: 'plain', textContent: 'Show earlier messages', onclick: guard(load) }) : ''); };
  await load(); out.append(up, box);
}

export function showItem(e, out) { out.append(el('p', { textContent: `${fullDay(e.at)}, ${timeText(e.at)}${e.end_at ? ` to ${timeText(e.end_at)}` : ''}` }), e.snippet ? el('p', { className: 'body soft', textContent: e.snippet }) : '', e.url ? el('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer', textContent: `Open in ${appName(e.source)}` }) : ''); }

export function results(r) {
  const names = (h) => h.people?.length ? el('div', { className: 'small', style: 'padding:0 16px 10px' }, h.people.slice(0, 4).map((p) => el('a', { className: 'tag', href: `/people/${p.id}`, textContent: p.name }))) : '';
  const part = (title, kids) => kids.length ? [el('h3', { className: 'month', textContent: title }), el('div', { className: 'panel', style: 'margin-bottom:22px' }, kids)] : [];
  const all = [...part('People', (r.people || []).map((p) => personRow(p))), ...part('Your events', (r.moments || []).map((m) => el('a', { className: 'row', href: '/events' }, el('span', { className: 'dot own' }, icon('spark')), el('span', { className: 'what' }, el('strong', { textContent: m.title }), el('span', { className: 'small soft', textContent: [m.people && `With ${m.people}`, m.place].filter(Boolean).join(' \u00b7 ') })), el('span', { className: 'small soft', textContent: shortDate(m.day) })))), ...part('Your journal', (r.days || []).map((d) => el('a', { className: 'row', href: `/journal?day=${d.day}` }, el('span', { className: 'dot own' }, icon('book')), el('span', { className: 'what' }, el('strong', { textContent: shortDay(d.day) }), el('span', { className: 'soft' }, marked(d.snippet))), ''))), ...part('Notes and lists', (r.pages || []).map((k) => el('a', { className: 'row', href: `/knowledge?note=${k.id}` }, el('span', { className: 'dot own' }, icon('note')), el('span', { className: 'what' }, el('strong', { textContent: k.title }), el('span', { className: 'soft' }, marked(k.snippet || ''))), ''))), ...part('About people', r.notes.map((n) => el('a', { className: 'row', href: `/people/${n.person}` }, face(n.name), el('span', { className: 'what' }, el('strong', { textContent: n.name }), el('span', { className: 'soft', textContent: n.value })), ''))), ...part(r.hits.length === 50 ? 'Best 50 matches' : plural(r.hits.length, 'match', 'matches'), r.hits.map((h) => el('div', { className: 'entry' }, ...entry(h).childNodes, names(h))))];
  return all.length ? all : [el('div', { className: 'panel empty', textContent: 'Nothing matches that. Try fewer or different words.' })];
}

export async function searchPage() {
  const at = new URLSearchParams(location.search), q = el('input', { type: 'search', placeholder: 'Search everything', 'aria-label': 'Search everything', value: at.get('q') || '' }), out = el('div');
  const kind = el('select', { 'aria-label': 'Kind' }, [['', 'Everything'], ['message', 'Messages'], ['email', 'Emails'], ['meeting', 'Meetings'], ['event', 'Calendar'], ['note', 'Notes'], ['ai-chat', 'AI chats'], ['file', 'Files'], ['page', 'Browsing']].map(([v, t]) => el('option', { value: v, textContent: t, selected: v === (at.get('kind') || '') })));
  const copy = el('button', { textContent: 'Copy for AI', hidden: true, onclick: guard(async () => { const r = await api(`write?q=${encodeURIComponent(q.value.trim())}`); await toClipboard(r.text); say(`Copied ${plural(r.records, 'result')}.`); }) }); let n = 0, wait;
  const load = async () => { const text = q.value.trim(), mine = ++n; history.replaceState(null, '', '/search' + (text ? `?${new URLSearchParams({ q: text, ...(kind.value && { kind: kind.value }) })}` : '')); copy.hidden = !text; if (!text) return out.replaceChildren(el('div', { className: 'panel empty', textContent: 'Messages, emails, meetings, notes, files, browsing and AI chats, all at once. Put "quotes" around an exact phrase.' })); const r = await api(`find?q=${encodeURIComponent(text)}${kind.value ? `&kind=${kind.value}` : ''}`); if (mine === n) out.replaceChildren(...results(r)); };
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(load), 350); }; kind.onchange = guard(load); await load(); document.title = 'Search, Life Store'; setTimeout(() => q.focus());
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Search' })), copy), el('div', { className: 'tools' }, q, kind), out];
}

export function copyForAi(p) {
  const days = el('select', {}, [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year'], ['0', 'Everything']].map(([v, t]) => el('option', { value: v, textContent: t, selected: v === '90' })));
  const parts = [['note', 'Notes and details'], ['message', 'Messages'], ['email', 'Emails'], ['meeting', 'Calls and meetings']].map(([v, t]) => { const i = el('input', { type: 'checkbox', value: v, checked: true }); return { i, row: el('label', {}, i, t) }; });
  const size = el('p', { className: 'small soft', textContent: 'Working out the size.' }), copy = el('button', { type: 'button', className: 'main', textContent: 'Copy' }), save = el('button', { type: 'button', textContent: 'Download' }); let text = '', n = 0;
  const load = guard(async () => { const mine = ++n, on = parts.filter((x) => x.i.checked).map((x) => x.i.value); copy.disabled = save.disabled = true; if (!on.length) { size.textContent = 'Choose at least one thing.'; return; } const r = await api(`write?person=${p.id}&days=${days.value}&parts=${on}`); if (mine !== n) return; text = r.text; size.textContent = `${plural(r.records, 'record')}, about ${plural(Math.max(1, Math.round(text.split(/\s+/).length / 100) * 100), 'word')}.${r.cut ? ' Too long for all of it, so the oldest is left out.' : ''}`; copy.disabled = save.disabled = false; });
  copy.onclick = guard(async () => { await toClipboard(text); $('dialog').close(); say('Copied. Paste it into your assistant.'); });
  save.onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: `${p.name}.md` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  days.onchange = load; for (const x of parts) x.i.onchange = load;
  ask(`Copy ${p.name} for AI`, el('p', { className: 'soft', textContent: 'This holds private messages from other people. Only paste it somewhere you trust.' }), el('label', {}, 'How far back', days), el('div', { className: 'checks' }, parts.map((x) => x.row)), size, el('div', { className: 'actions' }, cancel(), save, copy)); load();
}

/** One waiting email. changed() runs after it is dealt with, and again if that is undone. */
export function waitingRow(w, changed) {
  const base = entry({ ...w, kind: 'email', title: w.title, mine: false, waiting: true }), out = base.querySelector('.open'), button = base.querySelector('button'), later = (d) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(8, 0, 0, 0); return t.toISOString(); };
  if (w.ask) button.querySelector('.t').before(el('span', { className: 'wants', textContent: w.ask }), el('br'));
  if (w.name) button.querySelector('.t').before(el('span', { className: 'small soft', textContent: w.name }), el('br'));
  const act = (label, path, body, message, cls = '') => el('button', { className: cls, textContent: label, onclick: guard(async () => { const { id } = await api(path, body); await changed(); counts(); say(message, guard(async () => { await api('undo', { id }); await changed(); counts(); say('Undone.'); })); }) });
  const bar = el('div', { className: 'under', style: 'padding:0 16px 14px' }, act('Done', 'replies/mark', { ref: w.ref, what: 'done' }, 'Done. It comes back if they write again.'), act('Tomorrow', 'replies/mark', { ref: w.ref, what: 'snooze', until: later(1) }, 'Back tomorrow at 8am.'), act('Next week', 'replies/mark', { ref: w.ref, what: 'snooze', until: later(7) }, 'Back in a week.'), el('button', { textContent: 'Remind me', onclick: () => remindEmail(w) }),
    w.url && el('a', { href: w.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Reply in Gmail' }), el('span', { style: 'flex:1' }), w.person && location.pathname !== `/people/${w.person}` && el('a', { className: 'small', href: `/people/${w.person}`, textContent: 'Their page' }), act('Never show this sender', 'replies/never', { ref: w.ref }, 'You will not see them here again.', 'plain small'));
  base.append(bar); out.after(bar); return base;
}

export async function repliesPage() {
  const box = el('div'); let area = localStorage.area || '';
  const draw = async () => {
    const [{ threads, areas }, names] = await Promise.all([api('replies'), api('areas')]), show = threads.filter((x) => !area || x.area === area); setAreas(names);
    const group = (name, rows) => rows.length ? [el('h2', { textContent: `${name} (${rows.length})` }), el('div', { className: 'panel' }, rows.map((w) => waitingRow(w, draw)))] : [];
    const folded = (name, rows) => rows.length ? [el('details', { className: 'folded' }, el('summary', { textContent: `${name} (${rows.length})` }), el('div', { className: 'panel' }, rows.map((w) => waitingRow(w, draw))))] : [];
    if (area && !areas.includes(area)) area = '';
    box.replaceChildren(areas.length > 1 ? el('div', { className: 'tabs', role: 'tablist' }, ['', ...areas].map((a) => el('button', { role: 'tab', 'aria-selected': String(a === area), textContent: a ? areaName(a) : 'All', onclick: guard(async () => { area = localStorage.area = a; await draw(); }) }))) : '', ...group('Wants something from you', show.filter((x) => x.needs).sort((a, b) => b.weight - a.weight || new Date(b.at) - new Date(a.at))), ...group('Read, not answered', show.filter((x) => x.needs === null && !x.unread)), ...group('Not read yet', show.filter((x) => x.needs === null && x.unread)), ...folded('Probably nothing to do', show.filter((x) => x.needs === false)), show.length ? '' : el('div', { className: 'panel empty', textContent: 'Nobody is waiting on you.' }));
  };
  await draw(); document.title = 'Needs reply, Life Store';
  return [todoTabs('/replies'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Needs reply' }), el('p', { className: 'soft', textContent: 'The last 60 days of email from people you know, where they wrote last.' }))), box];
}
