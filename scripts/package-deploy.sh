#!/bin/sh
# Release artifacts only. Never archive the project directory or a live deployment.
set -eu
cd "$(dirname "$0")/.."
if command -v sha256sum >/dev/null 2>&1; then
    (cd bin && sha256sum -c SHA256SUMS)
else
    (cd bin && shasum -a 256 -c SHA256SUMS)
fi
COPYFILE_DISABLE=1 tar -czf bin/superlightbase-deploy.tar.gz \
    Dockerfile .dockerignore compose.yaml \
    bin/slb-linux-amd64 bin/slb-linux-arm64 bin/SHA256SUMS \
    deploy/core.json deploy/Caddyfile deploy/init-db.sh deploy/state/.keep \
    deploy/README.md deploy/preflight.py deploy/up.sh deploy/verify.py deploy/benchmark.py
