# Changelog

All notable changes to `theDirector` are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.3.1] - 2026-12-27 (As It Stands 2027 Wiring)

### Changed
- Connected `theDirector` end-to-end with LiveOverlay `tyhad-watchalong-2027` **As It Stands** widgets:
  - Re-enabled `DEFAULT_AS_IT_STANDS_CONFIG.enabled = true` and `pushTitleText = true`.
  - Updated default text groups to `STANDINGS_WDC_ROWS`, `STANDINGS_WCC_ROWS`, `STANDINGS_WDC_TITLE`, and `STANDINGS_WCC_TITLE`.
  - Updated `engine/live-order.ts` row format to 5-column alignment (` 1  ANT  442  467  +25`) and added `formatStandingsWdcTitle` / `formatStandingsWccTitle` (refreshing on lap changes).
  - Added `AS_IT_STANDS` (`OFF` / `WDC` / `WCC`) event state control to `LiveOverlayBridge`, `DirectorHub`, `POST /api/override`, and Control Panel UI (independent of `AUTO` flag mode).

## [0.3.0] - 2026-12-27 (Tyhad Watchalong 2027 V2.4.1 Migration)

### Changed
- Migrated full `theDirector` output pipeline from legacy `F1_Portrait_2` (`FLAG` / `LIGHT` / `MID MARQUEE`) to `tyhad-watchalong-2027` (`watchalong-16x9` & `watchalong-9x16`):
  - **4 Event States**: `SESSION_PHASE` (manual-first with optional `autoSessionPhase`), `RACE_FLAG` (`CLEAR`, `YELLOW`, `VSC`, `SC`, `RED`, `CHEQUERED`), `EVENT_BANNER` (`OFF`, `FASTEST LAP`, `PENALTY`, `INVESTIGATION`, `PIT WINDOW`, `WEATHER`), and `TRACK_MAP` (`ON`, `OFF`).
  - **Auto-fed Data Texts**: 6 Race Control Bar groups (`GP_TITLE`, `CIRCUIT`, `SESSION_NAME`, `LAP_COUNTER`, `GP_SESSION_9X16`, `LAP_META_9X16`), 5 Track & Weather groups (`TRACK_TEMP`, `AIR_TEMP`, `WIND_HUMID` with m/s → KPH conversion, `RAIN_RISK` as `DRY // CLEAR` / `WET // RAIN`, `DRS_ZONES` supporting `DRS` & `OVERTAKE`), and `EVENT_DETAIL` (always POSTed before activating `EVENT_BANNER`), plus opt-in `PRERACE_TITLE` countdown (`autoPreraceCountdown: false` by default).
  - Updated `DEFAULT_DIRECTOR_CONFIG.alertDisplayMs` to `8000`ms and removed unused `blueFlag` filter.
  - Set `DEFAULT_AS_IT_STANDS_CONFIG.enabled = false` (hold for early season) and collapsed its UI card inside `<details>`.
- Updated `public/control.html`, `public/control.js`, `public/f1-live-format.js`, and `public/styles.css` with 4-phase switcher, `TRACK_MAP` toggle, 6-flag manual backup, manual `EVENT_BANNER` trigger + Dismiss button, and 2027 overrides/settings.
- Updated `scripts/dummy-race.mjs`, `docs/SPEC.md`, `docs/IDEA_POOL.md` (OBS WebSocket v5 `[Webcam-Race]`, external `RAIN_RISK` %, Section 4 `dataSlotBounds` widgets), `README.md`, and `director-config*.json`.

### Added
- Added pure formatter module `engine/watchalong-2027.ts` with 24-circuit lookup catalog, fallback normalization, inline rich-text formatting, wind m/s → KPH conversion, pre-race countdown helpers, **3-layer Qualifying part detection (`Q1`–`Q3` / `SQ1`–`SQ3`)**, **live Spoiler-Shield-compensated `ExtrapolatedClock` countdown**, and **Smart Broadcast Compactor (`<= 28` chars)** for FIA `PENALTY` and `INVESTIGATION` `EVENT_DETAIL` messages.
- Added `tests/watchalong-2027.test.mjs` and updated `event-detector`, `liveoverlay-bridge`, `api`, `as-it-stands-bridge`, and `f1-live-format` test suites.

## [0.2.2] - 2026-12-07 (Stability, Connection Recovery, & Auto-Pruning Logging)

### Added
- Added automatic daily persistent logger in `server/error-log.ts` (`logs/director-YYYY-MM-DD.log`, 14-day auto-prune retention, 2MB/day cap, secret redaction) plus `unhandledRejection`/`uncaughtException` and Elysia `.onError()` guards in `server/index.ts`.
- Added permanent F1 session-transition (`[session] STATE_CHANGE`) and 5-minute runtime health (`[heartbeat] TICK`) telemetry in `server/director-hub.ts`.
- Added `POST /api/reconnect` and `DirectorHub.reconnect()` / `probeDownstreams()` (10s background health check + auto-resync on recovery) plus `↻ Reconnect` button and `F1 Dash: Stale` detection (`formatF1DashPill`) in `public/control.html`, `public/control.js`, and `public/f1-live-format.js`.
- Added `tests/error-log.test.mjs` and expanded `sse-client`, `liveoverlay-bridge`, `as-it-stands-bridge`, `podium-bridge`, `podium-lifecycle`, `api`, and `f1-live-format` tests.

