# bunnygeo API

The web study API is available at `http://127.0.0.1:4387/api`. It binds to loopback by default; the local API works independently of Anki and the browser. `GET /api/docs` returns the machine-readable OpenAPI contract. Requests that change data use `Content-Type: application/json`. Errors return a non-2xx status and `{ "error": "…", "retry": … }`. `retry` says whether sending the same request again can succeed. It is `false` when the request itself is at fault (HTTP 400, 404, 405, 413 and 415, and a 409 for an ID already used with different content), so a client can discard what it sent. Otherwise it is `true`, including HTTP 500 for an unexpected server failure, whose details stay in the server log. HTTP 403 with `"signIn": "rejected"` means the signed-in identity has no account here.

The server accepts same-origin browser API requests and local CLI clients. JSON bodies have a 256 KiB limit, or 40 MiB for place geometry and backup restores. Oversized requests return HTTP 413.

The catalog is read-only over the web. Creating, updating or archiving places, reading or changing editorial decisions, publishing facts, and full backup export/restore require the local owner socket. TCP requests to these operations return HTTP 403. The CLI selects the transport automatically. The OpenAPI contract marks these operations with `x-owner-socket-only`. Web clients can record reviews, play games, pause cards and choose bundled packs.

On the hosted web service, Google IAP authenticates each request. The server verifies the signed identity and admits only explicitly configured accounts. The owner uses the original collection. Other admitted accounts start with the catalog's default places and their own scheduling, settings, statistics and game state. Every account reads its places from the place catalog the server ships, so a request for one account never reads another account's collection. Hosted authentication is invitation-only. When `GEO_IDENTITY_PROJECT` and `GEO_IDENTITY_TENANT` are configured, `GEO_OWNER_UID` maps the owner’s verified Identity Platform account to the existing owner collection. Each entry in `GEO_IAP_GUESTS` pins a verified email and UID to a separate collection. Both Google and password sign-in use that same mapping. Hosted API responses identify the active account with `X-Bunny-Geo-Account`. Clients can echo this value to reject a request after an account switch (HTTP 409). An IAP session from the sign-in page lasts an hour. The web page sends `X-Requested-With: XMLHttpRequest`, so IAP answers a request after the session ends with HTTP 401 and the header `X-Goog-IAP-Generated-Response` instead of a redirect to the sign-in page. The page then reloads, which passes through the sign-in page and renews the session.

The hosted native Android app sends its tenant-issued ID token as an HTTPS bearer credential to the same IAP-protected web API. It pins the returned `X-Bunny-Geo-Account` on subsequent requests, including offline review uploads. The multi-account service requires this header when linking a device or uploading saved reviews and returns HTTP 409 for a missing or mismatched account. The app ends its sign-in only when IAP itself refuses the token (an answer with `X-Goog-IAP-Generated-Response`) or the server answers `"signIn": "rejected"`.

Set `GEO_ORIGIN` to the primary web origin and list any additional HTTPS origins in `GEO_CUSTOM_ORIGINS`, separated by spaces. All configured hostnames use the same IAP service and account policy.

The isolated sign-in service (`bunny-geo-signin-test`) reports `storage: "test"` and offers eight sample countries. In linked sign-in mode the overview also returns `linkedSignIn: true`. IAP must attest to the configured Identity Platform tenant, invited UID, verified email and an enabled sign-in method (Google or password). Both methods open the same schedule in the named `bunny-geo-signin-test` Firestore database. The Google-only smoke-test configuration uses an in-memory schedule.

On the hosted sign-in page, **Continue with Google** opens the study site directly. **Create a password** emails a one-time sign-in link to verify the invited address before setting its first password. Enable email-link sign-in and disable end-user sign-up in each deployment’s tenant. Apply `deploy/signin/password-policy.json` to the tenant with the field mask `passwordPolicyConfig`. The provider enforces 15 to 4096 characters for passwords, including password changes and resets. Returning users can sign in with their existing password or use **Forgot password?** for recovery.

## CLI

```sh
node scripts/geo.mjs GET /api/stats
node scripts/geo.mjs GET /api/places
node scripts/geo.mjs GET /api/places/france
node scripts/geo.mjs PATCH /api/settings '{"newPerDay":20}'
node scripts/geo.mjs PATCH /api/cards/france:locate '{"suspended":true}'
node scripts/geo.mjs POST /api/places @new-place.json
node scripts/geo.mjs GET /api/backup > backup.json
```

