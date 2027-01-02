import agenda from './agenda.js';
import alerts from './alerts.js';
import alarms from './alarms.js';
import ask from './ask.js';
import bought from './bought.js';
import daily from './daily.js';
import days from './days.js';
import drafts from './drafts.js';
import faces from './faces.js';
import goals from './goals.js';
import journal from './journal.js';
import knowledge from './knowledge.js';
import ledger from './ledger.js';
import links from './links.js';
import looking from './looking.js';
import mailbox from './mailbox.js';
import music from './music.js';
import pictures from './pictures.js';
import posts from './posts.js';
import tidy from './tidy.js';
import training from './training.js';
import trips from './trips.js';
import written from './written.js';
import year from './year.js';

/**
 * Parts of the app that stand on their own. Each is one file here, with its page in ui/<name>.js and its styles in ui/<name>.css:
 *   name, pages: ['/journal'], css: true, tables: ['journal'] (its tables in mine, for undo), migrations: [sql],
 *   make(ctx) -> { api: {'GET /api/x': async (body, url) => ...}, raw: {'POST /api/file': async (req, res, url) => ...}, ingest, daily: async () => ..., often: async () => ... (every minute) }
 * Migrations run in this order after the ones in schema.js. A released list only ever grows at the end.
 */
export const FEATURES = [ledger, journal, knowledge, ask, days, faces, alerts, goals, links, daily, bought, trips, looking, year, tidy, written, pictures, posts, mailbox, agenda, training, drafts, alarms, music];
