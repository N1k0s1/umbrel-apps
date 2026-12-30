import { go } from './app.js';
import { $, api, ask, cancel, el, guard, icon, options, plural, say, undoing } from './core.js';

const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
/** Only ever a web address, because the server refuses anything else. Checked again here before it becomes a link. */
const out = (url) => ({ ...(/^https?:\/\//i.test(url) && { href: url }), target: '_blank', rel: 'noopener noreferrer' });

export function linkDialog(l, again, areas) {
  const f = { url: el('input', { value: l?.url || '', required: true, inputMode: 'url', autocomplete: 'off', placeholder: 'https://' }), title: el('input', { value: l?.title || '', maxLength: 200, autocomplete: 'off' }), area: el('select', {}, options([['', 'No part'], ...areas.map((a) => [a.id, a.name])], l?.area || '')) };
  const remove = l?.id && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('links/remove', { id: l.id }); $('dialog').close(); await again(); say('Link removed.', undoing(id, again)); }) });
  ask(l?.id ? 'Edit link' : 'New link', el('form', { onsubmit: guard(async () => { const { id } = await api('links/save', { ...(l?.id && { id: l.id }), url: f.url.value, title: f.title.value, area: f.area.value }); $('dialog').close(); await again(); say(l?.id ? 'Saved.' : 'Link added.', undoing(id, again)); }) },
    el('label', {}, 'Address', f.url), el('label', {}, 'Name', f.title), el('label', {}, 'Part of life', f.area), el('div', { className: 'actions' }, remove, cancel(), el('button', { className: 'main', textContent: l?.id ? 'Save' : 'Add' }))));
  (l?.url ? f.title : f.url).focus();
}

/** Along the top of Home: the briefing, then everything saved. */
export const quickLinks = (links) => el('nav', { className: 'quick', 'aria-label': 'Links' }, el('a', { href: '/briefing' }, icon('spark'), 'Briefing'), links.map((l) => el('a', { ...out(l.url), title: l.title }, el('span', { textContent: l.title }))), el('a', { href: '/links' }, icon('set'), links.length ? 'Edit links' : 'Add your links'));

export async function linksPage() {
  document.title = 'Links, Sauron'; const { links, suggested, areas } = await api('links'), again = () => go('/links', true);
  const row = (l, act) => el('li', { className: 'linkrow' }, el('a', { className: 'g', ...out(l.url) }, el('strong', { className: 'cut', textContent: l.title }), el('span', { className: 'small soft cut', textContent: [host(l.url), l.days && `opened on ${plural(l.days, 'day')} this month`].filter(Boolean).join(', ') })), act);
  const groups = [...areas, { id: null, name: 'Everything else' }].map((a) => [a.name, links.filter((l) => (a.id === null ? !areas.some((x) => x.id === l.area) : l.area === a.id))]).filter(([, rows]) => rows.length);
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Links' }), el('p', { className: 'soft', textContent: 'These also sit along the top of Home.' })), el('button', { className: 'main', textContent: 'New link', onclick: () => linkDialog(null, again, areas) })),
    links.length ? groups.flatMap(([name, rows]) => [groups.length > 1 ? el('h2', { className: 'loose', textContent: name }) : '', el('ul', { className: 'panel' }, rows.map((l) => row(l, el('button', { type: 'button', 'aria-label': `Edit ${l.title}`, textContent: 'Edit', onclick: () => linkDialog(l, again, areas) }))))]) : el('p', { className: 'panel empty', textContent: 'Nothing saved yet.' }),
    suggested.length ? [el('h2', { className: 'loose', textContent: 'You open these a lot' }), el('ul', { className: 'panel' }, suggested.map((l) => row(l, el('button', { type: 'button', 'aria-label': `Save ${l.title}`, textContent: 'Save', onclick: () => linkDialog({ url: l.url, title: l.title.replace(/ - Google (Docs|Sheets|Slides|Drive|Forms)$/, '') }, again, areas) }))))] : ''].flat(3);
}