Set `GEO_URL` for another local port and `GEO_DATA_DIR` for a custom database directory. On macOS and Linux the owner socket lives at `GEO_DATA_DIR/owner/<port>.sock` inside a directory accessible only to the server account. In Docker run the CLI with `docker compose exec -T geo node scripts/geo.mjs`. Use the Linux container for owner operations on Windows. IDs are stable slugs in the bundled collection; custom places receive UUIDs unless you supply an ID. Never infer an ID from a display name—query the collection first.

## Collection and cards

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/health` | Readiness, app version, SQLite query status, and schema version |
| GET | `/api/places` | Active places without geometry; `?geometry=true` includes shapes; `?archived=true` also includes archived places |
| GET | `/api/places/:id` | Complete place, including geometry |
| POST | `/api/places` | Create a place and both question cards |
| PATCH | `/api/places/:id` | Update name, notes, aliases, geometry, classification, region, center, or archived status |
| DELETE | `/api/places/:id` | Archive, preserving cards and history; restore with `PATCH {"archived":false}` |
| GET | `/api/cards` | Full scheduling state; optional `?placeId=france`. `dueDay` is the YYYY-MM-DD study date for review cards, or null for new/short learning cards. |
| GET | `/api/cards/:id` | One card, FSRS memory state, and `dueDay` |
| PATCH | `/api/cards/:id` | Pause/resume (`suspended`), change review date (`due`, ISO timestamp), or return a card to new (`reset:true`); history is retained |
| GET / PATCH | `/api/settings` | Read or update study settings |

Create a location with an approximate marker:

```json
{
  "id": "lake-baikal",
  "name": "Lake Baikal",
  "kind": "water",
  "region": "Asia",
  "info": "A lake in southern Siberia.",
  "aliases": ["Baikal"],
  "geometry": { "type": "Point", "coordinates": [108, 53.5] }
}
```

Use a GeoJSON `Polygon` or `MultiPolygon` for automatic map checking. Coordinates are **[longitude, latitude]**, rings must be closed, and longitude/latitude must be within ±180/±90. Point locations are self-graded. `center` is a `[longitude, latitude]` location for future framing uses; geometry is used to frame the current map. `small:true` allows a 3 km near-boundary tolerance. Polygon boundaries are atlas approximations, not survey data.

Fresh collections start with countries worldwide. Territories, water and broader regions can be enabled in settings. The `region` kind covers broader places such as continents and Scandinavia. The separate `region` field is any string used by the “Parts of the world” study filter; an empty `settings.regions` array includes the whole world. Display notes are plain text; imported HTML is displayed without markup. Typed names and aliases treat “&” and “and” as equivalent and ignore case, accents, other punctuation, and an initial “the”. They accept common British and American spellings of whole geographical words, including “harbour”/“harbor”, “centre”/“center” and “grey”/“gray”. Typed vocabulary terms also accept variants such as “dyke”/“dike” and “savanna”/“savannah”. Answers display the collection’s original spelling. When a typed place name or vocabulary term is close to the answer, a study check can return `spellingHint: true` alongside `correct: false`. The user sees the standard spelling and chooses their own recall rating. The article after “Republic of” is optional, so “The Republic of Congo” matches “Republic of the Congo”.

Creating/editing a place never resets its cards. Changes increment card versions so an older question cannot overwrite a newer edit. A card's ID is `<place-id>:<mode>`, for example `<place-id>:locate` and `<place-id>:identify`. `server/card-modes.mjs` lists every mode, deck and place type with the labels the apps show for them.

## Study lifecycle

1. `POST /api/study/next {}` gets an eligible card and an opaque `token`. It does not change progress. `{"practice":true}` creates an unscheduled practice question; optional `placeId` and `mode` select a practice card.
Every question's `card` carries the words to show with it: `prompt` (the heading), `instructions` (how to answer, or `null`), `placeholder` (the label of a typed answer, or `null` for a pin or a choice) and `check` (the check button's label). An outline card also carries `outline`, the country drawn as SVG: `viewBox` frames every part, `focusedViewBox` frames the main land closer when tiny outlying islands would shrink it (otherwise `null`), and `paths` holds one SVG path per polygon. Its `geometry` stays for Android 0.0.23 and older.
2. `POST /api/study/check` with the token and an answer returns correctness, the answer geometry, and the four upcoming intervals. Its `title` is the answer's heading, `note` a line about the capital or flag (or `null`), and `flag` the correct flag for flag questions (or `null`). Downloaded questions carry the same three fields in `feedback`. Replies to capital and flag questions also keep the whole capital and flag entry in `facts` for Android 0.0.23 and older. This does not change progress. For offline map study, request `offline: true` on `study/next` to include the solution in `offlinePlace`. On `study/check`, clients can send a stable `checkId` with the identical answer to retry before rating, and `elapsedMs` to exclude time spent waiting for sync.
3. `POST /api/study/rate` with token and integer `rating` saves the review atomically. Web study sends an optional `nextShuffle` string (up to 128 characters) to receive `next` and `stats` with the saved rating. A retry preserves the grade and reuses the next attempt if the same card version is still next. Ratings: **1 Again, 2 Hard, 3 Good, 4 Easy**. The user's rating, not the automatic map result, drives scheduling.

```sh
node scripts/geo.mjs POST /api/study/next '{}'
# Use the token returned above:
node scripts/geo.mjs POST /api/study/check '{"token":"TOKEN","answer":{"point":[2.35,48.85]}}'
node scripts/geo.mjs POST /api/study/rate '{"token":"TOKEN","rating":3}'
```

On `POST /api/study/rate`, send `nextShuffle` and `offline: true` together to receive the next scheduled question, its offline map solution when applicable, and statistics in the rating response.

While the Study landing page is open, `POST /api/study/opening` with a fresh 32-character lowercase hex `startKey` and the session `shuffle` previews the first scheduled card. Its token can be used with `study/upcoming` and the same start key to prepare the following prompts. Neither preview creates an attempt or starts the answer timer. When the learner presses Start, issue `study/next` with the same key, shuffle and `preparedToken`. The scheduler selects the current head again. Reuse the preview geometry only when the issued token matches and the server returns `reusePreparedGeometry`. If it selects another card or the queue is empty, use the new response.

During a question, `POST /api/study/upcoming` with its `token` and the session `shuffle` returns up to four potential prompts in order. This read-only operation creates no study attempts. Send the first buffered token as `preparedToken` on check. A matching `preparedToken` in the reply confirms the cached candidate for display while saving the rating. Short learning repeats and exhausted queues can produce an empty buffer.

For a locate question, set `includePinGeometry: true` to receive an object with `prompts` and, when the issued card is still current, `pinGeometry` containing its exact `geometry` and `version`. The optional integer `limit` (0–4, default 4) limits the number of upcoming prompts. A client that has already received the outline for this token can send its version as `questionGeometryVersion` on check and use its copy when the response confirms `reuseQuestionGeometry`. If the outline is still loading, check normally to get it with the answer.

On refill, pass up to four `heldTokens`. Matching candidates appear as `{token}` in queue order and other candidates include the complete card. To prepare upcoming pin or trace answers, send `{"cards":[{"id":"canada:locate","version":0}]}` to `POST /api/study/pin-outlines`, with up to four cards from the preview. It returns an array of matching `{id, version, geometry}` records. Fetching these outlines separately lets the browser display the next prompt as soon as it arrives. Both preview operations are read-only.

A standalone Android installation creates its own SQLite collection and assigns each completed review a UUID. Linking uses the authenticated account and the expected `X-Bunny-Geo-Account` header. `POST /api/study/device/link` accepts a device profile UUID, settings, paused card IDs and game rounds. An untouched account adopts local settings. Solved game countries are combined. Repeating the same link is safe.

`POST /api/study/device/reviews` accepts the profile UUID and up to eight events in device commit order. Each event includes `id`, `cardId`, preceding review ID (`parent`), `started`, `at`, original study `day`, `grade`, and ordered answer `checks` with timestamps and response times. The reply acknowledges each UUID as `applied` or `conflict`. Both outcomes retain the attempt in history. A matching predecessor advances FSRS once. An overlapping attempt keeps the account’s existing schedule. A review the server can never accept, such as an invalid event, an unknown card, or a changed payload for a previously accepted UUID, comes back as `rejected` with an `error`, and the rest of the batch still imports. The app keeps a rejected review on the phone, out of the upload queue. A review dated more than five minutes after the server's clock fails the whole batch with HTTP 409 and `retry: true`, because it succeeds once that time has passed.

A linked phone that studies the account on its own database takes the account's other changes from `POST /api/study/device/changes`. Send the profile UUID, `since` (the `cursor` of the last reply, 0 at first) and the phone's continent-game rounds as `games`. A phone round with the account's round ID adds its solved countries to the account's round. A phone round whose `previous` (the round the phone started over from) is the account's round replaces it, so a restart on the phone reaches the account. The reply lists every rating after `since` in commit order, up to 500 per page with `more: true` while more follow, each with the columns of a backup's `reviews` entry and `offline_conflict`. `cards` holds the current schedule (`memory`, `suspended`, `version`) of each card those ratings touched. `paused`, `settings` and `games` give the account's paused card IDs, settings and game rounds as they are now. The phone adds the ratings it lacks, takes the server's schedule for every card without a rating of its own still to upload, and follows the settings and paused cards unless it has changes of its own still to send. It takes each of the account's game rounds unless its own round for that region started over from the account's round and has not reached the account yet. The phone's own uploaded ratings come back in these pages; one the server recorded as a conflict brings the schedule the server kept.

Linked Android study uses `POST /api/study/offline/exchange`. Send an ordered `events` array (up to eight submissions with the same fields as offline review), `held` attempt tokens for questions already on the device, and a target buffer size `limit` from 0 to 8. The server commits the batch in one transaction, returns a receipt for each submitted token, and can refill the buffer in the same response. A submission the server can never accept comes back as `rejected` with an `error`, and the rest of the batch still commits. Each new question includes the scheduled card, its answer data and interval previews. `invalid` lists held tokens whose schedule, selection or study day changed. Discard these only if the question is still unstarted. With `limit: 0` only receipts, invalidations and statistics are returned. The client stores each completed review immediately and retires it only after checking the matching account and receipts.

For disconnected map study, `POST /api/study/offline/pack {"shuffle":"trip"}` issues up to four eligible identify/locate questions, each with a durable attempt token and an `offlinePlace` solution. `shuffle` is optional. The response includes `questions`, `studyDay` and an ISO `nextDayAt`. Starting fresh prompts stops at that boundary. An already started question can still be finished, and uploads can arrive on a later day. Downloading questions has no effect on FSRS or completed review counts.

Upload each completed question to `POST /api/study/offline/review` with its `token`, `answer`, integer `rating` (1–4), `elapsedMs` to first answer, and device `startedAt` and `reviewedAt` timestamps including their time zones. If `startedAt` is omitted it is inferred from the duration. Persist this exact payload until a 200 response acknowledges it. With `{"status":"applied"}`, the server scheduled the card from its actual rating time. With `{"status":"conflict"}`, the server saved the attempt in history and kept the existing schedule. This can happen when another device reviewed the same card, a place or setting changed, or another review used up a daily allowance. Both outcomes contribute to recall statistics on the original study day. A conflict does not spend the allowance again. The same payload can be retried after a lost response or restart. Reusing the token with a different submission returns 409. Unknown tokens, including those from another account, return 404. Hosted clients should send their expected `X-Bunny-Geo-Account` with uploads.

Web clients may request a read-only `prepared` prompt by sending `previewShuffle` on check. Its token becomes usable only if the rating commits and returns it as `next.token`. Keep the prior result until confirmation. Discard a preview if the confirmed question differs. A client holding the current outline from `card.geometry` or `offlinePlace.geometry` may supply `questionGeometryVersion` on check, or `preparedToken` on rate for the prepared geometry. Reattach the cached geometry when the response sets `reuseQuestionGeometry` or `next.reusePreparedGeometry`, respectively.

For a naming question, use `"answer":{"text":"France"}`. To reveal, use `"answer":{"reveal":true}`. For a missed map answer, the feedback message names the mapped country, territory or water containing the pin when available. Approximate map markers return `correct:null`. Duplicate rating requests using the same token return the original result without another review. A stale card version rejects the rating unless an offline upload advanced that exact card version while the online question was open. In that case the server keeps the online rating in history, preserves the phone's schedule and returns `offlineConflict:true`. Question tokens survive a server restart. An open study tab can continue checking or rating the same question.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/queue` | Current counts, next card ID, next learning time, `studyDay`, `nextDayAt`, the account's `timeZone`, and `reviewLimit` |
| GET | `/api/study/overview` | Study statistics, settings, available region names and collection storage (`local` or `cloud`) in one snapshot |
| GET | `/api/browse` | Lightweight place index and card status, mode and due date for the browser |
| GET | `/api/stats` | Counts, daily review history, recall ratings |
| GET | `/api/analytics` | First-try recall, actual interval buckets, daily activity, difficult cards, classifications, and wrong-answer patterns; optional `from`, `to` (inclusive YYYY-MM-DD study dates) and `cardId`. A `cardId` filter also returns chronological `history` with ratings, first answers, and actual/planned intervals, including legacy reviews with unknown first answers. |
| GET | `/api/reviews` | Review history, including undone records |
| POST | `/api/reviews/undo` | Undo the last active review; preserve an audit record |
| GET | `/api/study/log` | Persistent attempts and ordered answer checks; `cardId`, `limit` (1–500), `offset`, and `includePractice=true` filters |
| GET | `/api/backup` | Full versioned JSON export, including places, cards, settings, review history, and the study log |
| POST | `/api/restore` | Restore that export atomically; server first saves a SQLite snapshot of existing data |

