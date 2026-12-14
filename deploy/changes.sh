#!/usr/bin/env bash
# Prints true when a push to main changes any file a deploy or build target reads.
# Compare the whole push, including deleted files. A new or rewritten main may
# have no reachable base commit, in which case build from its current tree.
set -euo pipefail
before=${1:?expected the commit before the push}
after=${2:?expected the commit being deployed}
case "${3:?expected a target: cloud-run, signin, signin-workflow, android or ios}" in
  cloud-run)
    paths=(Dockerfile .dockerignore package.json package-lock.json index.html tsconfig.json vite.config.ts
           src/ public/ server/ data/places.json data/approved-facts.json data/vocabulary.json
           scripts/geo.mjs scripts/local-api.mjs deploy/cloud-run/ deploy/changes.sh .github/workflows/ci.yml)
    ;;
  signin)
    paths=(deploy/signin/ src/fonts/ package.json package-lock.json public/bunny-geo-touch.png
           public/favicon.ico public/favicon-dark.ico public/favicon.svg public/bunny-geo-mark.svg mobile/play/icon-512.png)
    ;;
  signin-workflow)
    paths=(deploy/firebase/ deploy/changes.sh .github/workflows/ci.yml)
    ;;
  android)
    # Everything the Gradle build packages: the shared scheduler and server code, place data, map and flag assets,
    # and the server reply samples its tests replay.
    paths=(mobile/android/ mobile/engine/ server/ data/places.json data/vocabulary.json data/terrain.json tests/samples/
           tests/fixtures/terrain-frames.json src/cityCountries.json public/data/ public/flags/ scripts/build-android-study.mjs
           scripts/pack-atlas.mjs scripts/check-android-assets.py package.json package-lock.json deploy/play/ deploy/changes.sh
           .github/workflows/ci.yml)
    ;;
  ios)
    # The iOS app bundles the study engine built from the server code, the packed map, the flags and the city list.
    paths=(mobile/ios/ mobile/engine/ server/ data/places.json data/vocabulary.json data/terrain.json public/data/
           public/flags/ src/cityCountries.json tests/fixtures/terrain-frames.json package.json package-lock.json
           scripts/build-android-study.mjs scripts/pack-atlas.mjs scripts/render-ios-flags.mjs deploy/changes.sh
           .github/workflows/ci.yml)
    ;;
  *) echo "Unknown target: $3" >&2; exit 2 ;;
esac
git rev-parse --verify --quiet "$after^{commit}" >/dev/null
if ! git cat-file -e "$before^{commit}" 2>/dev/null; then
  echo true
  exit 0
fi

if git diff --quiet "$before" "$after" -- "${paths[@]}"; then
  echo false
else
  status=$?
  [[ $status == 1 ]] || exit "$status"
  echo true
fi
