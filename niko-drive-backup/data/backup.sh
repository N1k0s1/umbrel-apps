#!/bin/sh
# Copies the encrypted Umbrel Backups folder to Google Drive once a night.
# The source is mounted read-only. Drive is only touched if the source looks healthy.
SRC=${SRC:-"/source/Umbrel Backup.backup"}
DEST=${DEST:-"gdrive:Umbrel Backup.backup"}
DATA=${DATA:-/data}
RUN_AT=${RUN_AT:-0330}
PUB=$DATA/public
export RCLONE_CONFIG=$DATA/rclone.conf
mkdir -p "$PUB"
[ -f "$DATA/settings.env" ] && . "$DATA/settings.env"   # HEALTHCHECK_URL

say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" | tee -a "$PUB/log.txt"; }
ping_check() { [ -n "$HEALTHCHECK_URL" ] && wget -q -T 20 -O /dev/null "$HEALTHCHECK_URL$1" || true; }
fail() { say "FAILED: $*"; echo "FAILED $(date): $*" > "$PUB/status.txt"; ping_check /fail; return 1; }

run_backup() {
  say "Starting"
  ping_check /start
  [ -s "$RCLONE_CONFIG" ] || { fail "Google Drive is not connected yet"; return 1; }
  [ -s "$SRC/kopia.repository.f" ] && [ -d "$SRC/p" ] || { fail "backup folder is missing, is the HDD plugged in?"; return 1; }
  now=$(find "$SRC" -type f | wc -l)
  before=$(cat "$DATA/last-count" 2>/dev/null || echo 0)
  [ "$now" -ge $((before / 2)) ] || { fail "only $now files, there were $before last time. Drive was not changed"; return 1; }
  set -- --transfers 8 --checkers 16 --drive-chunk-size 64M --retries 5 --stats 1m --stats-one-line --log-level NOTICE
  # Data first, then the indexes that point at it, then remove what Umbrel has expired.
  rclone copy "$SRC/p" "$DEST/p" "$@" || { fail "copying data failed"; return 1; }
  rclone copy "$SRC/q" "$DEST/q" "$@" || { fail "copying metadata failed"; return 1; }
  rclone sync "$SRC" "$DEST" --delete-after "$@" || { fail "sync failed"; return 1; }
  # Umbrel may add files during the run, so only check that everything on Drive matches in size.
  rclone check "$DEST" "$SRC" --one-way --size-only --log-level ERROR || { fail "Drive copy does not match"; return 1; }
  echo "$now" > "$DATA/last-count"
  size=$(rclone size "$DEST" 2>/dev/null | tail -1)
  say "OK: $now files. Drive: $size"
  echo "OK $(date): $now files. Drive: $size" > "$PUB/status.txt"
  ping_check ""
}

case "$1" in
  once) run_backup; exit $? ;;
esac

rclone serve http "$PUB" --addr :8080 --log-level ERROR &
say "Waiting. Runs daily at $RUN_AT"
last=""
while :; do
  today=$(date +%Y%m%d)
  if [ -f "$DATA/run-now" ]; then
    mv "$DATA/run-now" "$DATA/run-now.done"; run_backup
  elif [ "$(date +%H%M)" = "$RUN_AT" ] && [ "$last" != "$today" ]; then
    last=$today; run_backup
  fi
  sleep 20
done
