# Bunny Geo for Android

The Android app opens the existing map, cards and games in the user's browser session. Installing it creates a Bunny Geo launcher icon. On a verified production domain it opens as a full-screen Trusted Web Activity. Before verification it opens as a Custom Tab. Google sign-in stays in the browser, and ratings go straight to the same server as desktop reviews. This first version requires a connection to the server.

## Try it on a phone or emulator

1. Run the local Bunny Geo server on the computer. Enable USB debugging on your phone, or start an Android emulator with Chrome. Use `adb devices` to see the target.
2. Open `mobile/android/` in Android Studio, or use the included Gradle wrapper with JDK 17+ and Android SDK 36.
3. With one device connected, run these commands from the repository root.

```sh
mobile/android/gradlew -p mobile/android :app:assembleDebug
adb reverse tcp:4387 tcp:4387
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n me.mhsb.geo.debug/me.mhsb.geo.StudyActivity
```

The debug app opens `http://127.0.0.1:4387/` on the device. USB forwarding works with the server's existing loopback binding. Reviews made here count in the connected collection. For disposable testing, start a separate server with `GEO_ORIGIN=http://127.0.0.1:4387 PORT=4391 GEO_DATA_DIR="$(mktemp -d)" npm start` and use `adb reverse tcp:4387 tcp:4391`. Disconnect it with `adb reverse --remove tcp:4387`.

## Hosted build

The release variant opens `https://geo.mhsb.me/`. Build an unsigned bundle with `mobile/android/gradlew -p mobile/android :app:bundleRelease`. Keep signing keys outside Git. The launch screen works in browser-tab mode once the hosted site exists. For full-screen verification, publish the following as `/srv/bunny-geo/.well-known/assetlinks.json` on the host. Replace the example fingerprint with the SHA-256 fingerprint of the certificate used to sign the installed app. For Play App Signing, use the app signing certificate from Play Console. The HTTPS proxy serves just this association publicly.

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "me.mhsb.geo",
    "sha256_cert_fingerprints": ["YOUR_RELEASE_CERTIFICATE_SHA256"]
  }
}]
```

The shared React UI stays in the root project. iOS and offline scheduling are future work. [Android Trusted Web Activities](https://developer.chrome.com/docs/android/trusted-web-activity/)
