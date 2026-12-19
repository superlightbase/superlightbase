#!/bin/sh
# Run against a new PostgreSQL cluster isolated from the user's own databases.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
unset SLB_API_KEY SLB_STORAGE_DIR SLB_WEBHOOK_TARGETS
export SLB_STORAGE_BACKEND=local
if [ "${SLB_TEST_S3:-}" = 1 ]; then
    case "${SLB_S3_BUCKET:-}" in
        slb-test-*) export SLB_STORAGE_BACKEND=s3 ;;
        *) echo "Use a disposable slb-test-* bucket" >&2; exit 1 ;;
    esac
fi
binary=${1:-bin/slb}
client=${2:-}
case "$client" in
    ""|/*) ;;
    *) client="$PWD/$client" ;;
esac
case "$binary" in
    /*) ;;
    *) binary="$PWD/$binary" ;;
esac
work=$(mktemp -d /tmp/slb-core.XXXXXXXX)
cd "$work"
first=
second=
mail_pid=
cleanup() {
    if [ -n "$mail_pid" ]; then kill "$mail_pid" 2>/dev/null || true; fi
    for pid in "$first" "$second"; do
        if [ -n "$pid" ]; then
            kill "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        fi
    done
    if [ -f pg/postmaster.pid ]; then
        pg_ctl -D pg -m fast -w stop || exit 1
    fi
    rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
if [ -z "$client" ]; then
    client="$work/check-realtime"
    (cd "$root" && go build -o "$client" ./scripts/realtime)
fi
initdb -D pg -U tester -A trust --locale=C -E UTF8 >/dev/null
start_db() {
    pg_ctl -D pg -l pg.log -o "-p 5432 -k $work -c listen_addresses='' -c unix_socket_permissions=0700" -w start
}
start_db
export SLB_DATABASE_URL="host=$work port=5432 user=tester dbname=postgres sslmode=disable"
"$binary" init
cp slb.json original
if "$binary" init 2>/dev/null; then exit 1; fi
cmp slb.json original
if SLB_PORT=65536 "$binary" start 2>/dev/null; then exit 1; fi
ports=$(python3 - <<'PY'
import socket
sockets=[socket.socket() for i in range(2)]
for sock in sockets:
    sock.bind(('127.0.0.1',0))
print(*(sock.getsockname()[1] for sock in sockets))
PY
)
set -- $ports
if [ "${SLB_TEST_MAIL:-}" = 1 ]; then
    unset SLB_SMTP_USER SLB_SMTP_PASSWORD
    python3 "$root/scripts/test-mail.py" &
    mail_pid=$!
    for attempt in $(seq 1 100); do
        if [ -s smtp.port ]; then break; fi
        sleep 0.1
    done
    export SLB_SMTP_RELAY="127.0.0.1:$(cat smtp.port)" SLB_SMTP_CA_FILE="$PWD/test.crt"
fi
SLB_PORT="$1" "$binary" start 2>one.log &
first=$!
SLB_STORAGE_BACKEND=local SLB_PORT="$2" "$binary" start 2>two.log &
second=$!
ready(){
    for attempt in $(seq 1 100); do
        if curl -fs --noproxy '*' --max-time 3 "http://127.0.0.1:$1/health" | grep -q '"status":"ok"'; then return; fi
        sleep 0.1
    done
    cat one.log two.log
    exit 1
}
ready "$1"
ready "$2"
psql -Xq "$SLB_DATABASE_URL" -f "$root/scripts/enable-api.sql"
psql -Xq "$SLB_DATABASE_URL" -f "$root/examples/pos.sql"
psql -Xq "$SLB_DATABASE_URL" -f "$root/examples/notes.sql"
psql -Xq "$SLB_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE slb_api.private_table(id integer PRIMARY KEY);
GRANT SELECT ON slb_api.private_table TO PUBLIC;
CREATE TABLE slb_api.inventory(store integer, product integer, qty integer, PRIMARY KEY(store,product));
GRANT SELECT, INSERT, UPDATE ON slb_api.inventory TO slb_api_user;
ALTER TABLE slb_api.inventory ENABLE ROW LEVEL SECURITY;
SELECT slb.enable_realtime('inventory');
CREATE POLICY store_filter ON slb_api.inventory USING (store=1);
INSERT INTO slb_api.inventory VALUES (1,1,2),(2,1,5);
CREATE FUNCTION slb_api.private_func(jsonb) RETURNS jsonb LANGUAGE sql AS 'SELECT $1';
SQL
python3 "$root/scripts/test-studio.py" "$1" "$binary"
python3 "$root/scripts/test-studio-team.py" "$1" "$2" "$binary"
python3 "$root/scripts/test-api.py" "$1"
python3 "$root/scripts/test-auth.py" "$1" "$2"
python3 "$root/scripts/test-admin.py" "$1" "$2" "$binary"
python3 "$root/scripts/test-storage.py" "$1" "$2" "$binary"
python3 "$root/scripts/test-backups.py" "$1" "$binary"
python3 "$root/scripts/test-migrations.py" "$1" "$2" "$binary"
"$client" "$1" "$2" "$binary" "$first"
if [ "${SLB_TEST_SDK:-}" = 1 ]; then
    node "$root/packages/sdk/test/integration.mjs" "$1" "$2" "$binary"
fi
if [ "${SLB_TEST_MFA:-}" = 1 ]; then
    node "$root/packages/sdk/test/mfa.mjs" "$1" "$2" "$binary"
fi
if [ "${SLB_TEST_MAIL:-}" = 1 ]; then
    node "$root/packages/sdk/test/email.mjs" "$1" "$2" "$binary"
fi
if [ "${SLB_TEST_OAUTH:-}" = 1 ]; then
    (cd "$root" && SLB_OAUTH_TEST_DB="$SLB_DATABASE_URL" go test -count=1 ./internal/auth -run TestOAuthFlows)
fi
python3 "$root/scripts/test-mcp.py" "$1" "$binary"
if [ "${SLB_TEST_PAGES:-}" = 1 ]; then
    python3 "$root/benchmarks/load/pages.py" "$1"
fi
python3 "$root/scripts/test-security.py" "$1" "$2" "$binary"
test "$(psql -XAt "$SLB_DATABASE_URL" -c 'SELECT count(*) FROM slb.sales')" = 10
curl -fsS --noproxy '*' "http://127.0.0.1:$1/metrics" | grep '"db_max":10'
test "$(psql -XAt "$SLB_DATABASE_URL" -c 'SELECT count(*) FROM public.slb_migrations WHERE version_id=1 AND is_applied')" = 1
test "$(psql -XAt "$SLB_DATABASE_URL" -c "SELECT to_regnamespace('slb')")" = slb
if [ "${SLB_TEST_RECOVERY:-}" = 1 ]; then
    python3 "$root/scripts/test-recovery.py" "$1" "$binary" prepare
fi
pg_ctl -D pg -m fast -w stop
test "$(curl -s --noproxy '*' --max-time 4 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$1/health")" = 503
if [ "${SLB_TEST_RECOVERY:-}" = 1 ]; then
    python3 "$root/scripts/test-recovery.py" "$1" "$binary" down
fi
start_db
ready "$1"
if [ "${SLB_TEST_RECOVERY:-}" = 1 ]; then
    python3 "$root/scripts/test-recovery.py" "$1" "$binary" db
    kill -TERM "$first"
    wait "$first"
    first=
    SLB_PORT="$1" "$binary" start 2>restart.log &
    first=$!
    ready "$1"
    python3 "$root/scripts/test-recovery.py" "$1" "$binary" core
fi
kill -TERM "$first"
wait "$first"
first=
kill -INT "$second"
wait "$second"
second=
grep 'Core berhenti' one.log two.log
echo 'Core smoke test passed'
