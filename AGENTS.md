# Notes for coding agents

Timesheet PWA: logs hours against a weekly target and shows over/under per period plus a running
balance. Static site, no build step. Plain HTML/CSS/ES modules; Dexie and SheetJS are vendored in `vendor/`.

## Pushing to `main` deploys

`main` is served directly by GitHub Pages at https://wilsonrocks.github.io/timesheet/.
**Every push is a release.** Confirm with the user before pushing.

## Releasing: bump VERSION in `sw.js`

The service worker serves every app file from a cache named after `VERSION` in `sw.js`.
Users only get new code when `VERSION` changes. Without a bump, a pushed fix never reaches them.

For any change to files the app serves (`index.html`, `css/`, `js/`, `vendor/`, `icons/`, `manifest.webmanifest`):

1. Bump `VERSION` in `sw.js` (semver: patch for fixes, minor for features).
2. If you added, removed or renamed a served file, update `ASSETS` in `sw.js`. `tests/sw.test.js` fails if they don't match.
3. Run `npm test` (Node's built-in runner, no dependencies to install).
4. Commit and push.

Changes only to docs or tests (`README.md`, `AGENTS.md`, `tests/`) don't need a bump.

Open copies of the app check for updates on load, on tab focus and hourly, then show an "Update now" banner.
The service worker is deliberately skipped on `localhost`/`127.0.0.1`, so local testing always runs fresh code.

## Other rules

- **User data never leaves the browser.** No network calls, analytics or external fetches at runtime.
- **IndexedDB schema** (`js/db.js`): never edit a shipped `db.version(n)` block. Add `db.version(n+1)` with an `upgrade()`.
- **Backups** (`exportBackup`/`restoreBackup`): keep old backup files restorable. Bump `BACKUP_VERSION` only with a migration path.
- **Logic lives in `js/calc.js`** as pure functions with tests in `tests/calc.test.js`. Dates are `YYYY-MM-DD` strings
  and durations are integer minutes. Add tests for any change to targets or balances.
- **Bank holidays** (`js/bank-holidays.js`) are a static copy of https://www.gov.uk/bank-holidays.json
  (2021–2029). There is intentionally no auto-update code.
- **Times**: native `<input type="time">` for entry, displayed 12-hour via `fmtTime`. Stored as 24-hour `HH:MM`.

## Run locally

```sh
python3 -m http.server 8000   # http://localhost:8000
npm test
```
