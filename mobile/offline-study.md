# Offline packs for linked accounts

The phone should be able to download today's work, finish several reviews in airplane mode, survive a restart and sync automatically when the app next has a connection. The web and phone can show different due counts while the phone has unsent reviews. After sync they should agree on each card's schedule and the history of what the learner actually did.

## Starting point

The Android atlas and downloaded browse geometry already work offline. The existing study protocol can save one question, an answer check and an unsent rating in the phone's SQLite database. The web can prefetch up to four speculative prompts. A preview by itself creates no durable attempt. The server already checks card versions and deduplicates online ratings by attempt token.

On the web, a verified Google IAP identity selects an account. Guests receive the shared catalog and have their own schedule, review history, settings and game state. The existing Android service authenticates a single owner through Cloud Run IAM. Adding a guest as an invoker of that service would route the guest to the owner's data.

## First milestone contract

1. While online, request `POST /api/study/offline/pack`. The response contains up to four distinct, due map questions for naming or locating a place, the study day and the time it ends. Each question includes its saved solution and an account-scoped attempt token. Ordinary queue rules still determine eligibility. Downloading or replacing a pack adds zero completed reviews.
2. Store the pack on the phone for use after a cold start. While offline, the learner can reveal the downloaded solution and rate their recall. Commit their submitted answer, rating and attempt token together with the move to the next prompt. When the pack runs out or its study day ends, stop offering new questions until the next download. An already started question can still be finished.
3. On reconnect, send queued attempts in order to `POST /api/study/offline/review`. Each includes the attempt token, submitted answer, rating, elapsed answer time and completion timestamp. Retry the identical submission after an interruption. Persist its acknowledgement before retiring it from the outbox. The server must return the original result if a previously committed submission is sent again.
4. An `applied` acknowledgement means the server recorded the attempt and advanced the schedule. A `conflict` acknowledgement means the attempt was recorded and the existing schedule was kept. This covers a card reviewed elsewhere, paused, archived or made ineligible while the phone was offline. The phone can acknowledge either outcome and continue uploading the remaining cards. A timeout alone gives the phone no information about which result was committed.

## When the same card was reviewed elsewhere

Suppose the phone downloads Paris at version 12. While it is disconnected, the learner rates Paris **Easy** on the web, advancing it to version 13. The learner also rates the downloaded question **Again** on the phone.

Keep both real attempts and apply a single scheduling transition from version 12. Keep the web's committed interval. Store the phone attempt with its answer, rating, completion time and a marker that another review already advanced this version. Count the two attempts in activity history. Count only the applied review in FSRS interval and new-card metrics.

If the phone syncs first and the open web prompt refers to the same previous card version, record the web rating in history and keep the interval from the phone. A stale prompt after a manual edit or reset retains the usual rejection. Other study decks and downloading several days' work are later extensions.

## Identity, time and migration

- Bind each queue and unsent attempt to the service and the last signed-in Google subject that obtained it. Keep loopback debug data separate. The server derives the account from verified credentials. An email or account identifier in a request body cannot authorize a write. The catalog can be shared. The current question, answers, due counts, settings and private history belong to one account.
- When credentials expire, keep unsent work on the device. Before uploading, confirm the account from the server. On a shared phone, switching or signing out must hide the previous user's private data and suspend their uploads. Returning to the original account can resume them.
- Capture completion time separately from upload time, and record active answer duration separately from time spent offline. Attribute activity to the original study day using the app's 4 a.m. boundary. Validate timestamps against issue and receipt times before using them for scheduling. Cover a late upload and a daylight-saving transition in tests.
- Preserve the existing single-card session on upgrade, including a checked answer or an unsent rating. New installations can start with an empty queue. Drain legacy work through its original owner transport before enabling account switching. A failed migration must leave the original pending review recoverable.

## Rollout and acceptance

Start with a local server, disposable data and an emulator. Issue three different due cards, disconnect, rate two, force-stop the app and rate the third after reopening. Drop an upload response after the server commits, restart both clients, then sync twice. Expect three distinct completed attempts, the correct due states and no remaining uploads. Repeat with the same card open on both devices, one suspended card, and a queue that runs out.

Exercise a second identity locally before admitting anyone else. Two users should see the same card content, different due states after different ratings, independent settings and independent game progress. Verify a switch with an unsent review, including signing back in as its original owner. Then test real Google sign-in with two browser profiles against an isolated test service. For an initial invitation, explicitly allow one verified Google account at the access proxy and in the app. Keep the live site owner-only until the guest path and Android account routing pass these checks. Self-service invitations can wait.
