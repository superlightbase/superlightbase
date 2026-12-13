#!/bin/sh
# Read-only snapshots for review. Never run third-party scripts here.
set -eu
mkdir -p research
for repo in staticbackendhq/core pocketbase/pocketbase prest/prest PostgREST/postgrest; do
  dest="research/${repo%/*}"
  if [ ! -e "$dest" ]; then
    git clone --no-checkout --depth=1 "https://github.com/$repo.git" "$dest"
  fi
  echo "$repo"
  git -C "$dest" log -1 --format='%H %cI'
  git -C "$dest" ls-tree -r --name-only HEAD | grep -Ei '^(license[^/]*|go.mod|security.md|readme.md|.*\.cabal)$' || true
done
