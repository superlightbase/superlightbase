#!/bin/sh
# Build only from a trusted checkout. No credentials or live database needed.
set -eu
cd "$(dirname "$0")/.."
unset SLB_API_KEY SLB_DATABASE_URL SLB_STORAGE_DIR SLB_TEST_S3 SLB_PORT SLB_MAX_CONNECTIONS
unset SLB_DATABASE_PASSWORD_FILE SLB_API_KEY_FILE SLB_S3_SECRET_ACCESS_KEY SLB_S3_ACCESS_KEY_ID
go mod verify
sh scripts/build-core.sh
version=$(./bin/slb --version | awk '{print $NF}')
if [ "${GITHUB_REF_TYPE:-}" = tag ] && [ "$GITHUB_REF_NAME" != "v$version" ]; then
    echo "Release tag and Core version differ" >&2
    exit 1
fi
(cd apps/studio && node --test ./*.test.js)
(cd packages/sdk && npm ci --no-audit --no-fund && npm test)
go vet ./...
go test -race ./...
python3 -B scripts/test-preflight.py
python3 -B scripts/test-installer.py
python3 -B benchmarks/load/test_endurance.py
SLB_TEST_SDK=1 SLB_TEST_MAIL=1 SLB_TEST_MFA=1 SLB_TEST_OAUTH=1 SLB_TEST_PAGES=1 SLB_TEST_RECOVERY=1 sh scripts/test-core.sh
python3 scripts/test-setup.py bin/slb
python3 scripts/test-webhooks.py
sh scripts/package-deploy.sh
python3 scripts/test-release.py bin/superlightbase-deploy.tar.gz --version "$version" --check-only
# Stage into a new folder to avoid picking up files from a previous build.
stage=$(mktemp -d "$PWD/bin/release.XXXXXXXX")
cp bin/superlightbase-deploy.tar.gz "$stage/superlightbase-deploy-$version.tar.gz"
(cd packages/sdk && npm pack --pack-destination "$stage")
(cd skills && zip -q -r "$stage/superlightbase-skill-$version.zip" superlightbase -x '*__pycache__*' '*.pyc' '*/.DS_Store')
(cd "$stage" && shasum -a 256 ./*.tar.gz ./*.tgz ./*.zip > SHA256SUMS && shasum -a 256 -c SHA256SUMS)
echo "Packages ready in $stage"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf 'directory=%s\n' "$stage" >> "$GITHUB_OUTPUT"
fi
