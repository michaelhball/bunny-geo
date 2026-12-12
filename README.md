# <img src="public/bunny-geo-icon.svg" alt="New Zealand drawn as a bunny" width="96" height="96" align="middle"> bunnygeo

Learn geography on an interactive map. The native Android app opens straight to **study**, even on a fresh install in airplane mode. The atlas and spaced-repetition scheduler come with the app. Your phone saves your answers, schedules, statistics and settings in a private SQLite database. You can use it without an account.

## Study on Android

A fresh installation starts with **countries worldwide**. One card asks you to name a highlighted place. The other asks you to find that place on the map. Each direction has its own schedule. After checking an answer, rate how well you remembered it so the FSRS scheduler can choose when to ask again.

| Starting setting | Default |
| --- | --- |
| New cards per study day | 15 |
| Scheduled review cards per study day | 150 |
| Short learning and relearning repeats | Outside the review limit |
| Other cards for the same place | Postponed until the next study day |

- **study** shows the cards due in your current selection. On iPad in portrait, read the question on the left below the map and answer on the right. After checking, four ratings replace the answer controls in the same space. In landscape, tap **Move controls below map** or **Move controls to the side** to switch while studying. With the sidebar open, **Hide sidebar** expands the map.
- **browse** lets you search the atlas and inspect a place on the map. Point at a country, or tap it on a phone or tablet, to see its name.
- **games** includes *Countries by continent*. Pick a region, tap an unlabeled place and name it. On iPad, the answer field sits below the map in portrait and landscape. **Find a gap** gives a map hint and **Reveal remaining** shows what you missed. Once the remaining places are shown or the region is complete, point at a country to see its name, or select it on the map or in the list to highlight it in both.
- **stats** shows recall, daily reviews and how much of your current selection you have covered. Expand **By place type** to see how many cards you have yet to study in each category.
- **settings** lets you change the daily limits, regions, place types and question directions. You can add lakes, rivers, cities or subdivisions, or enable other decks such as flags and capitals.

### Install the Android preview from source

From the repository root, with Node.js 24+, JDK 17 and Android SDK 36 installed, build the preview and install it on a connected Android 7.0+ device or emulator.

```sh
npm ci
mobile/android/gradlew -p mobile/android :app:assembleHosted
adb install -r mobile/android/app/build/outputs/apk/hosted/app-hosted.apk
```

Open **bunnygeo** on the device. You can disconnect USB immediately. For an update, install over the existing app using the same package and signing key to keep your progress. Uninstalling or clearing app storage erases the local database. [Android builds and signing](mobile/README.md)

## Run the iOS app in Xcode

The iPhone and iPad preview bundles the atlas and saves scheduled reviews, settings, statistics and continent games on the device. It uses the same catalogue and FSRS scheduler as Android. This preview supports local study. Account linking and cross-device sync are currently available on Android and the website.

On a Mac with Xcode, an iOS Simulator runtime and Node.js 24 or later, run `npm ci` at the repository root. Open [BunnyGeo.xcodeproj](mobile/ios/BunnyGeo.xcodeproj), choose the **BunnyGeo** scheme and an iPhone or iPad simulator, then press **⌘R**. Press **⌘U** to run the SQLite, scheduling and interface tests. Xcode builds the bundled assets directly from the repository. The simulator build requires no Apple developer account.

Every place the app knows, from the default places and every optional pack, sits in one read-only SQLite file, the place catalogue. `server/catalog-file.mjs` builds it from the public place data, and the server image, the Android app and the iOS app each ship their own copy. Each collection keeps only its progress, the places it studies, and its own copy of any place that differs from the catalogue, such as a place edited in the local app. A change to the place data reaches every collection with the next server version or app build, without a migration. When a catalogue change moves a place's outline, that place's cards get a new version, so clients fetch the new outline. When changing the schema, test both a fresh install and an upgrade with existing reviews on each platform. The iOS app copies a new collection on first launch and backs up the saved database before applying migrations.

`npm test` checks that the phone catalogue matches a new website collection, and that collections created by 0.0.21 and 0.0.23 upgrade to exactly that catalogue with their progress intact. To compare the live website's collection with the phone catalogue, run `node scripts/compare-catalogs.mjs --account <your gcloud account>`. It reads the website's collection from Firestore without changing it, lists the places, cards and fields that differ, and counts the places the website keeps its own copy of.

The website keeps snapshots of each account's collection for 14 days: the collection as each day's first save found it, and as it was before each schema upgrade. `node scripts/cloud-snapshots.mjs --account <your gcloud account>` lists the owner's snapshots, and `--restore <name>` makes one of them the collection's saved state again. A restore keeps the state it replaces as another snapshot.