## Scheduling

FSRS-6, through the pinned `ts-fsrs` dependency. Default target retention: 90%; learning: 1 minute / 10 minutes; relearning: 10 minutes. New limit: 15 cards per study day, from 04:00 to the following 04:00 in the account's time zone. `settings.timeZone` holds that zone as an IANA name such as `Europe/Berlin`; the website sends its browser's zone with `PATCH /api/settings` when it differs, so the day follows the device last used. While the setting is empty the server computer's own zone applies. A phone studying on its own database uses the phone's zone. Available new cards take priority until that daily allowance is used, including after a refresh or restart. Both new and due cards are shuffled independently of place names; the default API order is stable across queue reads and restarts. An optional `shuffle` string on `POST /api/study/next` reorders eligible due cards. The browser generates one on each page load. When both directions are available in the current group, the next card switches direction after two consecutive reviews in the same direction. This respects the enabled modes and sibling separation.

Both `/api/queue` and `/api/stats` return `studyPool.places`, `studyPool.cards`, and `studyPool.unseen` for the active deck and study filters. Unseen counts selected cards that have never been rated. Each enabled question direction counts separately. `studyPool.byKind` breaks those totals into mutually exclusive place types with `kind`, `cards`, and `unseen` per row. These totals exclude paused cards and include eligible cards regardless of due date, daily limits, or sibling burial.

