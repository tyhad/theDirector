# Live Probe Report (No-F1TV / Anonymous Mode)

**Probed At:** `2026-11-25 10:04:05 +07:00` (`2026-11-25T03:04:05Z`)  
**Target:** `F1 Dash` `realtime.exe` (`http://127.0.0.1:4000`, anonymous SignalRCore connection to `wss://livetiming.formula1.com/signalrcore`)  
**Auth / Subscription:** **None** (no F1TV login, no cookies, no Bearer token)

---

## Summary

- `GET /api/health`: `200 {"service":true}`
- `GET /api/current`: `200`, **14 top-level keys**
- `GET /api/realtime` (SSE, 8s window): `200`, `events=1` (`initial` snapshot; off-session state from latest Race)
- `realtime.exe` stderr: **empty (0 errors)**

---

## Observed Topic Matrix

| Category | Topic | Status | Summary |
|---|---|---|---|
| Core Public | `TrackStatus` | `present` | `Status=1 (AllClear)` |
| Core Public | `RaceControlMessages` | `present` | `Messages: 108` |
| Core Public | `SessionStatus` | `present` | `3 keys` |
| Core Public | `SessionInfo` | `present` | `Race (Race)` |
| Core Public | `LapCount` | `present` | `Lap 50/50` |
| Core Public | `WeatherData` | `present` | `8 keys` |
| Core Public | `ExtrapolatedClock` | `present` | `4 keys` |
| Core Public | `DriverList` | `present` | `23 drivers` |
| Optional Guarded | `TimingData` | `present` | `Lines: 22` |
| Optional Guarded | `TimingAppData` | `present` | `Lines: 22` |
| Optional Guarded | `TimingStats` | `present` | `Lines: 22` |
| Optional Guarded | `TopThree` | `missing` | `not present in state` |
| Excluded/Paywalled | `CarData.z` | `missing` | `not present in state` |
| Excluded/Paywalled | `Position.z` | `missing` | `not present in state` |
| Excluded/Paywalled | `TeamRadio` | `present` | `Captures: 21` *(metadata only; `/static/` audio remains excluded)* |
| Excluded/Paywalled | `ChampionshipPrediction` | `missing` | `not present in state` |

---

## Takeaways for `theDirector`

1. **All 8 Core Public topics** needed for `theDirector` (`TrackStatus`, `RaceControlMessages`, `SessionStatus`, `SessionInfo`, `LapCount`, `WeatherData`, `ExtrapolatedClock`, `DriverList`) are **100% available anonymously without F1TV**.
2. **`CarData.z`, `Position.z`, and `ChampionshipPrediction` are `missing`** without F1TV auth — confirming our decision to exclude them from `theDirector`.
3. **`TopThree` was `missing`** in the snapshot while `TimingData` was `present` — confirming that all `Optional Guarded` topics must degrade gracefully if absent or `Withheld: true`.

---

## Re-running During a Live Session (FP1 / Quali / Race)

1. Start `F1 Dash` (`realtime` on `127.0.0.1:4000`).
2. Run:
   ```powershell
   bun run probe -- --seconds 15 --out live-sample.jsonl
   ```
