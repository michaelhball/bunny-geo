#!/usr/bin/env bash
# Compare the whole push, including deleted files. A new or rewritten main may
# have no reachable base commit, in which case build from its current tree.
set -euo pipefail
before=${1:?expected the commit before the push}
after=${2:?expected the commit being deployed}
git rev-parse --verify --quiet "$after^{commit}" >/dev/null
if ! git cat-file -e "$before^{commit}" 2>/dev/null; then
  echo true
  exit 0
fi

# These are the inputs copied into the production image and its rollout code.
if git diff --quiet "$before" "$after" -- \
    Dockerfile .dockerignore package.json package-lock.json index.html tsconfig.json vite.config.ts \
    src/ public/ server/ data/places.json data/approved-facts.json data/vocabulary.json \
    scripts/geo.mjs scripts/local-api.mjs deploy/cloud-run/ .github/workflows/ci.yml; then
  echo false
else
  status=$?
  [[ $status == 1 ]] || exit "$status"
  echo true
fi
