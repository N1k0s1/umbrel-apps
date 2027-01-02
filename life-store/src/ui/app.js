import { alarmsPage } from './alarms.js';
import { openPalette, visited } from './palette.js';
import { askPage } from './ask.js';
import { journalPage } from './journal.js';
import { knowledgePage } from './knowledge.js';
import { $, api, el, guard, icon, loadFaces, outdated, page } from './core.js';
import { facesPage } from './faces.js';
import { homePage } from './home.js';
import { repliesPage, searchPage } from './mail.js';
import { moneyPage } from './money.js';
import { matchesPage, peoplePage } from './people.js';
import { personPage } from './person.js';
import { remindersPage } from './reminders.js';
import { touchPage } from './touch.js';
import { daysPage } from './days.js';
import { briefingPage } from './daily.js';
import { goalsPage } from './goals.js';
import { linksPage } from './links.js';
import { trainingPage } from './training.js';
import { yearPage } from './year.js';
import { calendarPage } from './agenda.js';
import { inboxPage } from './mailbox.js';
import { reportPage, savedPage, tripsPage } from './trips.js';

/**
 * Where each page was. Every entry in the history has a name of its own, so going back, or loading the page again, returns to the same place on it.
 * Pages change the address as they are used, so the name is kept whenever they do.
 */
history.scrollRestoration = 'manual';
const named = (s, fresh) => ({ ...s, at: (!fresh && history.state?.at) || Math.random().toString(36).slice(2, 10) }), put = history.replaceState.bind(history), push = history.pushState.bind(history);
history.replaceState = (s, t, url) => put(named(s), t, url); history.pushState = (s, t, url) => push(named(s, true), t, url);
const places = (() => { try { return JSON.parse(sessionStorage.places || '{}'); } catch { return {}; } })(); let moving = true, held = null;
const spot = () => { if (!history.state?.at) history.replaceState(null, ''); return history.state.at; };
addEventListener('scroll', () => { if (!moving) places[spot()] = Math.round(scrollY); }, { passive: true });
addEventListener('pagehide', () => { try { sessionStorage.places = JSON.stringify(Object.fromEntries(Object.entries(places).slice(-80))); } catch { /* private window */ } });
/** Goes to a place on the page. Some pages are still growing when they are shown, so it waits for them, unless the owner scrolls first. */
function settle(y) {
  const mine = turn, grow = new ResizeObserver(() => reach()), stop = () => { grow.disconnect(); for (const k of ['wheel', 'touchstart', 'keydown', 'pointerdown']) removeEventListener(k, stop, true); if (mine === turn) setTimeout(() => { if (mine === turn) moving = false; }, 60); };
  const reach = () => { if (mine !== turn) return stop(); scrollTo(0, y); if (Math.abs(scrollY - y) < 3) stop(); };
  scrollTo(0, y); if (Math.abs(scrollY - y) < 3) return stop(); for (const k of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(k, stop, { capture: true, passive: true }); grow.observe(page); setTimeout(stop, 2500);
}
/** A page can answer Back itself, such as closing an open email. fn says whether it did. It holds until another page is shown. */
export const onBack = (fn) => { held = fn; };

export const go = (path, replace) => { if (outdated) { location.assign(path); return new Promise(() => {}); } const to = new URL(path, location.origin), same = to.pathname + to.search === location.pathname + location.search; places[spot()] = Math.round(scrollY); history[replace || same ? 'replaceState' : 'pushState'](null, '', path); places[spot()] = 0; return route(); };

document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a'); if (!a || ev.defaultPrevented || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || a.target || a.origin !== location.origin || 'full' in a.dataset || a.hasAttribute('download') || /^\/(api|settings)\b/.test(a.pathname) || a.hash) return;
  ev.preventDefault(); go(a.pathname + a.search);
});

addEventListener('popstate', () => { if (!held?.()) route(); });

// Coming back to a page left open since before an update brings in the new one, unless something is being written.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || $('nav').hidden) return; await counts(); loadFaces().catch(() => {});
  if (outdated && !$('dialog').open && !/^\/(ask|journal|knowledge)/.test(location.pathname) && !document.activeElement?.value) location.reload();
});

export let turn = 0, faced = false;