After new cards, due learning and review cards are mixed in a shuffled queue. Review cards due before the next 04:00 boundary are eligible, excluding cards already reviewed in the current study day. When those queues are empty, learning and relearning cards due within the next 10 minutes can be studied immediately. These early repeats are shuffled after each rating and avoid repeating the same place back-to-back when another is available. `counts.learning` includes these available short-step cards. Queue reads do not change due dates; FSRS uses the actual rating time. Long-term reviews and learning cards scheduled more than 10 minutes ahead remain scheduled. The daily review limit is `settings.reviewsPerDay` (default 150 for fresh collections, integer 0–5000). It counts distinct cards rated from the long-term review state during the local study day, across all filters and both directions. New cards and short learning/relearning steps do not count. Undo restores the allowance. Deferred reviews keep their original due dates and become available after the 04:00 reset or an increase to the limit. Zero pauses long-term reviews while allowing new cards and short learning steps. Existing collections keep their saved limit. Older backups that predate the limit retain their historical allowance of 200. By default, the reverse of a place studied today waits until tomorrow. Both directions keep separate scheduling state. New-card allowances, sibling burial, shuffling, daily history, and analytics all roll over at 04:00 in the account's zone, including daylight-saving changes. A review at 01:00 belongs to the previous study date. New day-based schedules use the target study day's 04:00 start; existing due timestamps are preserved and interpreted within the same day window. Historical review dates are regrouped on migration and restore; exact timestamps, ratings, and scheduling memory are retained.

