# bunnygeo privacy policy

Effective 5 December 2026

Michael Ball develops bunnygeo and is responsible for how the app handles your data. You can study on Android or iOS without an account. If you link an invited account, this policy also covers the cloud service that lets you continue studying on the website. For privacy questions, email [michael.h.s.ball+bunnygeo@gmail.com](mailto:michael.h.s.ball+bunnygeo@gmail.com).

## Studying on your phone

The iOS preview comes with its own offline atlas and scheduler. It saves answers, schedules, settings and game progress in the app on your device. It has no advertising or analytics service. You can link an invited account with an email and password, as described under **Optional cloud sync**. Device backups may include the study database, depending on your Apple backup settings. You can export statistics using the iOS share sheet or remove the local database by choosing **Delete App**.

The atlas, starting cards and scheduler come with the Android app. In local study, your answers, map guesses, ratings, review times, schedule, settings, game progress and statistics stay in the app’s private storage. A map pin records your answer to a geography question. The app does not request your device’s location.

Android’s **Settings → Apps → bunnygeo → Storage → Clear storage**, or uninstalling the app, removes the app’s local data. This can permanently erase reviews you have only on that phone.

## Optional cloud sync

When you link an invited account, the app sends study records to the bunnygeo service over HTTPS. These records can include the cards you studied, answers you typed, points you marked on the map, ratings, timestamps, response times, settings and game progress. They let the service schedule reviews, show statistics and retrieve your progress on another device. Random study-profile and review identifiers help the service recognise reviews it has already imported. While you are signed in, the phone app also keeps a copy of the account's study records, including those from your other devices, in its private storage.

Google Identity Platform handles sign-in. It processes your email address and account identifiers. With Google sign-in it can also receive profile information from Google, such as a display name or profile picture. If you use an email and password, the app sends the password over an encrypted connection to Google’s authentication service. The bunnygeo study database does not store it. The Android app encrypts saved sign-in credentials with a key held by Android Keystore. The iOS app keeps them in the iOS Keychain, which holds them on that device only.

Google Cloud hosts the study service and stores synced records in Firestore in Belgium. Authentication and infrastructure services can process IP addresses, request times and device or browser information to deliver the service, prevent abuse and investigate faults. Google may process service data in other countries. bunnygeo does not sell personal data or use advertising or third-party analytics SDKs. Personal study statistics are a feature for the learner. [Google’s authentication privacy information](https://firebase.google.com/support/privacy)

## Retention

Synced progress and account records are kept for the life of your account so that you can return to your study history. Signing out or clearing your phone leaves your cloud account and records in place. The study service keeps copies of each account’s study records as they were at the start of each day and before each database upgrade, for 14 days, so that a fault can be undone. Firestore itself retains prior versions for one hour, and there are no scheduled Firestore backups. Deleting an account deletes these copies too. If a separate maintenance copy exists when a deletion request is processed, it is included in the deletion process.

Ordinary cloud service logs are retained for 30 days. Google’s required infrastructure audit logs are retained for 400 days. These logs have their own expiry schedules. Google says its authentication service keeps sign-in IP logs for a few weeks and removes deleted users’ authentication data from its live and backup systems within 180 days. Privacy correspondence is kept as long as needed to resolve the request and meet applicable legal obligations. [Google Cloud log retention](https://cloud.google.com/logging/quotas#logs_retention_periods) · [Google authentication retention](https://firebase.google.com/support/privacy)

## Delete your account and synced data

Email [michael.h.s.ball+bunnygeo@gmail.com](mailto:michael.h.s.ball+bunnygeo@gmail.com?subject=Delete%20my%20bunnygeo%20account) from your invited address with the subject **Delete my bunnygeo account**. If you have lost access to that address, use the same contact to arrange another way to verify ownership. Please do not send a password. You can make a request even after uninstalling the app.

After verifying ownership, Michael removes the bunnygeo sign-in account, its invitation and its associated cloud study data, including review history, settings and game progress, and confirms completion by email. This does not delete your Google account. To remove local copies, clear bunnygeo’s app storage on each device as described above.

## Your privacy rights

Use the same email address to ask what data is held about you, obtain a copy, correct it or request deletion. Where applicable, you can also request restriction or portability, object to processing, or complain to your local data protection authority. Account and study data are processed to provide the cloud features you request. Security and troubleshooting records are processed for the legitimate interest of operating a secure, reliable service.
