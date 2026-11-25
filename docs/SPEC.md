# `theDirector` — Technical Specification

## 1. Architecture Overview

`theDirector` replaces manual clicking in `LiveOverlay /control` during Formula 1 watchalongs with an automated, delay-compensated director pipeline.

```text
F1 Public SignalRCore (Anonymous, No F1TV Login)
   │
   ▼
F1 Dash (`realtime`, http://127.0.0.1:4000/api/realtime SSE)
   │  (or built-in Offline Replay Loader from tests/fixtures/*.jsonl)
   ▼
theDirector (Bun + ElysiaJS, http://127.0.0.1:3200)
   ├── engine/merger.ts          (F1 Dash / SignalR array-index deep merge)
   ├── engine/delay-buffer.ts    (Spoiler Shield ring buffer, 0–120s, max 180s retention)
   ├── engine/event-detector.ts  (Pure state diff -> TrackFlag + Alerts)
   ├── engine/alert-queue.ts     (Priority state machine: idle/showing, gap >= 300ms)
   ├── server/director-hub.ts    (Orchestrator + Master Override: auto/paused/manual)
   └── server/liveoverlay-bridge.ts (Edge-triggered HTTP POST to LiveOverlay :3000)
          │
          ▼
LiveOverlay (`http://127.0.0.1:3000`, scene `F1_Portrait_2` — 0 extra OBS Browser Sources)
   ├── Event State `FLAG`       -> NONE / GREEN / YELLOW / doubleYELLOW / VSC / SC / RED / Chequered Flag
   ├── Event State `LIGHT`      -> OFF / FORMATION LAP / BLUE / START
   └── Control Text `MID MARQUEE` -> FIA Alerts / Fastest Lap / Rain (auto-restore on idle)
```

---

## 2. No-F1TV Topic Contract

| Category | Topics | Usage in `theDirector` |
|---|---|---|
| **Core Public** | `TrackStatus`, `RaceControlMessages`, `SessionStatus`, `SessionInfo`, `LapCount`, `WeatherData`, `ExtrapolatedClock`, `DriverList` | Primary source for flags, FIA messages, lap counter, weather, and driver metadata. |
| **Optional Guarded** | `TimingData`, `TimingAppData`, `TimingStats`, `TopThree` | Used for Fastest Lap detection and optional HUD/pit info. Must safely no-op if missing or `Withheld: true`. |
| **Excluded (Paywalled)** | `CarData.z`, `Position.z`, `TeamRadio`, `ChampionshipPrediction` | **Never** required, **never** emitted in fixtures, **never** parsed as a dependency. |

---

## 3. `LiveOverlay` (`F1_Portrait_2`) Mapping Rules

1. **`FLAG` Event State** (edge-triggered):
   - `TrackStatus.Status === "1"` (`AllClear`):
     - If transitioning from a hazard (`yellow`, `double_yellow`, `vsc`, `vsc_ending`, `sc`, `red`): set `FLAG = "GREEN"`, then schedule `FLAG = "NONE"` after `greenClearMs` (default `4000ms`), cancelled if a new hazard arrives before timer expiry.
     - On initial startup in `clear`: set `FLAG = "NONE"`.
   - `TrackStatus.Status === "2"` or `"3"`:
     - If latest matching `RaceControlMessages` has `Flag === "DOUBLE YELLOW"` (or message contains `DOUBLE YELLOW`), set `FLAG = "doubleYELLOW"`, else `FLAG = "YELLOW"`.
   - `TrackStatus.Status === "6"` or `"7"` (`VSCDeployed` / `VSCEnding`): `FLAG = "VSC"`.
   - `TrackStatus.Status === "4"` (`SCDeployed`): `FLAG = "SC"`.
   - `TrackStatus.Status === "5"` (`Red`): `FLAG = "RED"`.
   - `RaceControlMessages` `Flag === "CHEQUERED"` or `SessionStatus === "Finished"`: `FLAG = "Chequered Flag"`.
2. **`LIGHT` Event State** (edge-triggered):
   - `FORMATION LAP` when formation lap is detected in `RaceControlMessages`.
   - `OFF` when session starts / clears.
   - `BLUE` (optional, only if `filters.blueFlag === true`).
3. **`MID MARQUEE` Text** (save-and-restore):
   - Before displaying an alert, snapshot current `MID MARQUEE` text (if not already overridden by `theDirector`).
   - Push formatted alert string (`marqueeText`) while `alert.state === 'showing'`.
   - When `alert.state` returns to `'idle'`, restore the saved `MID MARQUEE` text (if `restoreMarqueeOnIdle === true`).
4. **Untouched Groups**: `Sidebar` and `INFO` are strictly owned by the streamer and never modified by `theDirector`.

---

## 4. Spoiler Shield & Alert Priority Rules

- **Delay Buffer**: Holds timestamped merged states for up to `180s` (`delaySec` configurable `0–120s`).
- **Safe Mid-Race Delay Adjustment**: Adjusting `delaySec` forward or backward moves the read cursor without re-emitting alerts whose `id`/`(Utc, Message)` was already processed.
- **Priority Levels**:
  - `P0` (Preempts active lower-priority alert): `RED_FLAG`, `SAFETY_CAR`
  - `P1`: `VSC`, `PENALTY`, `FASTEST_LAP`
  - `P2`: `INVESTIGATION`, `RAIN`, `PIT`
  - `P3`: `DRS`, `TRACK_LIMITS`, `FLAG`, `OTHER`
- **Alert Queue**: `gapMs >= 300ms` (default `400ms`), `maxAlertQueue = 12` (drops oldest lowest-priority when full).
- **Fastest Lap Guard**: Ignore `Lap < 3` in Race (to avoid lap 1/2 noise), enforce cooldown, and skip if `TimingData.Withheld === true`.

---

## 5. Planned HTTP API (Phase D2, Port `3200`)

| Method | Path | Auth (LAN mode) | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Server health, `F1 Dash` & `LiveOverlay` status |
| `GET` | `/api/feed/live` | Public | Current `F1LiveSnapshot` (delayed state, alert, topic health) |
| `GET/POST` | `/api/config` | `POST` protected | Read/update `F1DirectorConfig` |
| `POST` | `/api/delay` | Protected | Set `delaySec`, nudge `deltaSec`, or `alignToEventId` |
| `POST` | `/api/override` | Protected | Switch `auto` / `paused` / `manual` (`FORCE CLEAR` or forced flag) |
| `POST` | `/api/replay/control` | Protected | Start/pause/stop/speed offline fixture replay |
| `POST` | `/api/dev/inject` | Dev-only + Protected | Inject synthetic F1 event (`NODE_ENV !== 'production'`) |