## Optional sync and the website

If you have an invitation, open **settings → Cloud → Link an invited account** on Android. Use Google or your invited email and password. Sign in with the same account on the website to study across devices. The catalog is shared, and each account has its own progress, stats, settings and games. [Open bunnygeo on the web](https://geo.agiantbunny.com)

Linking imports the reviews you already completed on the phone. Retrying an interrupted upload counts each review once. If both devices reviewed the same card before syncing, both attempts appear in history and the existing cloud schedule takes precedence. An established account keeps its study preferences. Once linked, **study** automatically downloads upcoming cards. The phone checks answers locally and saves each rating immediately. Reviews upload in batches while you continue, and resume after an interruption. [Offline packs and account switching](mobile/README.md#offline-packs-for-linked-accounts)

## Run the web app locally

A local web server keeps its own SQLite collection, separate from a linked cloud account. With Node.js 24+ installed, run the following from the repository root.

```sh
npm ci
npm run build
npm start
```

Open [the local app](http://127.0.0.1:4387). Use `npm run dev` for frontend development, or `docker compose up --build -d --wait` to run with a persistent Docker volume. The hosted web app runs on Cloud Run and uses Firestore for durable account storage.

The local server stores progress in `data/local/geography.sqlite` and takes a startup snapshot once per study day in `data/local/backups/`. Keep both private. To inspect stats, run `node scripts/geo.mjs GET /api/stats`. Collection edits and full backups go through the local owner CLI. [API and backup commands](API.md)

## Development

```sh
npm test
npx tsc --noEmit
npm run build
npm run test:browser
```

`npm run test:browser` opens the built website in the installed Google Chrome at desktop, phone and tablet sizes, studies a card at each, and fails on any browser error.

Tests use temporary databases. To try switching accounts locally, run `node scripts/account-preview.mjs` after building the frontend and open the [local account chooser](http://127.0.0.1:4392/preview/accounts). It uses eight sample countries and discards the test progress when stopped.

GitHub Actions checks every push to `main`. Changes to the hosted app, API, bundled data, container build or rollout workflow automatically deploy to the production Cloud Run service once the web tests and container checks pass. Mobile-only and documentation-only pushes skip that deployment. Each new server version first checks the owner's collection: it downloads the collection without changing it, upgrades a copy with its own migrations, and reads the copy through the study, browse and stats routes. The version listens for requests only once that passes, and the deploy moves traffic only to a version that listens. A push to `main` builds and checks the Android app only when a file the Android build reads changes, such as the Android sources, the shared scheduler and server code, place data or map assets. [CI and deployment workflow](.github/workflows/ci.yml)

To publish to Google Play internal testing, push a new version tag on a commit from `main`. The tag sets the Android version. Once the emulator has installed the app, upgraded it over earlier releases, and restored a backup, the workflow publishes the bundle with English (UK) release notes from the Android changes since internal testing's last version, or the tag's message when it has one. Closed testers get a version only when someone asks for it: run the workflow by hand on the version's tag with "closed_testing" ticked (`gh workflow run ci.yml --ref v0.0.24 -f closed_testing=true`). That run publishes the bundle already on internal testing to closed testing, with the notes since closed testing's last version, and Google reviews the release before closed testers receive it. The closed track is `alpha` unless the repository variable `BUNNY_GEO_PLAY_CLOSED_TRACK` names another, and each track needs a first release made in Play Console.

For example, to release version 0.0.22 from the current commit on `main`:

```sh
git tag v0.0.22
git push origin v0.0.22
```

For hand-written Play notes, use an annotated tag with the release text as its message (up to 500 characters). Public Play releases are promoted separately.

Signed-out visitors and link previews see the Firebase-hosted sign-in page. The same workflow builds that page with `npm run build:signin-test`. When its source, dependencies or shared icons change on `main`, CI publishes changed assets to the test sign-in site first and then to the live site. Each keeps its own `config.json` and Hosting rules. Edits to the deployment workflow alone verify both sign-in pages without publishing them. [Sign-in page](deploy/signin/index.html)

## Atlas and licenses

The prepared map ships with the app. Natural Earth coastlines and borders are generalized for this scale. The project includes public-domain material from Ultimate Geography and attribution for individual flags. The application code is MIT-licensed. [Map sources and preparation](data/sources/README.md) · [Ultimate Geography license](data/sources/ULTIMATE-GEOGRAPHY-LICENSE.md) · [Flag credits](public/flags/LICENSE.md) · [Code license](LICENSE)
