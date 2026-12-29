import { el } from './core.js';

export async function knowledgePage() { document.title = 'Knowledge, Life Store'; return [el('div', { className: 'head' }, el('h1', { textContent: 'Knowledge' }))]; }
