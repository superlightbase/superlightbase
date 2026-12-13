#!/bin/sh
set -eu
cd "$(dirname "$0")"
snapshot=../../research/staticbackendhq
revision=7c37570311c38630622b109b9f1a9f02e7aeee72
git -C "$snapshot" cat-file -e "$revision^{commit}"
work=$(mktemp -d /tmp/slb-pos.XXXXXXXX)
cleanup() {
    if [ -f "$work/data/postmaster.pid" ]; then
        pg_ctl -D "$work/data" -m fast -w stop || exit 1
    fi
    rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
git -C "$snapshot" archive -o "$work/src.tar" "$revision"
tar -xf "$work/src.tar" -C "$work"
mkdir "$work/pos"
cp pos_test.go core.sql "$work/pos/"
cd "$work"
export GOTOOLCHAIN=local GOWORK=off CGO_ENABLED=0
go test -mod=readonly -c -o "$work/check" ./pos
initdb -D "$work/data" -U tester -A trust --locale=C -E UTF8 >/dev/null
pg_ctl -D "$work/data" -o "-p 5432 -k $work -c listen_addresses='' -c unix_socket_permissions=0700" -l "$work/server.log" -w start
cd pos
env -i POS_SOCKET="$work" ../check -test.v -test.timeout=60s
