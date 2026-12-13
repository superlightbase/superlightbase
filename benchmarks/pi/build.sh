#!/bin/sh
# Run on the build host and copy only the resulting files to a private Pi directory.
set -eu
dest=$(mktemp -d /tmp/slb-arm64.XXXXXXXX)
cd "$(dirname "$0")"
src=$PWD
build=$(mktemp -d /tmp/slb-build.XXXXXXXX)
trap 'rm -rf "$build"' EXIT

snapshot() {
    git -C "$src/../../research/$1" archive --prefix="$1/" -o "$build/src.tar" "$2"
    tar -xf "$build/src.tar" -C "$build"
}
snapshot staticbackendhq 7c37570311c38630622b109b9f1a9f02e7aeee72
snapshot pocketbase-active 8e44a21343687c926bc03aadf19e64cf2065ad5d
export CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOWORK=off GOTOOLCHAIN=local
compile() {
    go build -p 4 -mod=readonly -trimpath -ldflags='-s -w' -o "$dest/$1" "$2"
}
compile slb .
compile load ./load
cp run.py "$dest/"
cd "$build"
python3 "$src/patch.py"
(cd staticbackendhq && compile sb ./cmd)
(cd pocketbase-active && compile pb ./examples/base)
echo "$dest"
