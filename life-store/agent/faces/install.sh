#!/bin/bash
# Sets up faces from Umbrel Photos. Run it on the machine that carries them, which needs Node and the files url and admin-token in ~/.config/life-store.
#   install.sh umbrel@<address of the Umbrel>
# It makes a key that can do one thing there, run faces.py, and prints the line to add on the Umbrel. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")"; to="${1:?Say where the Umbrel is, such as umbrel@umbrel.local}"; c="$HOME/.config/life-store"; s="$HOME/services/life-faces"; key="$HOME/.ssh/umbrel-faces"
mkdir -p "$s" "$HOME/.config/systemd/user" "$HOME/.ssh"; chmod 700 "$HOME/.ssh"; cp carry.mjs "$s/carry.mjs"
[ -f "$key" ] || ssh-keygen -q -t ed25519 -N '' -C umbrel-faces -f "$key"
grep -qs '^Host umbrel-faces$' "$HOME/.ssh/config" || printf '\nHost umbrel-faces\n  HostName %s\n  User %s\n  IdentityFile %s\n  IdentitiesOnly yes\n  BatchMode yes\n  ConnectTimeout 20\n  ServerAliveInterval 30\n' "${to#*@}" "${to%@*}" "$key" >> "$HOME/.ssh/config"
chmod 600 "$HOME/.ssh/config"
if [ ! -s "$c/faces-token" ]; then
  umask 077; curl -fsS "$(cat "$c/url")/api/tokens" -H "@-" -H 'content-type: application/json' -d '{"kind":"ingest","name":"Faces from Umbrel Photos"}' <<< "authorization: Bearer $(cat "$c/admin-token")" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).token))' > "$c/faces-token"
fi
printf '[Unit]\nDescription=Faces from Umbrel Photos to Sauron\n[Service]\nType=oneshot\nExecStart=%s %%h/services/life-faces/carry.mjs\nTimeoutStartSec=20min\nNice=10\n' "$(command -v node)" > "$HOME/.config/systemd/user/life-faces.service"
printf '[Unit]\nDescription=Faces from Umbrel Photos, four times a day\n[Timer]\nOnCalendar=*-*-* 02,08,14,20:25:00\nPersistent=true\n[Install]\nWantedBy=timers.target\n' > "$HOME/.config/systemd/user/life-faces.timer"
systemctl --user daemon-reload; systemctl --user enable -q --now life-faces.timer
echo "On the Umbrel, put faces.py in ~/sauron-faces and add this line to ~/.ssh/authorized_keys:"
echo "restrict,command=\"/usr/bin/nice /usr/bin/python3 -I /home/${to%@*}/sauron-faces/faces.py\" $(cat "$key.pub")"
