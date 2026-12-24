# egy Statistics — daily data store

Public store for the daily snapshots behind https://egy-statistics.vercel.app

- `history/YYYY-MM-DD.json` — one file per day: every player, every military unit and every country we track (Egypt, Nepal, Mauritania, Benin, South Sudan), with weekly damage, total damage, wealth, population, treasury, unrest and world rank; plus any mercenary contract auction results.
- `history/index.json` — one summary row per stored day (day totals + per-country breakdown).

Written by `collector/collect.mjs` on a GitHub Actions schedule (03:17 UTC daily). Free tier only; no payment method is attached to this repo or its Actions.

Source data: the public WarEra API (https://api2.warera.io). Read-only; no game account is touched.
