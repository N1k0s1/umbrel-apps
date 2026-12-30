#!/usr/bin/env node
/**
 * Takes faces from Umbrel Photos to Sauron. It runs on another machine, on a timer, and holds a key that can do one thing on the Umbrel: run faces.py.
 * Address and token: LIFE_URL and FACES_TOKEN (an ingest token), or the files url and faces-token in ~/.config/life-store.
 * FACES_COMMAND is what to run, as a JSON list, such as ["ssh", "umbrel-faces"].
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const saved = (f) => { try { return fs.readFileSync(path.join(os.homedir(), '.config/life-store', f), 'utf8').trim(); } catch { return ''; } };
const url = (process.env.LIFE_URL || saved('url')).replace(/\/$/, ''), token = process.env.FACES_TOKEN || saved('faces-token'), command = JSON.parse(process.env.FACES_COMMAND || '["ssh", "umbrel-faces"]');
if (!url || !token) { console.error('Set LIFE_URL and FACES_TOKEN.'); process.exit(1); }

async function send(what, body) {
  const r = await fetch(`${url}/ingest/v1/${what}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`Sauron said ${r.status}: ${(await r.text()).slice(0, 200)}`); return r.json();
}
const read = (known) => new Promise((yes, no) => {
  const c = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'pipe'] }), out = []; let err = ''; const timer = setTimeout(() => { err += ' It took too long.'; c.kill('SIGKILL'); }, 15 * 60_000);
  c.stdout.on('data', (d) => out.push(d)); c.stderr.on('data', (d) => { err = (err + d).slice(-500); }); c.stdin.on('error', () => {}); c.on('error', no);
  c.on('close', (code) => { clearTimeout(timer); if (code !== 0) return no(new Error(err.trim() || `The reader stopped with ${code}.`)); try { yes(JSON.parse(Buffer.concat(out))); } catch { no(new Error('The reader sent something that is not JSON.')); } });
  c.stdin.end(JSON.stringify(known));
});

try {
  const faces = await read(await send('faces/known', {})), r = await send('faces', faces);
  console.log(`${r.groups} people, ${faces.groups.filter((g) => g.crop).length} new pictures, ${Object.keys(faces.moved).length} moved`);
} catch (e) {
  console.error(e.message); await send('feed', { source: 'umbrel-photos', ok: false, error: e.message, every_min: 360 }).catch(() => {}); process.exitCode = 1;
}
