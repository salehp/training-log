# Training Log

A personal lifting + conditioning tracker, built as an installable PWA.
Successor to the claude.ai artifact `training-log-v5.jsx`.

- **Program**: 3 lifting days (squat / hinge / power) + Norwegian 4×4, with an
  autoregulated double-progression engine and 8-week block periodization.
- **Storage**: IndexedDB (localStorage mirror), all state persisted continuously.
  The in-progress session survives reload, app-switch, lock, and app kill.
- **Timers**: rest and interval timers are absolute-timestamp based and replay
  missed phase transitions after backgrounding.
- **Backup**: JSON export/import from the Progress tab.

## Develop

```bash
npm install
npm run dev
```

## Deploy

Push to `main` — GitHub Actions builds and deploys to GitHub Pages.

On the phone: open the Pages URL in Safari → Share → **Add to Home Screen**.
Data lives on-device; the repo never sees it.
