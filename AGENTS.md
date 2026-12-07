# Bunny Geo development

This is a local-only app. Use the JSON API or CLI for collection management and testing; browser control is only needed for visual/interaction checks. See `API.md` and `GET /api/docs`. Do not read or modify the user's Anki installation; the app is independent.

The user prefers a simple functional interface with plain labels. Keep the primary navigation to study, browse, games, stats, and settings. Avoid marketing copy, unnecessary dashboards, and external services.

The interface should offer only scheduled study that saves progress. Keep unscheduled practice controls hidden unless the user asks to restore them.

Keep personal progress and backups out of Git. `data/local/` is private runtime state. `data/places.json` is a public seed, not the live database. Do not overwrite a user's place edits or reset their schedule while changing the app. Tests must use temporary databases. Changes to seed data do not automatically migrate existing collections; apply narrowly scoped API updates where needed.

When changing the database schema or shared catalog (including categories, places and card templates), update both the production web database and the Android app’s bundled catalog and on-device migration. Verify the same change on a fresh install and an in-place upgrade with existing reviews. Preserve stable card IDs, settings, review history, schedules and pending sync events on both platforms.

Node.js 24+, React, Vite, Leaflet canvas rendering, SQLite, and FSRS-6. `npm test`, `npx tsc --noEmit`, `npm run build`, and then `npm run test:browser` (Google Chrome) are the checks. Integration tests start an isolated loopback server and may require sandbox network approval. `npm start` serves the production build at `127.0.0.1:4387`; `npm run dev` enables development mode.

Run routine development and testing locally. Use the deployed service only for checks that require its infrastructure, such as real network latency, Cloud Run, DNS or Google sign-in.

The user explicitly wants lots of small, focused commits directly on `main` as changes are made. Commit each completed, validated behavior or fix separately, then push to `origin/main`; do not collect unrelated changes into one large commit or leave completed work uncommitted. Use a branch or PR only if a later task requests one. Commit only code and public reference data. Keep API documentation and tests current when changing behavior.

Check GitHub Actions on `main` periodically during active work and after the final push. Investigate failures and verify the fix in CI.
