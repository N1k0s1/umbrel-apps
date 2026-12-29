import { el } from './core.js';

export async function journalPage() { document.title = 'Journal, Life Store'; return [el('div', { className: 'head' }, el('h1', { textContent: 'Journal' }))]; }
