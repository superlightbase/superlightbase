#!/bin/sh
# Run from the source tree with its local Core image already built.
set -eu
umask 077
work=$(mktemp -d /tmp/slb-load.XXXXXXXX)
echo "$work"
cp compose.yaml "$work/"
mkdir "$work/deploy"
cp deploy/Caddyfile deploy/init-db.sh deploy/core.json deploy/preflight.py deploy/up.sh "$work/deploy/"
cp bin/slb-load "$work/load"
cp benchmarks/load/endurance.py benchmarks/load/recovery.py benchmarks/load/measure.py benchmarks/load/seed.py examples/notes.sql "$work/"
cd "$work"
project="slbload$(basename "$work" | cut -d. -f2 | tr A-Z a-z)"
echo "$project" > project
export COMPOSE_PROJECT_NAME="$project"
sed -i 's/^name: superlightbase/name: '"$project"'/; s/}:8443:8443/}:18443:8443/;s/127.0.0.1:18090:/127.0.0.1:28090:/' compose.yaml
unset SLB_HOST SLB_BIND COMPOSE_FILE COMPOSE_ENV_FILES
grep -q "18443:8443" compose.yaml
grep -q "127.0.0.1:28090:" compose.yaml
sed -i '/^if command -v sha256sum/,/^fi$/d;s/up --build/up --no-build/' deploy/up.sh
sh deploy/up.sh
docker compose exec -T db sh -ec 'export PGPASSWORD="$(cat /run/secrets/owner_password)"; exec psql -v ON_ERROR_STOP=1 -Xq -U slb_core -d superlightbase' <notes.sql
python3 seed.py
