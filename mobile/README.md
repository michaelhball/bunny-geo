# bunnygeo for Android

A fresh install opens on **study**. The public atlas, study collection and scheduler ship in the app. Reviews, settings, statistics and continent games work on the phone with or without a connection. Fresh profiles start with countries worldwide, naming and locating, 15 new cards per day and up to 150 scheduled reviews per day.

Each local profile has its own private SQLite database. Updates reuse that database and back it up on the device before migrating its schema. The study engine runs the migration (`mobile/engine/migrate.mjs`), the same code on Android and iOS; each app supplies only the migration steps and the backup copy. Uninstalling or clearing app storage removes local study data.

In landscape, tap **Hide sidebar** on the map for more room to explore. Tap **Show sidebar** or use Android Back to return to the controls.

## Install a standalone preview

From the repository root, install the JavaScript dependencies and build the hosted preview with Node.js 24+, JDK 17 and Android SDK 36. This build starts in on-device mode. Android 7.0 (API 24) is the minimum.

```sh
npm ci
mobile/android/gradlew -p mobile/android :app:assembleHosted
adb install -r mobile/android/app/build/outputs/apk/hosted/app-hosted.apk
```

Open **bunnygeo** on the phone. For later updates, use the same build variant and signing key. The sideloaded preview and Play release install as separate apps and have separate local databases.

## Progress backup

When you study signed out, the app saves your progress to one compressed file whenever you leave it: settings, card schedules, ratings, the study log and continent games, without the place catalog (about 830 KB for 3,000 ratings). Android's backup service keeps that file and nothing else from the app. After a reinstall or on a new phone, the app restores it into the catalog it ships, matching cards by ID, and leaves out cards for places that catalog lacks. Linking an account moves your progress to the account and deletes the file, and signing out later starts an empty collection.

## Optional cloud sync

Open **settings → Cloud → Link an invited account** to combine local reviews with that account’s web history. Review IDs make interrupted uploads safe to retry. When two devices studied the same version of a card, both reviews count in history and the existing cloud schedule takes precedence. An established account keeps its study preferences. Signing out returns to a signed-out collection on the phone. Pending account uploads stay associated with their original owner.

## Studying a signed-in account

A signed-in phone studies the account on its own collection, so study works the same with or without a network. Signing in sends the phone's signed-out reviews to the account and takes the account's progress: every rating, the schedule of each rated card, settings, paused cards and continent games. The study screen waits for that first download, because the catalog the app ships would show the account's cards as new.

After a rating, or a change to settings or a card, Android sends it to the account in the background once the phone has a network, about 30 seconds later and with retries. The phone sends nothing while nothing waits. When the app opens, and on a return to it ten minutes or more after the last sync, the phone takes other devices' changes behind the open screen. **Sync** on the study screen does this at once. Each review keeps its original time and identity, and retrying after a lost response counts it once. When another device changed a card's schedule first, both attempts stay in the account's history and the phone takes the schedule the account kept. Ratings that versions up to 0.0.23 saved from downloaded questions reach the account in the first sync, and the questions they did not rate are dropped.

The native app includes the continent game, settings, statistics and all scheduled study decks. Under settings, enable the directions you want and choose the active study deck. A signed-in phone keeps its games and settings in step with the account. Stats includes period filters, per-card history and a JSON export.

## Emulator test

On every version tag, every Monday and on a manual run, GitHub Actions installs the app on an Android emulator and uses it as a learner does. A fresh install studies a card and keeps it after the app is stopped and relaunched. The newest earlier release and 0.0.21 each study a card, and this build installs over them without losing the card. Then Android backs the app up, the app is uninstalled and installed again, and the restore brings the reviews back. The job builds every app version as `offlineTest` from its own commit, all signed with the runner's debug key. To run it on your own emulator:

```sh
node scripts/build-release-apk.mjs <commit of an earlier release> old.apk
node scripts/emulator-test.mjs --serial <emulator serial> --current mobile/android/app/build/outputs/apk/offlineTest/app-offlineTest.apk --previous 0.0.21=old.apk
```

The test uninstalls `bunnygeo test` first, and leaves Android's backup settings as it found them.

## Build variants and Google sign-in

The hosted preview and release use the same invited accounts as [the website](https://geo.agiantbunny.com). Choose **Continue with Google** or enter the email and password used on the website. **Create a password** and **Forgot password?** send an email link. After choosing a password, return to the app to sign in.

The app retrieves its production tenant configuration from the hosted sign-in page and authenticates directly with Google Identity Platform. It encrypts the renewable session using Android Keystore. The study API identifies the account before the phone opens the account's collection. To switch accounts, choose **Sign out** under **settings → Cloud**. Pending reviews stay on the phone and resume syncing when their owner signs back in. The USB debug build uses its own package and local database.

Google sign-in uses Android Credential Manager. Its web client ID must match the Google provider configured in the website’s Identity Platform tenant. The Android OAuth registration must match the installed package (`me.mhsb.geo.preview` for the preview) and its signing certificate.

The Play release uses `com.agiantbunny.geo`. Install NDK `27.3.13750724` in Android Studio’s SDK Manager for native crash symbols, then build a release bundle with `mobile/android/gradlew -p mobile/android :app:bundleRelease`. On a new version tag, GitHub Actions builds and checks the tagged commit, signs the tested bundle, and publishes it with release notes to internal testing. A separate manual run on the tag publishes that version to closed testing. [Tagging a release](../README.md#development)

A bundle built locally needs an upload signature for Play. For Google sign-in on Play-installed builds, register the release package and the **Play app signing certificate** with the Google sign-in provider. For a separate, signed-out install alongside the preview, build `:app:assembleOfflineTest`. Its launcher label is **bunnygeo test**.

Use `v0.0.X` tags for pre-release Android builds and reserve `v0.1.0` for the first official tester release. The workflow derives an increasing Play version code from the tag. For example, `v0.0.22` produces version code 25.

## Develop against a local web server over USB

Start the desktop server with `npm start`. Enable USB debugging on the phone and authorize the computer, or start an emulator. With Node.js 24+, Android SDK 36 and JDK 17 or newer installed, run these commands from the repository root.

```sh
npm ci
mobile/android/gradlew -p mobile/android :app:assembleDebug
adb devices
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:4387 tcp:4387
adb shell am start -n me.mhsb.geo.debug/me.mhsb.geo.StudyActivity
```

With several devices connected, use `adb -s SERIAL` for each device command. Forward the port again after reconnecting USB. The debug build connects to the desktop API through device loopback. Reviews count toward the connected collection. To test a separate collection, run the following in a separate terminal and use `adb reverse tcp:4387 tcp:4391` on the test emulator.

```sh
GEO_ORIGIN=http://127.0.0.1:4387 PORT=4391 GEO_DATA_DIR="$(mktemp -d)" npm start
```
