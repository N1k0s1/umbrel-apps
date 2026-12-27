import { calendar, drive, gmail, google } from './google.js';
import { coding, github, granola, ics, imap, microsoft, notion, slack, teams } from './work.js';
import { akahu, homeAssistant, jellyfin, personalOs, wise, zepp } from './life.js';

export const PROVIDERS = Object.fromEntries([google, microsoft].map((p) => [p.id, p]));
export const CONNECTORS = Object.fromEntries([gmail, calendar, drive, imap, ics, github, coding, slack, teams, granola, notion, akahu, wise, jellyfin, homeAssistant, personalOs, zepp].map((c) => [c.id, c]));
