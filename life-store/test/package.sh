#!/bin/bash
# Starts the real Umbrel package with Docker, signs in, and proves a dump can be restored.
set -euo pipefail
cd "$(dirname "$0")/../.."
export APP_DATA_DIR="$1" APP_SEED=ci-seed-ci-seed-ci-seed APP_PASSWORD=ci-password
mkdir -p "$APP_DATA_DIR/data/db" "$APP_DATA_DIR/data/dumps"
sudo chown -R 1000:1000 "$APP_DATA_DIR/data"
c="docker compose -f niko-life-store/docker-compose.yml -f life-store/test/package.override.yml"
$c up -d
for _ in $(seq 60); do curl -fs localhost:8080/health && break; sleep 2; done
curl -fs -X POST localhost:8080/api/login -H 'content-type: application/json' -d '{"password":"ci-password"}' || { $c logs; exit 1; }
$c restart dump
dump=""
for _ in $(seq 45); do dump=$(find "$APP_DATA_DIR/data/dumps" -name 'life-*.dump' | head -1); [ -n "$dump" ] && break; sleep 2; done
[ -n "$dump" ] || { echo "no dump was written"; $c logs; exit 1; }
docker exec niko-life-store_db_1 createdb -U life restored
sudo cat "$dump" | docker exec -i niko-life-store_db_1 pg_restore -U life -d restored --no-owner --exit-on-error
docker exec niko-life-store_db_1 psql -U life -d restored -c 'select count(*) from life.days'
$c logs --tail 20
echo "package works"
