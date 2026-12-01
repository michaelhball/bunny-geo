# bunny geo for Android

The Android app draws the atlas on a native Canvas. Drag to pan, pinch or double-tap to zoom, and tap to place a pin. Scheduled geography reviews support naming a highlighted place, locating a place and tracing a feature. The desktop server checks answers, returns approved facts and sets the next review interval.

In landscape, tap **Hide sidebar** on the map for more room to explore. Tap **Show sidebar** or use Android Back to return to the controls.

The base map ships in the APK. Opening the app or returning to it sends pending answers and ratings, then downloads the current due counts. The hosted app tries to reconnect with a previously authorized Google account. If prompted, sign in and the sync continues automatically. The browse catalog downloads in the background on the first sync of each study day or when the collection size changes. **Sync places** can also refresh it manually. Place search, outlines and shaded relief then work offline. In browse, select a place and turn on Terrain to open its regional 3D surface. Details and cards shows the shared schedule and lets you pause or resume individual cards when connected. The app keeps the current card, checked answer and unsent rating in a private SQLite database. If the connection drops after checking an answer, rate it normally. Reopen the app or tap **Sync rating** after reconnecting. The server deduplicates repeat submissions using the review token.

## Run over USB

Start the desktop server with `npm start`. Enable USB debugging on the phone and authorize the computer, or start an emulator. With Android SDK 36 and JDK 17 or newer installed, run these commands from the repository root.

```sh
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

## Current scope

From **study**, tap **Download offline map cards** while connected, then **Study saved cards**. A pack contains up to four scheduled naming or location prompts from the active deck. Submit your answer, compare it with the saved map solution, and rate your recall. The phone saves your rating and opens the next card in one SQLite transaction. You can close the app and continue later. Start saved cards before the end of the server's study day. A card already on screen can be finished afterward.

Queued ratings sync when you return to the app, reconnect while it is open, or tap **Sync**. Each review keeps its original time and identity. If the same card changed elsewhere, the server records the offline attempt and keeps the newer schedule. When an ordinary online map question loses connectivity mid-card, **Show saved solution** also lets you rate that single card locally.

The native app includes the continent game, settings, statistics and all scheduled study decks. Under settings, enable the directions you want and choose the active study deck. Games and settings use the connected server. Stats includes period filters, per-card history and a JSON export. Build an unsigned release bundle with `mobile/android/gradlew -p mobile/android :app:bundleRelease`.

## Internet build

The hosted preview and release variants connect to the private bunny geo Cloud Run URL over HTTPS. They use Android Credential Manager for Google sign-in. The app stores the short-lived Google ID token encrypted with Android Keystore and sends it only to that fixed endpoint. It reuses a valid token after restart and requests a fresh credential from Google when needed. The USB debug build uses its own package and local database.

Build the preview with `mobile/android/gradlew -p mobile/android :app:assembleHosted`. The project includes the public web client ID for bunny geo. To use another registration, override `bunnyGeoWebClientId` in your local Gradle properties. Google also needs the Android OAuth registration for the installed package (`me.mhsb.geo.preview` for the preview) and its signing certificate. The service must accept the web client ID as a Cloud Run custom audience and grant your account invocation access. Google sign-in and live reviews require a configured client and an initialized cloud collection.
