#!/bin/sh
set -eu
cd "$SRCROOT/../.."
# Xcode launched from Finder has a shorter PATH than a login shell.
export PATH="$PWD/.runtime/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
bundle="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
# The study engine, the place catalog and the screen labels, shared with Android.
node scripts/build-android-study.mjs "$bundle/Study"
# The base map, in the same packed file Android reads.
node scripts/pack-atlas.mjs "$bundle/world.bin"
cp src/cityCountries.json "$bundle/cityCountries.json"
# Flags render once into the cache and are copied into each build.
node scripts/render-ios-flags.mjs .cache/ios-flags
rm -rf "$bundle/flags"
cp -R .cache/ios-flags "$bundle/flags"
