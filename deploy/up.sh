#!/bin/sh
# Run from the release directory with Docker Compose v2+.
set -eu
cd "$(dirname "$0")/.."
umask 077
if command -v sha256sum >/dev/null 2>&1; then
    (cd bin && sha256sum -c SHA256SUMS)
else
    (cd bin && shasum -a 256 -c SHA256SUMS)
fi
python3 deploy/preflight.py
if [ ! -e deploy/secrets ]; then
    mkdir -m 700 deploy/secrets
    for name in postgres_password owner_password api_key; do
        openssl rand -hex 32 >"deploy/secrets/$name"
        # Compose file secrets are bind mounts. Only the owner can traverse
        # the parent on the host. Each service sees only its selected files.
        chmod 0444 "deploy/secrets/$name"
    done
fi
test -d deploy/secrets && test ! -L deploy/secrets || exit 1
chmod 0700 deploy/secrets
for name in postgres_password owner_password api_key; do
    test -s "deploy/secrets/$name" || { echo "Missing secret: $name" >&2; exit 1; }
done
chmod 0755 deploy/init-db.sh
chmod 0644 deploy/Caddyfile
docker compose config --quiet
docker compose up --build --wait --wait-timeout 180
# Schema grants can only be installed after the embedded migrations finish.
docker compose exec -T db sh -ec '
 export PGPASSWORD="$(cat /run/secrets/owner_password)"
 exec psql -X -v ON_ERROR_STOP=1 -U slb_core -d superlightbase
' <<'SQL'
BEGIN;
GRANT USAGE ON SCHEMA slb_api TO slb_api_user;
GRANT USAGE ON SCHEMA slb_api, slb TO slb_authenticated;
GRANT EXECUTE ON FUNCTION slb.uid() TO slb_authenticated;
COMMIT;
SQL
docker compose exec -T core slb healthcheck
docker compose exec -T gateway cat /data/caddy/pki/authorities/local/root.crt >deploy/ca.crt
echo "Core ready. Internal CA exported to deploy/ca.crt."