export async function route() {
  moving = true; held = null; const mine = ++turn, path = location.pathname, person = path.match(/^\/people\/(\d+)$/);
  if ($('dialog').open) $('dialog').close();
  $('nav').hidden = false;
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', path.startsWith('/' + a.dataset.nav) || (['/', '/days', '/briefing', '/links'].includes(path) && a.dataset.nav === 'home') || (a.dataset.nav === 'more' && ['/money', '/search', '/journal', '/knowledge', '/goals', '/training', '/trips', '/saved', '/report', '/year', '/calendar', '/events', '/inbox', '/alarms'].includes(path)) || (a.dataset.nav === 'reminders' && path === '/replies') || (a.dataset.nav === 'people' && ['/touch', '/matches', '/faces'].includes(path)) || (a.dataset.nav === 'calendar' && path === '/events'));
  const bar = setTimeout(() => { if (mine === turn) document.body.classList.add('busy'); }, 90);
  try { const show = await (person ? personPage(person[1]) : path === '/matches' ? matchesPage() : path === '/replies' ? repliesPage() : path === '/search' ? searchPage() : path === '/reminders' ? remindersPage() : path === '/touch' ? touchPage() : path === '/events' ? calendarPage('list') : path === '/calendar' ? calendarPage() : path === '/inbox' ? inboxPage() : path === '/alarms' ? alarmsPage() : path === '/faces' ? facesPage() : path === '/money' ? moneyPage() : path === '/more' ? morePage() : path === '/journal' ? journalPage() : path.startsWith('/knowledge') ? knowledgePage() : path === '/ask' ? askPage() : path === '/briefing' ? briefingPage() : path === '/goals' ? goalsPage() : path === '/training' ? trainingPage() : path === '/links' ? linksPage() : path === '/trips' ? tripsPage() : path === '/year' ? yearPage() : path === '/saved' ? savedPage() : path === '/report' ? reportPage() : path === '/days' ? daysPage() : path === '/people' ? peoplePage() : path === '/' ? homePage() : lostPage()); if (mine === turn) { page.replaceChildren(...show); page.focus({ preventScroll: true }); settle(places[spot()] || 0); visited(location.pathname, person && { id: Number(location.pathname.match(/\d+$/)[0]), name: document.title.replace(/, Sauron$/, '') }); counts(); if (!faced) loadFaces().then(() => { faced = true; }, () => {}); } } catch (e) { if (mine === turn && !$('nav').hidden) page.replaceChildren(el('div', { className: 'panel empty' }, el('p', { textContent: e.message }), el('a', { className: 'button', href: '/', textContent: 'Back to Home' }))); }
  finally { clearTimeout(bar); if (mine === turn) document.body.classList.remove('busy'); }
}

export function signIn() {
  turn++; $('nav').hidden = true; const pw = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  page.replaceChildren(el('form', { className: 'glass pad', onsubmit: guard(async () => { await api('login', { password: pw.value }); await route(); }) }, el('h1', { textContent: 'Sauron' }), el('p', { className: 'soft', style: 'margin-top:10px', textContent: "The password is on the app's page in umbrelOS." }), el('label', {}, 'Password', pw), el('button', { className: 'main', textContent: 'Sign in' })));
  pw.focus();
}

export const known = {}, setCount = (what, n) => { known[what] = n; for (const c of document.querySelectorAll(`#count-${what}, [data-count=${what}]`)) { c.hidden = !n; c.textContent = n; } };

export const counts = () => api('counts').then((c) => { for (const k in c) setCount(k, c[k]); }, () => {});

/** An address that leads nowhere, such as an old link. */
function lostPage() {
  document.title = 'Not found, Sauron';
  return [el('div', { className: 'head' }, el('h1', { textContent: 'There is no page here' })), el('div', { className: 'panel empty' }, el('p', { textContent: 'The address may be old, or have a letter wrong.' }), el('div', { className: 'actions', style: 'justify-content:center' }, el('a', { className: 'button', href: '/', textContent: 'Home' }), el('button', { className: 'main', textContent: 'Go to anything', onclick: openPalette })))];
}

/** The pages that do not fit in the bar on a phone, by how they are used. */
const MORE = [['Every day', [['/inbox', 'tray', 'Inbox', 'Every account in one place', 'inbox'], ['/calendar', 'cal', 'Calendar', 'Plans, and inviting people'], ['/alarms', 'alarm', 'Alarms', 'What will ring on your iPhone'], ['/briefing', 'spark', 'Briefing', 'The day ahead, by part of life'], ['/goals', 'trend', 'Goals', 'What you are aiming for'], ['/training', 'gym', 'Training', 'Runs, gym and the rest']]],
  ['Look back', [['/money', 'card', 'Money', 'Spending, budgets and who owes you'], ['/year', 'year', 'Your year', 'Twelve months in one page'], ['/report', 'sum', 'Monthly report', 'A month, written up'], ['/trips', 'plane', 'Trips', 'Where you have been, and what is next'], ['/saved', 'saved', 'Saved posts', 'What you saved on Instagram']]],
  ['Keep', [['/journal', 'book', 'Journal', 'Your days, written and filled in'], ['/knowledge', 'note', 'Notes', 'Things worth keeping, and lists'], ['/links', 'link', 'Links', 'Pages you keep going back to']]], ['Sauron', [['/search', 'find', 'Search', 'Everything, at once'], ['/settings', 'set', 'Settings', 'Sources, sign-ins and devices']]]];
export function morePage() {
  document.title = 'More, Sauron';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'More' })), el('button', { className: 'main', textContent: 'Go to anything', onclick: openPalette })), ...MORE.flatMap(([name, rows]) => [el('h2', { className: 'loose', textContent: name }), el('div', { className: 'panel' }, rows.map(([href, i, t, about, count]) => el('a', { className: 'row', href, ...(href === '/settings' && { 'data-full': '' }) }, el('span', { className: 'dot' }, icon(i)), el('span', { className: 'what' }, el('strong', { textContent: t }), el('span', { className: 'small soft', textContent: about })), count ? el('span', { className: 'count', 'data-count': count, hidden: !known[count], textContent: known[count] || '' }) : '')))])];
}

route();
