# Running and deploying Bunny Geo

The infrastructure is one Node.js process and one SQLite database. There is no separate database server, Redis, background worker, or cloud account to configure.

## Run with Docker Compose

If you already ran Compose from the old `migs-geo` directory, set `COMPOSE_PROJECT_NAME=migs-geo` in the new checkout’s local `.env` before starting Compose. This reuses the existing project and its SQLite volume. If you used a custom Compose project name, keep that value.

```sh
docker compose up --build -d --wait
```

Open `http://127.0.0.1:4387`. If the Node version of the app is running already, stop it first so the port is available. Set `TZ=Europe/Berlin` (or your preferred timezone) when starting Compose to make daily limits reset at local 4am:

```sh
TZ=Europe/Berlin docker compose up --build -d --wait
docker compose logs -f geo
docker compose down
```

`docker compose down` leaves the named `geography` volume intact. It contains `/data/geography.sqlite`, SQLite's WAL files, and `/data/backups/`. Avoid `docker compose down --volumes` unless you intentionally want to erase that collection.

Compose runs with a read-only root filesystem, drops Linux capabilities and blocks privilege escalation. SQLite uses a size-limited temporary memory filesystem during restores. The data volume stays writable. Dependabot checks npm, the Docker base image and GitHub Actions weekly. CI checks npm advisories and scans the final image for fixable high or critical OS vulnerabilities on each build and weekly.

The image builds the frontend in a separate stage, installs production dependencies, runs as the unprivileged `node` user, and checks the API and SQLite every ten seconds. Compose publishes the app on this computer's loopback interface. No secrets or personal data enter the image; `.dockerignore` permits only the necessary source and public seed data.

## SQLite startup and upgrades

On first startup the app creates its writable directory, applies numbered SQL migrations in a transaction, initializes settings, and seeds the public collection once. Startup completes before the health endpoint is available. On later launches, it preserves all cards and review history. A `meta` record prevents deleted/imported collections from being silently seeded again.

Schema versions are recorded in SQLite's `PRAGMA user_version`. Add a numbered file under `server/migrations/` and register it in `server/migrations.mjs` for a future change. Migrations roll back on failure. Opening a database newer than the running app fails explicitly. An existing database is snapshotted before schema changes, at the first launch each day, and before JSON restore.

The initial migration also adopts databases created by the first unversioned release without dropping tables. Use one application instance per SQLite volume. Keep the volume on persistent local block storage; SQLite WAL is not intended for a shared network filesystem or replicas writing independently.

## Back up or move the collection

Use the owner CLI on the computer running the server. Keep exported files private.

```sh
(umask 077 && node scripts/geo.mjs GET /api/backup > backup.json)
node scripts/geo.mjs POST /api/restore @backup.json
```

With Compose, use `docker compose exec -T geo node scripts/geo.mjs GET /api/backup` for export and `docker compose exec -T geo node scripts/geo.mjs POST /api/restore @- < backup.json` for restore. Restoring replaces the collection atomically and first preserves a snapshot of the existing database.

To move from the local Node app to a container, export the current collection, start Compose, and restore the export. Do not copy only a live `.sqlite` file while ignoring its WAL; use the built-in export/snapshot or stop the app before copying the entire data directory. Keep an additional backup outside the container host.

## Runtime settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4387` | HTTP listen port |
| `GEO_HOST` | `127.0.0.1` | Bind address; image sets `0.0.0.0` inside the container |
| `GEO_DATA_DIR` | `data/local` | Writable SQLite and backup directory; image sets `/data` |
| `TZ` | Host timezone; image uses `UTC` | Local timezone for the 04:00 study-day boundary |
| `GEO_ORIGIN` | Unset | One exact additional HTTP(S) origin accepted behind a reverse proxy |

For a private site with Google login and a persistent disk, follow the [single-user GCE walkthrough](deploy/gce/README.md).

## Path to hosted study, Android and iOS

**Today.** One server owns one collection, with one set of settings and review history. Anyone who can reach the study service can act as that learner. The production server binds to loopback by default. Collection editing and full backups require filesystem access to the local owner socket. Keep that socket private in every deployment.

1. **Personal HTTPS access.** Run the existing Compose service on one small Linux VM with a persistent disk. Put a maintained identity-aware HTTPS proxy in front of the production server. Require your single allowlisted identity on the entire site, including every API path. Keep the backend on a private interface, preserve the incoming Host, and set `GEO_ORIGIN` to the exact HTTPS origin. Set the study timezone explicitly. One server with SQLite on an encrypted persistent disk is sufficient. Keep encrypted off-host backups and rehearse restoring them into an isolated instance.
2. **Distinct learners.** Give the catalog and the learner different lifecycles. Publish versioned catalog updates from the owner's machine using stable place and card IDs. Apply additions, corrections and retirements without replacing learner schedules. Put an account ID on settings, schedules, reviews, attempts and game rounds, deriving it from the verified session on every request. Store the learner's timezone so 04:00 continues to mean their local time. Test two users with the same card IDs, including reads, writes and exports. A single persistent SQLite instance can support an initial release. Revisit PostgreSQL if concurrent writes or multiple server instances justify it.
3. **Online study on phones.** Try the hosted website on a real phone first. Test pinch zoom, tiny island selection and how much map stays visible with the keyboard open. The first [Android client](mobile/README.md) uses a Trusted Web Activity to share Google sign-in and the live React map. Keep future iOS work in the same `mobile/` directory. Share card rendering and API contracts. Give the native projects their own build jobs. Both clients call the same authenticated API and the server schedules reviews. Use system-browser sign-in with PKCE and keep older released clients compatible as the server changes. [Capacitor](https://capacitorjs.com/docs) · [OAuth for native apps](https://datatracker.ietf.org/doc/html/rfc8252)
4. **Offline mobile study.** Cache the published catalog and due cards in local device storage. Queue review events with a device-generated unique ID, card revision and answer time. Use WorkManager to retry uploads, and fetch changes with a per-user cursor, including retirements. Deduplicate retries on the server and explicitly reconcile competing reviews of one card before updating its FSRS state. Test airplane mode, process death, retry after a lost response and reviews from two devices. [Android offline-first guidance](https://developer.android.com/topic/architecture/data-layer/offline-first)

Full JSON restores replace a collection. Sync individual changes through the API and keep the live SQLite database and its WAL together on the server. [SQLite WAL](https://sqlite.org/wal.html)

## Continuous integration

[GitHub Actions](https://github.com/michaelhball/bunny-geo/actions) runs for every push to `main`, every pull request, and manual dispatch:

1. On Node.js 24 and 26: clean install, scheduler/collection/HTTP API/migration tests, TypeScript checking, and production build.
2. Build the actual production Docker image and validate Compose.
3. Start the image with a new disposable SQLite volume and wait for its health check.
4. Verify the served frontend, map data, database schema, seed collection, and non-root user.
5. Change settings and record a review through HTTP. The owner CLI creates the test place.
6. Restart the container and verify those values and FSRS memory persisted.
7. Exercise backup/restore and check SQLite integrity and foreign keys.

The container test never mounts real user data or binds a host port. It removes only its own uniquely named container and test volume. The frontend build is kept as a short-lived workflow artifact. Run the same smoke check locally, with Docker running:

```sh
docker build -t bunny-geo:ci .
node scripts/container-smoke.mjs bunny-geo:ci
```
