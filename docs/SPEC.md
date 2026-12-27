# `theDirector` — Technical Specification

## 1. Architecture Overview

`theDirector` replaces manual clicking in `LiveOverlay /control` during Formula 1 watchalongs with an automated, delay-compensated director pipeline targeting **`tyhad-watchalong-2027` (V2.4.1)**.

```text
F1 Public SignalRCore (Anonymous, No F1TV Login)
   │
   ▼
F1 Dash (`realtime`, http://127.0.0.1:4000/api/realtime SSE)
   │  (or built-in Offline Replay Loader from tests/fixtures/*.jsonl)
   ▼
theDirector (Bun + ElysiaJS, http://127.0.0.1:3200)
   ├── engine/merger.ts           (F1 Dash / SignalR array-index deep merge)
   ├── engine/delay-buffer.ts     (Spoiler Shield ring buffer, 0–120s, max 180s retention)
   ├── engine/event-detector.ts   (Pure state diff -> TrackFlag, DRS/Weather, Alerts)
   ├── engine/watchalong-2027.ts  (Pure formatters for tyhad-watchalong-2027 V2.4.1)
   ├── engine/alert-queue.ts      (Priority state machine: idle/showing, gap >= 300ms)
   ├── server/director-hub.ts     (Orchestrator + Master Override: auto/paused/manual)
   └── server/liveoverlay-bridge.ts (Edge-triggered HTTP POST to LiveOverlay :3000)
          │
          ▼
LiveOverlay (`http://127.0.0.1:3000`, collection `tyhad-watchalong-2027`)
   ├── Event States (5): `SESSION_PHASE`, `RACE_FLAG`, `EVENT_BANNER`, `TRACK_MAP`, `AS_IT_STANDS`
   ├── Auto Texts (12): 6 Race Control Bar, 5 Track & Weather, `EVENT_DETAIL`
   ├── Standings Texts (4): `STANDINGS_WDC_ROWS`, `STANDINGS_WCC_ROWS`, `STANDINGS_WDC_TITLE`, `STANDINGS_WCC_TITLE`
   └── Opt-in Countdown (1): `PRERACE_TITLE` (only when `autoPreraceCountdown: true` & `PRE-RACE`)
