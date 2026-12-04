#!/bin/sh
set -eu
cd "$SRCROOT/../.."
# Xcode launched from Finder has a shorter PATH than a login shell.
export PATH="$PWD/.runtime/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
bundle="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
node scripts/build-android-study.mjs "$bundle/Study"
node node_modules/vite/bin/vite.js build --mode ios --target safari16 --outDir "$bundle/Atlas" --emptyOutDir
# The app reads local files directly. HTTP precompressed copies are redundant.
find "$bundle/Atlas" \( -name '*.br' -o -name '*.js.gz' -o -name '*.css.gz' -o -name '*.json.gz' -o -name '*.svg.gz' \) -delete
# Safari 16.1 has no DecompressionStream. Bundle the decoded relief grid for iOS.
gzip -d "$bundle/Atlas/data/relief.i16.gz"
