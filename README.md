# Timesheet

A small offline-first web app for logging hours against a weekly target, and seeing
how far over or under you are each week, month and overall.

- **Private:** data lives only in the browser's IndexedDB (via Dexie). Nothing is sent anywhere.
- **Works offline,** and can be installed as an app (Chrome/Edge: install icon in the address bar).
- **Excel export** (.xlsx with Entries, Months, Weeks and Days off sheets).
- **No build step:** plain HTML, CSS and ES modules. Dexie and SheetJS are vendored in `vendor/`.

## How the numbers work

- **Daily target** = hours per week ÷ number of working days. 22h over Tue–Fri = 5h 30m per working day.
  Time logged on any other day (Mondays, weekends) counts as extra.
- **Days off** (holiday, sick, bank holiday) set that day's target to zero.
- **UK bank holidays** (England & Wales by default; Scotland, NI or none in Settings) are pre-filled as days off
  on first run, from a static copy of https://www.gov.uk/bank-holidays.json in `js/bank-holidays.js`
  (currently 2021–2029). Regenerate that file when it runs out; changing region in Settings re-applies it.
- **Over/under for a period** = worked − target. For a period in progress, only the target up to today counts.
- **Running balance** starts on the *start date* in Settings (plus any opening balance). Nothing before
  that date has a target. To back-fill older entries, move the start date back first.
- **Changing the target** (e.g. 22h → 25h) is done by adding a dated change in Settings, so past months keep
  the old target.

## Deploying to GitHub Pages

1. Create a GitHub repo and push this folder to `main`.
2. Repo → **Settings → Pages** → *Source: Deploy from a branch* → `main` / `/ (root)` → Save.
3. After a minute it's live at `https://<user>.github.io/<repo>/`. All paths are relative, so any repo name works.

## Releasing a fix

1. Make the change. If you add a new file, add it to `ASSETS` in `sw.js`.
2. **Bump `VERSION` in `sw.js`.** This is what triggers the update.
3. `npm test`, then commit and push.

Open copies of the app check for updates on load, when the tab regains focus, and hourly.
When one is found, an "Update now" banner appears. Settings → About shows the running version.

Coding agents: see `AGENTS.md` (also imported by `CLAUDE.md`).

## Developing

```sh
python3 -m http.server 8000     # then open http://localhost:8000
npm test                        # node's built-in test runner, no dependencies
```

The service worker (offline cache + updates) is skipped on `localhost`/`127.0.0.1`, so a normal
reload always picks up your edits. It's only active on the deployed site.

## Files

| Path | What |
| --- | --- |
| `js/calc.js` | All the maths (targets, balances, ranges, formatting). Pure functions, unit tested. |
| `js/db.js` | Dexie schema, settings, backup/restore. Add a new `db.version(n)` for schema changes. |
| `js/export.js` | .xlsx export |
| `js/views/*.js` | Log, Summary, Settings pages |
| `js/app.js` | Routing, service worker registration, update and backup banners |
| `sw.js` | Offline cache and update flow |