```

---

## 2. No-F1TV Topic Contract

| Category | Topics | Usage in `theDirector` |
|---|---|---|
| **Core Public** | `TrackStatus`, `RaceControlMessages`, `SessionStatus`, `SessionInfo`, `LapCount`, `WeatherData`, `ExtrapolatedClock`, `DriverList` | Primary source for flags, FIA messages, lap counter, weather, wind/humidity, DRS/OVERTAKE, and circuit metadata. |
| **Optional Guarded** | `TimingData`, `TimingAppData`, `TimingStats`, `TopThree` | Used for Fastest Lap detection and Tebak Podium resolution. Must safely no-op if missing or `Withheld: true`. |
| **Excluded (Paywalled)** | `CarData.z`, `Position.z`, `TeamRadio`, `ChampionshipPrediction` | **Never** required, **never** emitted in fixtures, **never** parsed as a dependency. |

---

## 3. `LiveOverlay` (`tyhad-watchalong-2027` V2.4.1) Mapping Rules

### Event States (4)
1. **`SESSION_PHASE`**: `LIVE` | `PRE-RACE` | `RED FLAG TALK` | `POST-RACE`
   - Default **Manual** (4 quick buttons in Control Panel; does not disable AUTO flag mode).
   - Optional `autoSessionPhase: true`: auto-suggests/switches (`Inactive` → `PRE-RACE`, `Started` → `LIVE`, `Red` >= `redFlagTalkDelaySec` → `RED FLAG TALK`, `Finished`/`Finalised`/`Ends`/`chequered` → `POST-RACE`).
2. **`RACE_FLAG`**: `CLEAR` | `YELLOW` | `VSC` | `SC` | `RED` | `CHEQUERED` (edge-triggered, Spoiler-Shield delayed)
   - `clear` → `CLEAR`, `yellow`/`double_yellow` → `YELLOW`, `vsc`/`vsc_ending` → `VSC`, `sc` → `SC`, `red` → `RED`, `chequered` → `CHEQUERED`.
3. **`EVENT_BANNER`**: `OFF` | `FASTEST LAP` | `PENALTY` | `INVESTIGATION` | `PIT WINDOW` | `WEATHER`
   - Driven by `AlertQueue` (default `alertDisplayMs = 8000`ms).
   - Always POST `EVENT_DETAIL` **before** activating `EVENT_BANNER`, then reset `EVENT_BANNER = 'OFF'` when idle.
   - `SC`/`VSC`/`RED_FLAG`/`DRS` alerts are recorded in Recent Events for Spoiler Shield sync, but do **not** occupy `EVENT_BANNER`.
4. **`TRACK_MAP`**: `ON` | `OFF` — manual toggle in Control Panel (default `ON`).

### Dynamic Text Groups (Auto-fed)
- **Race Control Bar (6)**: `GP_TITLE`, `CIRCUIT`, `SESSION_NAME`, `LAP_COUNTER`, `GP_SESSION_9X16` (`AUSTRALIAN GP · [#B8E62E]RACE[/]`), `LAP_META_9X16` (with `SPEC 2027` suffix):
  - **Race / Sprint**: `LAP [#B8E62E]34[/] / 58` · `LAP 34 / 58 · SPEC 2027`
  - **Qualifying / Sprint Quali**: `Q1 · [#B8E62E]14:22[/]` (`SQ1 · [#B8E62E]10:45[/]`) · `Q1 · 14:22 · SPEC 2027` (3-layer `TimingData.SessionPart` → `SessionData.Series` → `RaceControlMessages` detection; live `ExtrapolatedClock` countdown compensated by Spoiler Shield `delaySec`).
  - **Free Practice (`FP1`/`FP2`/`FP3`)**: `TIME [#B8E62E]42:15[/]` · `42:15 · SPEC 2027` (live `ExtrapolatedClock` countdown).
- **Track & Weather (5, throttled `30s`, instant on first push or rainfall flip)**: `TRACK_TEMP` (`37.4°C`), `AIR_TEMP` (`23.1°C`), `WIND_HUMID` (`WindSpeed` m/s × 3.6 → `11 KPH · 48%`), `RAIN_RISK` (`DRY // CLEAR` / `WET // RAIN`), `DRS_ZONES` (`<N> ACTIVE` / `ACTIVE` / `DISABLED`, matching `DRS` & `OVERTAKE`).
- **Event Detail (1)**: `EVENT_DETAIL` (with Smart Broadcast Compactor capping `PENALTY` and `INVESTIGATION` to `<= 28` chars, e.g. `HAM · +5S OFF TRACK GAIN`, `LIN/ALB · T14 FORCING OFF`).
- **Opt-in Phase Card (1)**: `PRERACE_TITLE` (`LIGHTS OUT IN MM:SS`) when `autoPreraceCountdown: true` and `sessionPhase === 'PRE-RACE'`.

### Untouched / Owned by LiveOverlay
- All **14 other Phase Card text slots** (`PRERACE_*`, `REDTALK_*`, `POSTRACE_*`) are strictly manual editorial content in LiveOverlay.
- **`CHAT RADIO`** (`chatNotif`) stays 100% native in LiveOverlay.

---

## 4. Spoiler Shield & Alert Priority Rules

- **Delay Buffer**: Holds timestamped merged states for up to `180s` (`delaySec` configurable `0–120s`).
- **Safe Mid-Race Delay Adjustment**: Adjusting `delaySec` forward or backward moves the read cursor without re-emitting alerts whose `id`/`(Utc, Message)` was already processed.
- **Priority Levels**:
  - `P0` (Preempts active lower-priority alert): `RED_FLAG`, `SAFETY_CAR`, manual `EVENT_BANNER` trigger
  - `P1`: `VSC`, `PENALTY`, `FASTEST_LAP`
  - `P2`: `INVESTIGATION`, `RAIN`, `PIT`
  - `P3`: `DRS`, `TRACK_LIMITS`, `FLAG`, `OTHER`
- **Alert Queue**: `gapMs >= 300ms` (default `400ms`), `maxAlertQueue = 12` (drops oldest lowest-priority when full).
- **Fastest Lap Guard**: Ignore `Lap < 3` in Race (to avoid lap 1/2 noise), enforce cooldown, and skip if `TimingData.Withheld === true`.

---

## 5. HTTP API (Port `3200`)

| Method | Path | Auth (LAN mode) | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Server health, `F1 Dash`, `LiveOverlay`, `to-the-flag`, `podiumAuto`, `replay` status |
| `GET` | `/api/feed/live` | Public | Current `F1LiveSnapshot` (delayed state, `overlayTexts`, alert, topic health) |
| `GET` | `/api/feed/status` | Public | Compact status snapshot (`sessionPhase`, `raceFlag`, `eventBanner`, `trackMap`, lap) |
| `GET/POST` | `/api/config` | `POST` protected | Read/update `F1DirectorConfig` |
| `POST` | `/api/delay` | Protected | Set `delaySec`, nudge `deltaSec`, or `alignToEventId` |
| `POST` | `/api/override` | Protected | Control `mode`, `forcedFlag`, `sessionPhase`, `trackMap`, `triggerBanner`, `dismissBanner`, `forceClear` |
| `POST` | `/api/reconnect` | Protected | Manual reconnect for `all` / `f1Dash` / `liveOverlay` / `toTheFlag` |
| `POST` | `/api/replay/control` | Protected | Start/pause/resume/stop/speed offline fixture replay |
| `POST` | `/api/dev/inject` | Dev-only + Protected | Inject synthetic F1 event (`NODE_ENV !== 'production'`) |
