import { alarmsPage } from './alarms.js';
import { openPalette } from './palette.js';
import { askPage } from './ask.js';
import { journalPage } from './journal.js';
import { knowledgePage } from './knowledge.js';
import { $, api, el, guard, icon, loadFaces, outdated, page } from './core.js';
import { facesPage } from './faces.js';
import { homePage } from './home.js';
import { repliesPage, searchPage } from './mail.js';
import { moneyPage } from './money.js';
import { matchesPage, peoplePage, view } from './people.js';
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

export const go = (path, replace) => { if (outdated) { location.assign(path); return new Promise(() => {}); } history[replace ? 'replaceState' : 'pushState'](null, '', path); return route(); };

document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a'); if (!a || ev.defaultPrevented || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || a.target || a.origin !== location.origin || 'full' in a.dataset || a.hasAttribute('download') || /^\/(api|settings)\b/.test(a.pathname) || a.hash) return;
  ev.preventDefault(); go(a.pathname + a.search);
});

addEventListener('popstate', () => route());

// Coming back to a page left open since before an update brings in the new one, unless something is being written.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || $('nav').hidden) return; await counts(); loadFaces().catch(() => {});
  if (outdated && !$('dialog').open && !/^\/(ask|journal|knowledge)/.test(location.pathname) && !document.activeElement?.value) location.reload();
});

export let turn = 0, faced = false;

export async function route() {
  const mine = ++turn, path = location.pathname, person = path.match(/^\/people\/(\d+)$/);
  if ($('dialog').open) $('dialog').close();
  $('nav').hidden = false;
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', path.startsWith('/' + a.dataset.nav) || (['/', '/days', '/briefing', '/links'].includes(path) && a.dataset.nav === 'home') || (a.dataset.nav === 'more' && ['/money', '/search', '/journal', '/knowledge', '/goals', '/training', '/trips', '/saved', '/report', '/year', '/calendar', '/events', '/inbox', '/alarms'].includes(path)) || (a.dataset.nav === 'reminders' && path === '/replies') || (a.dataset.nav === 'people' && ['/touch', '/matches', '/faces'].includes(path)) || (a.dataset.nav === 'calendar' && path === '/events'));
  const bar = setTimeout(() => { if (mine === turn) document.body.classList.add('busy'); }, 90);
  try { const show = await (person ? personPage(person[1]) : path === '/matches' ? matchesPage() : path === '/replies' ? repliesPage() : path === '/search' ? searchPage() : path === '/reminders' ? remindersPage() : path === '/touch' ? touchPage() : path === '/events' ? calendarPage('list') : path === '/calendar' ? calendarPage() : path === '/inbox' ? inboxPage() : path === '/alarms' ? alarmsPage() : path === '/faces' ? facesPage() : path === '/money' ? moneyPage() : path === '/more' ? morePage() : path === '/journal' ? journalPage() : path.startsWith('/knowledge') ? knowledgePage() : path === '/ask' ? askPage() : path === '/briefing' ? briefingPage() : path === '/goals' ? goalsPage() : path === '/training' ? trainingPage() : path === '/links' ? linksPage() : path === '/trips' ? tripsPage() : path === '/year' ? yearPage() : path === '/saved' ? savedPage() : path === '/report' ? reportPage() : path === '/days' ? daysPage() : path === '/people' ? peoplePage() : homePage()); if (mine === turn) { page.replaceChildren(...show); page.focus({ preventScroll: true }); if (path !== '/people') scrollTo(0, 0); counts(); if (!faced) loadFaces().then(() => { faced = true; }, () => {}); } } catch (e) { if (mine === turn && !$('nav').hidden) page.replaceChildren(el('div', { className: 'panel empty' }, el('p', { textContent: e.message }), el('a', { className: 'button', href: '/', textContent: 'Back to Home' }))); }
  finally { clearTimeout(bar); if (mine === turn) document.body.classList.remove('busy'); }
}

export function signIn() {
  turn++; $('nav').hidden = true; const pw = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  page.replaceChildren(el('form', { className: 'glass pad', onsubmit: guard(async () => { await api('login', { password: pw.value }); await route(); }) }, el('h1', { textContent: 'Sauron' }), el('p', { className: 'soft', style: 'margin-top:10px', textContent: "The password is on the app's page in umbrelOS." }), el('label', {}, 'Password', pw), el('button', { className: 'main', textContent: 'Sign in' })));
  pw.focus();
}

export const known = {}, setCount = (what, n) => { known[what] = n; for (const c of document.querySelectorAll(`#count-${what}, [data-count=${what}]`)) { c.hidden = !n; c.textContent = n; } };

export const counts = () => api('counts').then((c) => { for (const k in c) setCount(k, c[k]); }, () => {});

addEventListener('scroll', () => { if (location.pathname === '/people' && page.querySelector('.table')) view.y = scrollY; }, { passive: true });

/** The pages that do not fit in the bar on a phone. */
export function morePage() {
  document.title = 'More, Sauron';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'More' })), el('button', { className: 'main', textContent: 'Go to anything', onclick: openPalette })), el('div', { className: 'panel' }, [['/inbox', 'reply', 'Inbox', 'Every account in one place: read, sort and send'], ['/calendar', 'cal', 'Calendar', 'A month, a week, a day or a list, and inviting people'], ['/alarms', 'bell', 'Alarms', 'What will ring on your iPhone, and when'], ['/money', 'card', 'Money', 'Spending, budgets, receipts and who owes you'], ['/briefing', 'spark', 'Briefing', 'The day ahead, by part of life'], ['/goals', 'trend', 'Goals', 'What you are aiming for'], ['/training', 'ring', 'Training', 'Runs, gym and the rest, mostly from your watch'], ['/links', 'doc', 'Links', 'Pages you keep going back to'], ['/trips', 'send', 'Trips', 'Where you have been, and what is next'], ['/year', 'year', 'Your year', 'Twelve months in one page'], ['/saved', 'gift', 'Saved posts', 'Search what you saved on Instagram'], ['/report', 'sum', 'Monthly report', 'A month of one part of life, written up'], ['/journal', 'book', 'Journal', 'Your days, written and filled in'], ['/knowledge', 'note', 'Notes', 'Things worth keeping, and lists'], ['/search', 'find', 'Search', 'Everything, at once'], ['/settings', 'set', 'Settings', 'Sources, sign-ins and devices']].map(([href, i, t, about]) => el('a', { className: 'row', href, ...(href === '/settings' && { 'data-full': '' }) }, el('span', { className: 'dot' }, icon(i)), el('span', { className: 'what' }, el('strong', { textContent: t }), el('span', { className: 'small soft', textContent: about })), '')))];
}

route();
