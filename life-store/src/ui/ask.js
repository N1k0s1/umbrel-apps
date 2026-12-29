import { el } from './core.js';

export async function askPage() { document.title = 'Ask, Life Store'; return [el('div', { className: 'head' }, el('h1', { textContent: 'Ask' }))]; }