Browsing, checks, and answer reveals do not change the schedule. Only a rating on a scheduled question does. Ratings of long-term review cards also enforce the current daily limit, including questions opened before the limit was reached. Review dates and memory states persist across restarts. Suspended cards and archived places are excluded from scheduled study. Unscheduled practice is not exposed in the interface; explicit API practice requests remain available for testing and can intentionally include paused cards without changing progress.

`GET /api/queue`, `GET /api/stats`, and an empty `POST /api/study/next` response include `reviewLimit: {limit, reviewed, remaining, deferred}`. `deferred` counts otherwise eligible long-term reviews beyond today's remaining allowance; `counts.review` counts those available within it.

Interval previews return `days` as a whole number for day-based reviews and `null` for short learning steps. `seconds` is the actual time until the returned `due` timestamp, which can be less than 24 hours for a one-day interval. Use `days` for the rating-button label. Long intervals remain whole days rather than approximate months or years.

## Direct data access

Analytics include active scheduled ratings only. They exclude undone reviews, unscheduled practice, and unrated attempts. `summary.firstAccuracy` uses the first recorded check; reveals count as unsuccessful, while self-graded results and missing legacy first checks are excluded. `ratedRecall` is the separate percentage of self-ratings above Again. Every group includes sample counts and unknown coverage. An interval measures actual elapsed time from the previous rating to the first check, or to the rating for legacy reviews; it is not the planned delay. New introductions are reported separately from return attempts. Classification uses the original snapshot where available and current place metadata for older reviews. Raw answers and uncompleted attempts remain accessible through `/api/study/log`.

