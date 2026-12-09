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
# The relief shading tiles and the terrain table, shared with the website and Android.
cp data/terrain.json "$bundle/terrain.json"
rm -rf "$bundle/terrain"
cp -R public/data/terrain "$bundle/terrain"
# The elevation grid for the 3D terrain.
gzip -dc public/data/relief.i16.gz > "$bundle/relief.i16"
# Flags render once into the cache and are copied into each build.
node scripts/render-ios-flags.mjs .cache/ios-flags
rm -rf "$bundle/flags"
cp -R .cache/ios-flags "$bundle/flags"
