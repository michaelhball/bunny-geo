# Bunny Geo

[![Checks](https://github.com/michaelhball/bunny-geo/actions/workflows/ci.yml/badge.svg)](https://github.com/michaelhball/bunny-geo/actions/workflows/ci.yml)

A local geography study app with an interactive, offline world map and spaced repetition. Pan, zoom, and click to answer. No account, cloud service, or Anki installation is needed.

## Run

With Git and Node.js 24 or newer installed, run these commands in a terminal.

```sh
git clone https://github.com/michaelhball/bunny-geo.git
cd bunny-geo
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:4387**. For development, use `npm run dev`. All map assets and dependencies are local after installation. There are no remote map tiles, fonts, tracking scripts, or runtime API calls to external services.

On macOS, double-click **Start Bunny Geo.command** after installing dependencies. Keep that terminal window open while studying. `Ctrl+C` stops the server. `PORT` changes the local port; `GEO_DATA_DIR` changes the database location.

Docker is also supported: `docker compose up --build -d --wait`. The Compose volume persists the local SQLite database across container restarts.

The Android client can connect to this server over USB. [Android setup](mobile/README.md)

## Features

- 321 places in the starting atlas, with independent place → map and map → place cards.
- Study countries, territories, water and regions. Optional packs and question directions are available in Settings.
- FSRS-6 scheduling: up to 15 new cards first each day, then due learning and reviews. Both groups are shuffled with a mix of question directions. Each direction has its own schedule, with recall ratings and undo.
- Up to 200 old cards reviewed per day by default, adjustable in Settings. Short learning and relearning repeats do not count toward this limit; deferred reviews keep their due dates.
- Study days run from 4am to 4am in the computer's local timezone. Late-night sessions count toward the previous day; day-based rating intervals are shown as whole days.
- When the regular queue is empty, short learning steps return immediately so you can finish the session without waiting for a timer.
- Checked answers are green when correct, red when incorrect or revealed, and neutral for self-graded locations. Checking an answer leaves the map and your selection in place.
- Map → place questions start with surrounding countries and water in view. Use “Show highlighted place” for a closer look.
- Trackpad scrolling and pinch gestures zoom continuously around the pointer.
- The background map uses cached levels of detail for faster rendering; question outlines and answer checking retain their original geometry.
- All study sessions in the interface save progress. Unscheduled practice controls are hidden.
- Browse places and pause or resume their study cards. Edit names, facts and map geometry through the local owner CLI.
- SQLite persistence, automatic daily startup snapshots, JSON export, and atomic restore.
- Persistent study logs preserve first answers, later checks, reveals, timings, ratings, and the context of each attempt. Logs stay in the private local database and are included in backups.
- Statistics show first-try recall by actual elapsed interval, daily activity, patterns by direction and geography, difficult cards, and individual review history. Earlier reviews retain their ratings without guessing missing first answers.
- A complete local JSON API, OpenAPI discovery, and CLI. See [API.md](API.md).

This is a separate app, not an Anki client. It imports public place names and notes into its own data model and starts a fresh schedule. Anki review history and scheduling formats are not used, and the original Anki collection is never modified.

## Programmatic use

```sh
node scripts/geo.mjs GET /api/stats
node scripts/geo.mjs GET /api/places/france
node scripts/geo.mjs PATCH /api/settings '{"newPerDay":20}'
node scripts/geo.mjs POST /api/places @new-place.json
```

The browser uses the study API. Collection management and full backups use a private local socket. An agent can manage the full collection, settings, cards, reviews, and backups without browser automation. The machine-readable reference is `GET /api/docs`.

## Data and backups

Personal data is in `data/local/geography.sqlite`, ignored by Git. Backups are under `data/local/backups/`; one SQLite snapshot is created at the first launch each day and before restoring a JSON export. Export a portable backup with `node scripts/geo.mjs GET /api/backup`. Keep exports outside the repository or in an ignored `backups/` directory.

A new installation starts with its own study history and settings. The public repository contains the prepared data for the starting atlas and the optional packs. Only rebuilding the underlying maps requires separate source downloads.

Bundled public data:

- `data/notes.json`: public place names, notes, and tags from Ultimate Geography, with independent IDs.
- `data/places.json`: place metadata and prepared map geometry; used only to initialize a new database.
- `public/data/` contains the offline world map, inland waters, boundaries and terrain.
- `server/` includes the city, river, mountain, desert and lake packs, capital data, and researched fact candidates.
- `public/flags/` contains the flag images and their credits.
- `data/approved-facts.json` supplies the starting card facts. Further selections and comments save in the local database.

The application uses a canvas map renderer and caches place data in memory. SQLite indexes and transactions handle review state. The checked-in data fits regular Git; Git LFS is unnecessary.

## Map limitations

Natural Earth is a generalized 1:10m atlas. Coastlines and borders are not survey-level data. Its disputed-boundary conventions may differ from other atlases. The Celtic Sea uses its published sea limits and coastal outline. The Bering Strait uses an approximate, self-graded marker. Oceania uses a generalized study extent covering Australia, New Zealand, Melanesia, Micronesia, Polynesia, and the water between them. This is a study boundary, not an official border. The Balkan Peninsula uses Natural Earth's regional outline, covering the peninsula across country borders; both “Balkan Peninsula” and “Balkans” are accepted names. Small places allow a 3 km near-boundary tolerance. Larger regions and oceans may overlap smaller features by design. Correctness feedback is a study aid; your recall rating controls the schedule.

Regenerating map assets requires Python with Shapely installed. Download the source geometry and build the atlas with the following commands.

```sh
python3 scripts/download-geography.py
python3 scripts/prepare-geography.py
```

Raw source downloads are ignored by Git. The generated atlas is included so a clone can run without downloading map sources.

## Checks

```sh
npm test
npx tsc --noEmit
npm run build
```

Tests cover scheduling, daily limits, practice isolation, stale/duplicate submissions, undo, import rollback, persistence, map matching, collection editing, and SQLite migrations. Tests use temporary databases, never personal study data. GitHub Actions also builds and starts the production Docker image and verifies database persistence across a restart.

After building the frontend, run `node scripts/account-preview.mjs` to try two accounts at [the local account chooser](http://127.0.0.1:4392/preview/accounts). Each sees the same eight sample countries and starts with fresh progress. Open Settings to switch accounts or sign out. The preview simulates Google identities locally and discards its temporary data when stopped. An optional email argument changes the guest's display label.

## Sources and licenses

Code: MIT. Ultimate Geography's non-image content is public domain ([license](data/sources/ULTIMATE-GEOGRAPHY-LICENSE.md)); no original deck images are used. Natural Earth map data is [public domain](https://www.naturalearthdata.com/about/terms-of-use/). [Leaflet](https://leafletjs.com/) is BSD-2-Clause; [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) is MIT.

Zoom in one step from the world view to see internal borders in the US, Canada, and Australia. In **Settings → Place types**, independently enable US states (50), Canadian provinces and territories (13), or Australian states and territories (8). All three start unchecked. Each pack offers both map directions in a country-wide view, with regional views for Alaska and Hawaii. Those two states reuse their existing territory cards.

Browse → Terrain shows offline hillshade on the atlas as you pan and zoom. New Zealand’s main islands include an additional regional detail level. In Settings → Place types, “Cities by country” adds up to ten city locations per selected country to Geography. Add countries individually or uncheck a country to pause its cities. Question directions shows the two map prompts and the directions for each enabled study deck. Enable Flags, Capitals, or Geography vocabulary under Other study decks, choose one or both directions, then select the deck on Study.

For local development, use the LTS release in `.nvmrc`. On macOS and Linux, `npm start` and `npm run dev` also recognize a Node distribution installed in `.runtime/` at the project root.

**City populations** is an optional deck under Settings → Other study decks. Estimate how many people live in a city using the year and boundary on the card. Answers within 25% count. After answering, you see a rounded population, a comparison to help remember it, and the source.

**Country outlines** is an optional deck under Settings → Other study decks. Select it on the Study page to name a country from its silhouette. Each shape is shown north-up and fitted to the available space, with a **Show full extent** control when small, remote islands fall outside the initial view.

**Countries by continent** opens from Games in the top navigation. Pick the Americas, Europe, Africa, Asia or the Pacific, select a country, territory or island on the unlabeled map, then type its name. Click again where shapes overlap to cycle through the unanswered places. Correct countries turn green and join the alphabetical list. In the Americas, Haiti and the Dominican Republic cover Hispaniola. Europe counts England, Scotland, Wales and Northern Ireland separately. Choose **Find a gap** for an unnamed map hint, or **Reveal remaining** for the missing names. Select a revealed name to see its location. Revealing keeps your score. Each region resumes where you left off. A completed region can be played again.