Each question and valid answer check is logged even if it is never rated. The log preserves raw typed answers or map coordinates, reveals, correctness, time since the question was shown (including pauses), the original place classification, card memory, and study settings. The first check remains identifiable after subsequent checks. Ratings link atomically to reviews; undo retains the log with `undone:true`. Re-rating the same token is idempotent, and checks after rating are rejected. Explicit API practice is logged separately and excluded by default. Older reviews have no invented first-answer records.

Runtime data: `data/local/geography.sqlite` (override with `GEO_DATA_DIR`). Tables: `places`, `cards`, `reviews`, `study_attempts`, `study_checks`, `settings`, and `meta`. Foreign keys, WAL, and transactions protect saves. Scheduling memory is versioned JSON inside SQLite. The public `data/places.json` is an initial seed, loaded once, not the live database. Exported backups use `format:"bunny-geo", version:2` and include a `studyLog` object with raw `attempts` and `checks` rows. Restore also accepts backups with the original `migs-geo` format identifier. Restoring v1 backups remains supported; their first-answer history is unknown.

Prefer the API while the server is running. For direct SQLite edits, stop the server first, keep a backup, preserve `memory`, `due`, `state`, `reps`, and `version` consistency, then restart. Place data is cached in memory for fast reads. Never commit `data/local`, user exports, or review history. The server is intended for a trusted local machine, not exposure to a LAN or the public internet.

Optional question directions are `capital` (type the capital), `fromCapital` (name the place), `flag` (choose a flag), and `fromFlag` (name the place). Enable directions through settings.modes. Select their separate queues with `settings.activeDeck` set to `capitals` or `flags`. The default `geography` queue uses `locate` and `identify`. Map place-type selections apply to Geography. The region filter also applies to flags and capitals. Disabling the last direction of an active optional deck returns study to Geography. Each deck has its own daily allowance at the configured limits. Enabling directions creates separate cards only for applicable places. Disabling a direction retains its memory. Flag choices return {id,flag}; submit the chosen id in answer.text. Other text prompts accept answer.text.

Optional Geography place types `river` and `range` add Natural Earth paths and areas on first enable. River locate questions set `card.trace` and accept `answer.path`, an ordered list of at least two longitude/latitude pairs. The checked path is logged and compared visually with the atlas course; the user grades recall. Range questions use polygon checks.

