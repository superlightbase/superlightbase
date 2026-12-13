#!/bin/sh
# Run against a new PostgreSQL cluster isolated from the user's own databases.
set -eu
binary=${1:-bin/slb}
case "$binary" in
    /*) ;;
    *) binary="$PWD/$binary" ;;
esac
work=$(mktemp -d /tmp/slb-core.XXXXXXXX)
cd "$work"
first=
second=
cleanup() {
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
SLB_PORT="$1" "$binary" start 2>one.log &
first=$!
SLB_PORT="$2" "$binary" start 2>two.log &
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
curl -fsS --noproxy '*' "http://127.0.0.1:$1/metrics" | grep '"db_max":10'
test "$(psql -XAt "$SLB_DATABASE_URL" -c 'SELECT count(*) FROM public.slb_migrations WHERE version_id=1 AND is_applied')" = 1
test "$(psql -XAt "$SLB_DATABASE_URL" -c "SELECT to_regnamespace('slb')")" = slb
pg_ctl -D pg -m fast -w stop
test "$(curl -s --noproxy '*' --max-time 4 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$1/health")" = 503
start_db
ready "$1"
kill -TERM "$first"
wait "$first"
first=
kill -INT "$second"
wait "$second"
second=
grep 'Core berhenti' one.log two.log
echo 'Core smoke test passed'
