#!/usr/bin/env node
/**
 * Connect accounts to Life Store from the command line. Run with no arguments to list what can be connected.
 *
 *   connect.mjs google --label Personal --client ~/Downloads/client_secret.json [--area personal] [--services gmail,calendar,drive]
 *   connect.mjs github --label Me              asks for each secret without showing it
 *   connect.mjs jellyfin --set url=http://umbrel.local:8096 --set key=...
 *   connect.mjs status
 *
 * The address and an admin token come from LIFE_URL and LIFE_ADMIN_TOKEN, or ~/.config/life-store/{url,admin-token}.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const dir = path.join(os.homedir(), '.config/life-store');
const saved = (n) => { try { return fs.readFileSync(path.join(dir, n), 'utf8').trim(); } catch { return ''; } };
const url = (process.env.LIFE_URL || saved('url')).replace(/\/$/, ''), token = process.env.LIFE_ADMIN_TOKEN || saved('admin-token');
if (!url || !token) { console.error(`Put the store's address in ${dir}/url and an admin token in ${dir}/admin-token first. Create the token on the setup page.`); process.exit(1); }

const [what, ...rest] = process.argv.slice(2);
const opt = { set: {}, option: {} };
for (let i = 0; i < rest.length; i++) {
  const k = rest[i].replace(/^--/, '');
  if (['set', 'option'].includes(k)) { const [a, ...b] = rest[++i].split('='); opt[k][a] = b.join('='); } else if (k === 'print-url') opt[k] = true; else opt[k] = rest[++i];
}
async function api(p, body) {
  const r = await fetch(`${url}/api/${p}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
function ask(label, hidden) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(`${label}: `, (a) => { rl.close(); if (hidden) console.log(); res(a.trim()); });
    if (hidden) rl._writeToOutput = () => {};
  });
}
const fill = async (fields, given) => { const out = {}; for (const f of fields) out[f.key] = given[f.key] ?? await ask(f.label, f.secret); return out; };

const catalog = await api('catalog');
const provider = catalog.providers.find((p) => p.id === what), connector = catalog.connectors.find((c) => c.id === what && !c.group);

if (what === 'status') {
  for (const s of (await api('status')).sources) console.log(`${s.status.padEnd(9)} ${s.source.padEnd(15)} ${String(s.account).padEnd(20)} ${String(s.items).padStart(7)}  ${s.last_error || s.notice || ''}`);
} else if (connector) {
  if (connector.help) console.log(connector.help);
  const { id } = await api('connections', { source: what, label: opt.label || connector.name, area: opt.area, secrets: await fill(connector.fields, opt.set), config: opt.option });
  console.log(`Connected ${connector.name} (${id}). The first sync has started.`);
} else if (provider) {
  const client = opt.client ? Object.values(JSON.parse(fs.readFileSync(opt.client.replace(/^~/, os.homedir()), 'utf8')))[0] : {};
  const services = (opt.services || provider.gives.join(',')).split(',');
  const start = await api('logins/start', { provider: what, label: opt.label || await ask('Name for this account'), area: opt.area, services, fields: await fill(provider.fields, { ...client, ...opt.set }), configs: Object.fromEntries(services.map((s) => [s, opt.option])) });
  let pasted;
  if (start.show) { console.log(`Open ${start.url} and enter ${start.show}`); await ask('Press Enter when it says you are done'); } else {
    pasted = await new Promise((res, rej) => {
      const s = http.createServer((q, r) => { const u = new URL(q.url, start.redirect); if (!u.searchParams.has('state')) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': 'text/html' }).end('<title>Life Store connected</title><p>Done. You can close this tab.'); s.close(); s.closeAllConnections(); res(u.href); });
      s.on('error', rej).listen(Number(new URL(start.redirect).port), '127.0.0.1', () => { if (opt['print-url']) console.log(start.url); else { console.log('Finish signing in in your browser.'); execFile('open', [start.url]); } });
      setTimeout(() => rej(new Error('No sign-in within 15 minutes.')), 15 * 60_000).unref();
    });
  }
  const done = await api('logins/finish', { state: start.state, pasted });
  console.log(done.sign_in_expires_at ? `Connected, but only until ${new Date(done.sign_in_expires_at).toDateString()}. Set the Google app to "In production" and sign in again.` : 'Connected, with no expiry. The first sync has started.');
} else {
  console.log(['Sign-ins:', ...catalog.providers.map((p) => `  ${p.id.padEnd(15)} ${p.name}: ${p.gives.join(', ')}`), 'Keys and addresses:', ...catalog.connectors.filter((c) => !c.group).map((c) => `  ${c.id.padEnd(15)} ${c.name}`), '  status          What is connected and working'].join('\n'));
}