The independent subdivision packs are `usState` (50 US states), `canadaProvince` (10 Canadian provinces and 3 territories), and `australiaState` (6 Australian states plus the Northern Territory and Australian Capital Territory). Add their keys to `settings.kinds` to enable them in Geography. All are off by default. Removing a pack preserves its schedules. Alaska and Hawaii reuse their original territory cards. The atlas shows internal boundaries one zoom-button step in from the fitted world view, regardless of study settings.

Both question directions return the subdivision’s `card.kind` and a question viewport in `card.mapBounds` as `[west, south, east, north]` in degrees. The viewport covers the country, with regional views for Alaska and Hawaii. Locate questions return the name and withhold the target geometry until the answer check.

Set `settings.cityCountries` to an array of supported ISO two-letter country codes, for example `["NZ","DE"]`, to study up to ten cities per country in Geography. An empty array switches city study off. Removing and re-adding countries preserves their card schedules. The legacy `cityCountry` field reads the first selected code or an empty string. Patching that field alone replaces the selection with one country or clears it. When both fields are supplied, `cityCountries` takes precedence. City locate answers accept pins within 25 km of the reference point.

The opt-in physical atlas offers 45 named river courses, 36 mountain ranges and 24 desert areas. Choose `river`, `range`, or `desert` in settings.kinds. The bundled geometry comes from Natural Earth; deserts and ranges accept pins inside their mapped area.

The optional `lake` kind installs 511 named inland-water places (1,022 independent locate and identify cards) from the atlas lake layer. Select **Inland lakes** under Settings → Place types, or include `lake` in `settings.kinds`. Turning the type off pauses its questions and preserves its cards. Existing water cards such as the Dead Sea and Aral Sea keep their original IDs and schedules.

The marine filter (`water`) includes oceans, seas, gulfs, bays, and straits. The Aral Sea, Caspian Sea, Dead Sea, and Sea of Galilee are classified as `lake`. Together with the optional pack this gives 515 lake places.

For places with an entry in `data/approved-facts.json`, a correct study check on the website includes `placeFact: {text, source}`. Wrong answers, reveals and self-graded checks omit this field. Place facts stay on the website: questions downloaded to a phone and the phone's own study engine carry none.

## Fact review

Use the local CLI with `GET /api/fact-review` for every unarchived collection place and every researched shortlist, including optional places with candidates. Entries awaiting research have an empty `options` array and accept comments. The `studying` field follows enabled place types, lake thresholds, regions, modes, deck and card suspension. Update one place with `PUT /api/fact-review/:id` and its current `revision`, candidate `choice` ID (or null), `comment` and boolean `hold`. A request for replacement facts hides the place from the review list. Holding an unselected place, writing “please try again”, or sending `requestNewOptions: true` records the candidate IDs the reviewer saw (optional `seenOptions`). The API keeps the comments and options available for research. It returns `awaitingSuggestions: true` until three fresh options replace the old set, then returns `newSuggestions: true` and releases the hold. Conflicting draft revisions return 409. An edit can still save if only publication occurred since the editor read its draft. `POST /api/fact-review/publish {}` atomically publishes selected, unheld changes to SQLite. Repeating publication is safe. Comments stay in the review record. Full collection backups include the private decisions. Add researched candidates to `server/fact-candidates.json`; changed wording receives a new choice ID and requires reselection before publication.

For state and province candidates, run `node scripts/subdivision-fact-review.mjs` with the local server running. Open `data/local/editorial/subdivision-facts.html` in your browser and choose facts or request replacements. Choices and comments persist in that browser. **Export decisions** downloads a JSON file that `node scripts/subdivision-fact-review.mjs import <file>` saves as local editorial drafts. Publication is a separate step.

A saved A, B or C choice can be compared with a new fourth candidate. To acknowledge the offer, include the fourth candidate's ID as `reviewedAlternative` in the usual PUT. Keep the same `choice` to dismiss it, or set `choice` to D to switch drafts. Omitting `reviewedAlternative` preserves any previous acknowledgement. A replacement D has a new ID and can be offered again. Publication remains explicit.

## Lake review

