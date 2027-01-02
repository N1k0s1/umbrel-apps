#!/bin/bash
# Sets up the Ask bridge on an always-on Linux machine where Claude Code is signed in, so the Ask page in Sauron can use it.
# Safe to run again: it updates the program, changes only what you name, and keeps the rest.
#   ./ask-install.sh --listen <address:port> --store <Sauron address> --store-token <file with a read token>
# Also, if you want them:
#   --persona <file>                         more about how it should talk and who it is talking to
#   --token <file>                           the token Sauron will use here. One is made up if you leave this out
#   --extra <name> <address> <token file>    one more read-only MCP server. Name its tools with --allow
#   --allow <tool,tool>                      every tool it may use, by full name, such as mcp__life__life_search
#   --claude <path>                          where Claude Code is, if it is not on your PATH
# Tokens are read from files, so they do not end up in your shell history.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
conf="$HOME/.config/life-store-ask"; app="$HOME/.local/share/life-store-ask"; units="$HOME/.config/systemd/user"
umask 077
node="$(command -v node)" || { echo "Node is needed. Version 20 or newer."; exit 1; }
[ "$("$node" -p 'process.versions.node.split(".")[0] >= 20')" = true ] || { echo "Node 20 or newer is needed."; exit 1; }
mkdir -p "$conf" "$app/work" "$units"

FOUND="$(command -v claude || true)" CONF="$conf/settings.json" WORK="$app/work" "$node" --input-type=commonjs - "$@" <<'JS'
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { CONF, WORK, FOUND } = process.env;
const stop = (m) => { console.error(m); process.exit(1); };
const args = process.argv.slice(2), old = fs.existsSync(CONF) ? JSON.parse(fs.readFileSync(CONF, 'utf8')) : {}, s = { folder: WORK, ...old };
const next = (k) => args.shift() ?? stop(`${k} needs a value.`), secret = (k) => { const f = next(k); try { return fs.readFileSync(f, 'utf8').trim() || stop(`${f} is empty.`); } catch { return stop(`${f} could not be read.`); } };
const mcp = (v) => v.replace(/\/+$/, '').replace(/(\/mcp)?$/, '/mcp');
while (args.length) {
  const k = args.shift();
  if (k === '--listen') s.listen = next(k);
  else if (k === '--store') s.life = { ...s.life, url: mcp(next(k)) };
  else if (k === '--store-token') s.life = { ...s.life, token: secret(k) };
  else if (k === '--persona') { s.persona = path.resolve(next(k)); if (!fs.existsSync(s.persona)) stop(`${s.persona} is not there.`); }
  else if (k === '--token') s.token = secret(k);
  else if (k === '--extra') s.extra = { name: next(k), url: next(k), token: secret(k) };
  else if (k === '--allow') s.allow = next(k).split(',').map((x) => x.trim()).filter(Boolean);
  else if (k === '--claude') s.claude = path.resolve(next(k));
  else stop(`Unknown option ${k}.`);
}
s.claude ||= FOUND; s.token ||= crypto.randomBytes(32).toString('base64url');
s.allow ||= ['life_search', 'life_item', 'life_open', 'life_day', 'life_sql', 'life_schema', 'life_status', 'life_weather'].map((x) => `mcp__life__${x}`);
if (!s.listen || !s.life?.url || !s.life?.token) stop('The first time, give --listen, --store and --store-token. The top of this file explains them.');
if (!s.claude || !fs.existsSync(s.claude)) stop('Claude Code was not found. Give its path with --claude.');
fs.writeFileSync(`${CONF}.new`, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(`${CONF}.new`, CONF);
JS

cp "$here/ask.mjs" "$app/ask.mjs"
cat > "$units/life-store-ask.service" <<EOF
[Unit]
Description=Ask bridge for Sauron
StartLimitIntervalSec=0

[Service]
ExecStart="$node" "$app/ask.mjs" "$conf/settings.json"
WorkingDirectory=$app/work
Environment="PATH=$(dirname "$node"):$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
Restart=always
RestartSec=5
NoNewPrivileges=yes
UMask=0077
MemoryMax=3G

[Install]
WantedBy=default.target
EOF
# Without this, the service stops when you sign out.
loginctl enable-linger "$(id -un)" || echo "Run this yourself, so it keeps going when you are signed out: sudo loginctl enable-linger $(id -un)"
systemctl --user daemon-reload
systemctl --user enable life-store-ask
systemctl --user restart life-store-ask
echo "The Ask bridge is running. See it with: journalctl --user -u life-store-ask"
echo "In Sauron, open Ask and give it this machine's address, and the token in $conf/settings.json."