### Fixed
- Fixed false-green and stuck-red connections across `F1SseClient` (`noDataTimeoutMs` watchdog against keep-alive-only stalls with post-session suppression when `SessionStatus` is `Ends`/`Finalised`, explicit `reader.cancel()`, `10s` max backoff, `reconnectNow()`), `LiveOverlayBridge` (commit edge-cache only after HTTP 2xx, `1500ms` timeout, retry cooldown, `checkHealth()`), `AsItStandsBridge` (`lastKey` committed only after `onSnapshot` push succeeds, error cooldown, `checkHealth()`), and `PodiumBridge` (`sentKeys` committed only after HTTP 2xx with `5s` retry cooldown).
- Fixed `evaluatePodiumResolve` in `engine/podium-lifecycle.ts` to handle `SessionStatus: 'Ends'` and lapped Top-10 cars (`GapToLeader: '1L'`).
- Tightened log redaction regex (`api[_-]?key` instead of `key`) and renamed `SessionInfo.Key` log field to `sessionKey` so F1 session IDs remain visible in logs.

## [0.2.1] - 2026-11-29 (Tebak Podium F1 Auto-Lifecycle)

### Added
- Added pure No-F1TV Tebak Podium lifecycle detector in `engine/podium-lifecycle.ts` (`evaluatePodiumOpen` at H-5m from raw `SessionInfo.StartDate` + `GmtOffset`, `evaluatePodiumLock` from delayed `SessionStatus`, and `evaluatePodiumResolve` on Chequered + Top-10 finish with `TimingData.Withheld` guard).
- Added edge-triggered `server/podium-bridge.ts` (`PodiumBridge`) pushing `POST /api/podium/{open,lock,resolve}` to `LiveOverlay` with `X-Secret-Token`, `300ms` timeout, and fail-silent offline/401 handling.
- Wired `PodiumAutoConfig` (`podium`) into `engine/types.ts`, `server/config-store.ts`, `server/director-hub.ts` (`podiumAuto` in `/api/health` and `/api/feed/live`), and Settings toggles (`Enable Auto Tebak Podium`, `Include Sprint Race`) in `public/control.html` & `public/control.js`.
- Added `tests/podium-lifecycle.test.mjs` and `tests/podium-bridge.test.mjs`.

## [0.2.0] - 2026-11-29 (Phase L — Live "As It Stands" WDC/WCC)

### Added
- Added pure scoring extractor and aligned Top-10 monospace formatter in `engine/live-order.ts` (`detectScoringSessionKind`, `extractLiveOrder`, `formatLiveWdcText`, `formatLiveWccText`, `formatLiveTitleText`) with `TimingData.Withheld` freeze guard and stable `orderHash`.
- Added `server/as-it-stands-bridge.ts` (`AsItStandsBridge`) forwarding Spoiler-Shield-delayed race/sprint running order to `to-the-flag` (`POST /api/live/state`, 100% in-memory, throttled `>= 5s`, deduplicated by `orderHash` + tier, optional `TTF_WRITE_TOKEN` Bearer auth) and pushing edge-triggered `LIVE WDC`, `LIVE WCC`, and optional `LIVE TITLE` text groups to `LiveOverlay`.
- Added `POST /api/as-it-stands/refresh`, `POST /api/as-it-stands/clear`, `toTheFlag` health telemetry in `server/director-hub.ts` and `server/index.ts`, plus `asItStands` config persistence in `server/config-store.ts`, `director-config.example.json`, and `.env.example` (`TO_THE_FLAG_URL`, `TTF_WRITE_TOKEN`).
- Added Live "As It Stands" status pill, refresh/clear controls, and settings toggles in the Director Control Panel (`public/control.html`, `public/control.js`, `public/f1-live-format.js`, `public/styles.css`).
- Added `tests/live-order.test.mjs`, `tests/as-it-stands-bridge.test.mjs`, and expanded `tests/api.test.mjs`, `tests/liveoverlay-bridge.test.mjs`, and `tests/f1-live-format.test.mjs` (77/77 tests passing across 11 files).
- Added `docs/PHASE_L.md` documenting the Phase L pipeline, `LiveOverlay` text formats, configuration, and verification.

### Changed
- Collapsed **Offline 2026 Replay** inside a **Dev** drawer in `public/control.html` to keep the live watchalong Control Panel clean during race broadcasts.

## [0.1.0] - 2026-11-25 (Phase D3 — MVP Release)