Open `/lake-review.html` or query `GET /api/lake-review` to review the bundled lakes, estimated areas in square kilometres, and approximate country hints. Previewing a cutoff is read-only. Apply it with `PATCH /api/settings {"lakeCutoffKm2":5000,"lakeMinimumKm2":200}`. A lake with area equal to or above the cutoff uses `lake`; one below uses `smallLake` down to and including `lakeMinimumKm2`. Lakes below that second threshold stay in Browse and are excluded from scheduled study. Both settings default to zero. These are independent queue filters. Lake places retain their original kind, IDs and scheduling. A zero cutoff includes all sizes under Inland lakes.

Run `node scripts/collect-fact-review.mjs` for a single editorial collection pass. It publishes eligible selections through the local API and saves held places, retry requests and comments in `data/local/fact-review-inbox.json`. Each entry includes the selected text and whether replacement suggestions are pending or already available. Comments remain available after a request is fulfilled. The command can run on a timer while the server is running. Set `GEO_URL` and `GEO_DATA_DIR` when using a different local instance.

## Geography vocabulary

`GET /api/vocabulary` lists the words, definitions, groups and accepted aliases before the pack is installed. The searchable list is at `/vocabulary.html`. Add `term` (type the word for a definition) and/or `define` (select a definition for a word) to the existing settings modes to enable the optional pack. Then set `activeDeck` to `vocabulary` to study it. Disabling both directions returns the active deck to geography. The daily limits are counted per deck. Word cards use the same check, rate, logging, backup and restore endpoints as geography cards.

Built-in words include an `example` sentence in the glossary, question card and answer feedback. In a `term` question, the sentence uses `____` for the missing word. Choosing a definition, checking an answer or revealing it shows the complete sentence. Downloaded study packs include the same prompt and feedback for offline use.

Vocabulary entries use `kind: "vocabulary"`, a word in `name`, its definition in `info`, a topic group in `region`, and null geometry and center. Installed entries and custom words can be managed through the places and cards API.

## City populations

`GET /api/populations` lists the city, country, number of people, reference year, boundary, and source without installing any cards. The deck starts disabled. Add `population` to `settings.modes` and select `settings.activeDeck = "populations"` to study it separately. Removing the mode retains all schedules. A population question gives the city, country, year and boundary. Submit `answer.text` in people (e.g. `420,000`, `420k` or `0.42 million`). The inclusive tolerance is ±25% of the reference. Checks and reveals return `population` with the rounded label, source and memory cue. The study log keeps the original answer and the reference used to assess it.

Installed records use `kind: "population"`, country in `region`, an HTTPS `source`, null geometry and center, and `population: {people, year, area}`. Use the regular places API to add a city or revise a reference.

## Country outlines

Add `outline` to `settings.modes` to install one outline card for each country with Polygon or MultiPolygon geometry. Select `settings.activeDeck = "outlines"` to study them. The question provides the country's geometry. Submit its name or an accepted alias in `answer.text`. The region filter applies. Disabling the deck keeps its review history and schedule.

## Countries by continent

`GET /api/continent-game` lists the five regions with their current country counts and `bounds`, the map frame the apps fit on opening a region (west, south, east and north in degrees; the Pacific's east edge is past 180). Supply `?region=pacific` to get the region list, selected region and its full game in one response. An unknown region opens the Americas. `GET /api/continent-game/{region}` returns selectable country IDs, geometries and centers, the current round token, total, completion flag and alphabetized solved names. Eligible entries are non-archived polygon countries and territories/islands in the collection. Europe uses England, Scotland, Wales and Northern Ireland as four separate targets in place of the UK. Each needs its own correct answer, including in previously saved rounds. On Hispaniola, Haiti and the Dominican Republic are the two game targets. The Americas combine North and South America and the Pacific uses Oceania.

Post `{round, countryId, text}` to `/api/continent-game/{region}/answer` to name a selected country. The response includes `correct`, `spellingHint`, and updated progress. A near miss can trigger a spelling hint while the country remains open for another guess. Matching uses the country's study aliases. Post `{round}` to `/api/continent-game/{region}/restart` to clear that region at any point and start a fresh round. The new round token prevents older tabs from submitting answers from the previous round. Progress persists independently for each region in SQLite and travels with JSON backups. Playing has no effect on card schedules or daily limits.

`GET /api/continent-game/{region}/remaining` returns saved round progress and an alphabetical `remaining` list of country IDs and names. It is read-only.
