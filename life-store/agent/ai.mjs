#!/usr/bin/env node
/**
 * Gives Sauron's reading jobs to a small Claude model, through Claude Code signed in on this machine.
 * Sauron writes each job and checks each answer. This only carries them, and the model gets no tools, files or web.
 *
 *   ai.mjs                 do everything that is waiting, then stop
 *   ai.mjs --max 20        at most 20 jobs
 *   ai.mjs --only people   one kind: written (the briefing), drafts (replies to emails), people, mail, meetings, groups or texts
 *
 * Address and token: LIFE_URL and LIFE_TOKEN, or the files url and admin-token in ~/.config/life-store.
 * LIFE_MODEL picks another model, and LIFE_BETTER the one that writes the briefing (sonnet). LIFE_AT_ONCE says how many jobs run side by side (3).
 *
 * A job can name a voice: how the owner writes in one part of life. It is a list of files on this machine, one path a line, in ~/.config/life-store/voices/<name>.
 * The files are read here and go to the model with that job. They are never sent to Sauron.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const saved = (f) => { try { return fs.readFileSync(path.join(os.homedir(), '.config/life-store', f), 'utf8').trim(); } catch { return ''; } };
const url = (process.env.LIFE_URL || saved('url')).replace(/\/$/, ''), token = process.env.LIFE_TOKEN || saved('admin-token'), model = process.env.LIFE_MODEL || 'haiku', better = process.env.LIFE_BETTER || 'sonnet', side = Number(process.env.LIFE_AT_ONCE || 3);
if (!url || !token) { console.error('Set LIFE_URL and LIFE_TOKEN.'); process.exit(1); }
const opt = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
const max = Number(opt('max') || 100_000), only = opt('only'), log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(p, body) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(`${url}/api/${p}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
      if (r.ok) return await r.json(); if (r.status < 500) return { error: `${r.status} ${(await r.text()).slice(0, 200)}` }; throw new Error(`the store said ${r.status}`);
    } catch (e) { if (i >= 5) throw e; await new Promise((ok) => setTimeout(ok, 5000 * i)); }
  }
}
/** How the owner writes, from files on this machine. A job that names a voice which is not here fails, so a reply never goes out in the wrong one. */
function voice(name) {
  if (!name) return ''; if (!/^[a-z][a-z0-9-]{0,30}$/.test(name)) throw new Error('that voice has an odd name');
  const at = path.join(os.homedir(), '.config/life-store/voices', name); let files; try { files = fs.readFileSync(at, 'utf8').split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('#')); } catch { throw new Error(`there is no voice called ${name} on this machine`); }
  return `\n\nThe voice to write in, from the owner's own notes. Where they differ from the rules above about what may be said, the rules above win. They were written for an assistant with files and tools. You have none, so skip any step that needs one.\n\n${files.map((f) => fs.readFileSync(f.replace(/^~/, os.homedir()), 'utf8').trim()).join('\n\n')}`.slice(0, 120_000);
}
/**
 * One question, one answer in the shape asked for. The prompt goes in on stdin, so it never shows in a process list.
 * No tools is not enough: a file named with @ in someone's message would still be read in, so attachments are off and reading is refused.
 */
function read(job) {
  const system = job.system + voice(job.voice), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-ai-')), file = path.join(dir, 'system.md'); fs.writeFileSync(file, system, { mode: 0o600 });
  return new Promise((ok, no) => {
    const c = spawn('claude', ['-p', '--model', job.model === 'good' ? better : model, '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--setting-sources', '', '--permission-mode', 'dontAsk', '--disable-slash-commands', '--settings', '{"permissions":{"deny":["Read","Edit","Write","Bash","WebFetch","WebSearch","Agent"]}}', '--output-format', 'json', '--system-prompt-file', file, '--json-schema', JSON.stringify(job.schema)], { cwd: os.tmpdir(), env: { ...process.env, CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = ''; const timer = setTimeout(() => c.kill('SIGKILL'), 300_000);
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('error', no); c.on('close', () => fs.rmSync(dir, { recursive: true, force: true }));
    c.on('close', () => { clearTimeout(timer); try { const r = JSON.parse(out); if (r.is_error || !r.structured_output) throw new Error(String(r.result || r.subtype || 'no answer').slice(0, 200)); ok({ result: r.structured_output, cost: r.total_cost_usd || 0 }); } catch (e) { no(new Error(out ? e.message : err.slice(0, 200) || 'no answer')); } });
    c.stdin.end(job.prompt);
  });
}

let given = 0, fine = 0, failed = 0, inRow = 0, cost = 0, limited = false;
async function worker() {
  while (given < max && !limited) {
    given++; const job = await api('ai/next', { only }); if (job.error) throw new Error(job.error); if (!job.id) { given--; return; }
    try { const { result, cost: c } = await read(job); cost += c; const r = await api('ai/done', { id: job.id, result }); if (r.error) throw new Error(r.error); fine++; inRow = 0; log(job.job, JSON.stringify(r)); }
    catch (e) { failed++; log(job.job, 'failed:', e.message); await api('ai/done', { id: job.id, error: e.message }).catch(() => {}); if (/limit|overloaded|quota/i.test(e.message) || ++inRow >= 6) { limited = true; log('stopping: the model is not available, so the rest waits for next time'); } }
  }
}
await Promise.all(Array.from({ length: side }, worker));
if (fine || failed || !['written', 'drafts'].includes(only)) log(`${fine} done, ${failed} failed, about US$${cost.toFixed(2)} at list price`);
process.exit(limited ? 75 : 0);