### Added
- Added offline-ready, mobile-friendly Director Control Panel at `/` (`public/control.html`, `public/control.js`, `public/styles.css`, `public/f1-live-format.js`) using dark-slate timing-tower design tokens and strict `textContent` anti-XSS rendering.
- Added static asset serving via `@elysiajs/static` in `server/index.ts`.
- Added `tests/f1-live-format.test.mjs` covering formatter helpers, static anti-XSS/zero-CDN invariants, and UI route serving.
- Added `docs/PHASE_D3.md` and finalized `README.md` with Live Watchalong SOP and offline replay instructions.

## [0.1.0-d2] - 2026-11-25

### Added
- Added `server/config-store.ts` & `director-config.example.json` for atomic config persistence and clamping.
- Added `server/sse-client.ts` (`F1SseClient`) consuming `F1 Dash` `/api/realtime` SSE with exponential backoff reconnect and malformed-line resilience.
- Added `server/replay-loader.ts` (`ReplayLoader`) for offline 2026 JSONL fixture playback (`start`/`pause`/`resume`/`stop`/`speed`) with path-traversal protection.
- Added `server/liveoverlay-bridge.ts` (`LiveOverlayBridge`) driving `LiveOverlay` `F1_Portrait_2` (`FLAG`, `LIGHT`, `MID MARQUEE` save-and-restore) strictly edge-triggered with `250ms` timeout and fail-silent offline handling.
- Added `server/director-hub.ts` (`DirectorHub`) and `server/index.ts` (Elysia API routes, LAN `DIRECTOR_WRITE_TOKEN` >= 16-char guard, `alignToEventId`, `FORCE CLEAR`, production `/api/dev/inject` gate).
- Added `scripts/dummy-race.mjs` (`bun run dummy-race`) and Phase D2 tests (`tests/sse-client.test.mjs`, `tests/liveoverlay-bridge.test.mjs`, `tests/api.test.mjs`) plus `docs/PHASE_D2.md`.

## [0.1.0-d1] - 2026-11-25

### Added
- Added `engine/merger.ts` (`deepClone`, `mergeF1State`, `applyReplayFrame`) for immutable SignalR / F1 Dash array-index deep merging with prototype-pollution guards.
- Added `engine/delay-buffer.ts` (`DelayBuffer`, `MIN_DELAY_SEC`, `MAX_DELAY_SEC`, `MAX_RETENTION_MS`) implementing the `0–120s` Spoiler Shield delay buffer (`180s` retention, baseline preservation across `>180s` gaps, chronological `(receivedAtMs asc, seq asc)` sorting, and per-entry `drained` tracking across out-of-order timestamps and mid-race cursor adjustments).
- Added `engine/event-detector.ts` (`EventDetector`, `computeTopicHealth`, `mapTrackStatusToFlag`, `classifyRaceControlMessage`) implementing `F1_Portrait_2` `FLAG`/`LIGHT`/`MID MARQUEE` mapping (never emitting `'START'`), Fastest Lap guard (`Lap < 3` Race, cooldown, `Withheld: true` skip, deterministic fastest-candidate selection, and `seenFastestLapSignatures` deduplication), rain hysteresis, RC deduplication, and graceful degradation on optional guarded topics.
- Added `engine/alert-queue.ts` (`AlertQueue`, `MIN_ALERT_GAP_MS`) implementing the `idle`/`showing` priority state machine with `P0` preemption, `>= 300ms` cooldown gap, and `maxAlertQueue = 12` oldest-lowest-priority eviction.
- Added unit and 2026 JSONL replay test suites: `tests/merger.test.mjs` (10), `tests/delay-buffer.test.mjs` (13), `tests/event-detector.test.mjs` (13), and `tests/alert-queue.test.mjs` (8), bringing the full suite with `tests/d0-contract.test.mjs` (5) to `49/49` tests passing.
- Added `docs/PHASE_D1.md` and updated `README.md` phase status and pure engine documentation.

## [0.1.0-d0] - 2026-11-25

### Added
- Initialized standalone `theDirector` repository (`Bun + TypeScript + ElysiaJS`).
- Added `engine/types.ts` freezing public/guarded/excluded F1 topics, track flag states, alert priorities, and `LiveOverlay` (`F1_Portrait_2`) mapping contracts.
- Added `AGENTS.md` (repo rules + 100% Gemini model/swarm routing), `docs/SPEC.md`, `docs/IDEA_POOL.md`, `docs/PHASE_D0.md`, and `README.md`.
- Added `scripts/probe-f1-dash.mjs` and `docs/LIVE_PROBE.md` for No-F1TV SignalR verification.
- Added `scripts/build-fixture.mjs` and 2026 offline replay fixtures (`zandvoort-2026-race.jsonl`, `interlagos-2026-quali.jsonl`).
- Added `tests/d0-contract.test.mjs` covering topic classification and fixture invariants.
