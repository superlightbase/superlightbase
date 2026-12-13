#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p bin
(cd apps/studio && npm ci --no-fund --no-audit && npm run build)
export CGO_ENABLED=0
build() {
    go build -mod=readonly -trimpath -ldflags="-s -w" -o "bin/$1" ./cmd/slb
}
build slb
for arch in arm64 amd64
do
    GOOS=linux GOARCH="$arch" build "slb-linux-$arch"
done
(cd bin && shasum -a 256 slb-linux-arm64 slb-linux-amd64 > SHA256SUMS)
