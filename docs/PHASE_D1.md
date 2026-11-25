# Phase D1 — Pure Core Engine (`engine/`)

## Objectives
1. Implement the four pure, side-effect-free TypeScript modules under `engine/` against the frozen contracts in `engine/types.ts` and `docs/SPEC.md`.
2. Enforce strict Pure Engine separation (zero `elysia`, DOM globals, `node:fs`, `fetch`, `setTimeout`, or direct `Date.now()` calls — all timing is driven by explicit `nowMs` / `receivedAtMs` parameters).
3. Enforce strict No-F1TV-Auth compliance across the 8 public core topics with graceful degradation when the 4 optional guarded topics (`TimingData`, `TimingAppData`, `TimingStats`, `TopThree`) are missing, empty, or `Withheld: true`.
4. Verify all modules with deterministic unit tests and end-to-end 2026 OpenF1 replay tests (`zandvoort-2026-race.jsonl` and `interlagos-2026-quali.jsonl`), passing `bun run typecheck` and `bun run test`.

## Pure Engine Architecture

```text
Replay JSONL / Live SSE Patch
        │
        ▼
  [engine/merger.ts]          SignalR / F1 Dash array-index deep merge (immutable)
        │
        ▼
  [engine/delay-buffer.ts]    Spoiler Shield ring buffer (0-120s delay, 180s retention, chronological per-entry drain)
        │
        ▼
  [engine/event-detector.ts]  Pure state diff -> TrackFlagState, LiveOverlayFlagValue, LiveOverlayLightValue, DirectorAlert[], TopicHealthMap
        │
        ▼
  [engine/alert-queue.ts]     Priority state machine (idle/showing, P0 preemption, >=300ms gap, max 12 eviction)
```

### Module Summary
- **`engine/merger.ts`**
  - Exports: `deepClone`, `mergeF1State`, `applyReplayFrame`.
  - Applies `initial` / `update` replay frames and SignalR delta patches immutably.
- **`engine/delay-buffer.ts`**
  - Exports: `MIN_DELAY_SEC` (`0`), `MAX_DELAY_SEC` (`120`), `MAX_RETENTION_MS` (`180_000`), `DelayBufferEntry`, `DelayedStateResult`, `DelayBufferOptions`, `DelayBuffer` (`push`, `setDelaySec`, `nudgeDelaySec`, `getDelaySec`, `getDelayedState`, `drainDue`, `size`, `clear`, `reset`).
  - Buffers timestamped merged state snapshots in chronological `(receivedAtMs asc, seq asc)` order and drains due entries once via per-entry `drained` tracking without duplicate emission.
- **`engine/event-detector.ts`**
  - Exports: `DEFAULT_FASTEST_LAP_COOLDOWN_MS` (`5_000`), `DEFAULT_RAIN_COOLDOWN_MS` (`300_000`), `DEFAULT_BLUE_LIGHT_DURATION_MS` (`5_000`), `EventDetectorOptions`, `ClassifiedRaceControlMessage`, `FastestLapInfo`, `EventDetectionResult`, `computeTopicHealth`, `mapTrackStatusToFlag`, `classifyRaceControlMessage`, `EventDetector` (`process`, `tick`, `reset`).
  - Diffs delayed F1 state into `TrackFlagState`, `LiveOverlayFlagValue`, `LiveOverlayLightValue`, `TopicHealthMap`, and filtered/deduplicated `DirectorAlert[]` items.
- **`engine/alert-queue.ts`**
  - Exports: `MIN_ALERT_GAP_MS` (`300`), `AlertQueueOptions`, `AlertQueue` (`enqueue`, `tick`, `dismiss`, `clear`, `snapshot`, `pendingCount`, `getPending`).
  - Schedules `MID MARQUEE` alerts with `P0` preemption, mandatory cooldown gaps, and bounded priority eviction.

## Deliverables
- [x] `engine/merger.ts` + `tests/merger.test.mjs` (10 unit & 2026 JSONL replay tests)
- [x] `engine/delay-buffer.ts` + `tests/delay-buffer.test.mjs` (13 unit & Interlagos offset replay tests)
- [x] `engine/event-detector.ts` + `tests/event-detector.test.mjs` (13 unit & full-pipeline Zandvoort/Interlagos replay tests)
- [x] `engine/alert-queue.ts` + `tests/alert-queue.test.mjs` (8 unit tests)
- [x] `docs/PHASE_D1.md`, `README.md`, `CHANGELOG.md`

## Key Design Rules

1. **SignalR / F1 Dash Array-Index Merge (`engine/merger.ts`)**:
   - Returns deep-cloned, unaliased object/array trees (including untouched `target` branches) so earlier snapshots stored in `DelayBuffer` are never mutated by subsequent `mergeF1State` calls.
   - When `target` is an array and `patch` is a plain object: `{}` preserves a cloned copy of `target`; numeric-only keys (`/^\d+$/`) patch sparse array indices recursively (supporting `RaceControlMessages.Messages` deltas); non-numeric object patches replace safely as plain objects; array patches (such as `TopThree.Lines`) replace via `deepClone`.
   - Ignores `undefined` patch values, permits explicit `null` overwrites, and strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`).

2. **Spoiler Shield Delay Buffer (`engine/delay-buffer.ts`)**:
   - Clamps `delaySec` to `[0, 120]` (default `25s` from `DEFAULT_DIRECTOR_CONFIG.delaySec`) and `retentionMs` to `[0, 180_000]`.
   - `push(state, receivedAtMs)` maintains chronological `(receivedAtMs asc, seq asc)` ordering (append fast-path when in order, backward scan + splice for out-of-order timestamps), so `getDelayedState(nowMs)` and `prune()` always select the chronologically latest entry.
   - Baseline-preserving pruning drops entries older than `referenceNowMs - retentionMs` while always retaining the latest entry at-or-before the delayed read cursor (or the latest entry overall), preventing `getDelayedState` from dropping to `null` across `>180s` quiet gaps (e.g., Interlagos's 68.8-minute red-flag pause).
   - `drainDue(nowMs)` tracks a per-entry `drained: boolean` flag internally (returning clean `{ seq, receivedAtMs, state }` entries) instead of a scalar high-water mark, so out-of-order timestamps and mid-race `setDelaySec` / `nudgeDelaySec` cursor adjustments never drop future-due entries or re-emit already-drained alerts.

3. **`F1_Portrait_2` Mapping (`FLAG`, `LIGHT`, `MID MARQUEE`) (`engine/event-detector.ts`)**:
   - **`FLAG` (`LiveOverlayFlagValue`)**: Maps `TrackStatus` + `RaceControlMessages` to `'NONE'`, `'GREEN'` (for `greenClearMs` on hazard-to-clear transitions, cancelled immediately by any new hazard; startup in `clear` emits `'NONE'`), `'YELLOW'`, `'doubleYELLOW'` (restricted to `Category === 'Flag'` or non-empty `Flag` so `Category: 'Other'` lap-deletion messages never trigger false double yellows), `'VSC'`, `'SC'`, `'RED'`, and `'Chequered Flag'` (latched across post-chequered yellow updates and unlatched on `GREEN LIGHT - PIT EXIT OPEN` or `SessionStatus` transitioning to `'Started'`).
   - **`LIGHT` (`LiveOverlayLightValue`)**: Emits **only** `'FORMATION LAP'`, `'OFF'`, and optional `'BLUE'` (strictly when `config.filters.blueFlag === true`, auto-expiring via `tick()`/`process()` after `blueLightDurationMs`); **`'START'` is never emitted**.
   - **`MID MARQUEE` (`DirectorAlert[]`)**: Classifies RC items (`P0` `RED_FLAG`/`SAFETY_CAR`, `P1` `VSC`/`PENALTY`/`FASTEST_LAP`, `P2` `INVESTIGATION`/`RAIN`/`PIT`, `P3` `DRS`/`TRACK_LIMITS`/`FLAG`/`OTHER`), avoids false positives (`"SAFETY CAR LIGHTS ON"`, `"PENALTY SERVED"`, `"NO FURTHER INVESTIGATION"`, noisy `Scope: 'Sector'` flag messages), seeds initial RC/weather/fastest-lap state without historical floods, deduplicates RC entries by `(Utc, Message)` / index keys, and dampens `WeatherData.Rainfall` `0 -> 1` transitions via `rainCooldownMs`.

4. **Fastest Lap Guard & Graceful Degradation (`engine/event-detector.ts`)**:
   - Ignores `Lap < 3` in Race sessions (while allowing Qualifying Lap 2) before signature tracking, enforces `fastestLapCooldownMs` (`5_000ms` default), and skips cleanly if `TimingData` is missing, empty, or `Withheld: true`.
   - Collects all `LastLapTime.OverallFastest === true` candidates, filters eligible candidates against `seenFastestLapSignatures` (`${driverNumber}|${lapTime}`, cleared on `reset()`), deterministically sorts unseen candidates by parsed lap time (`parseLapTimeMs`, with numeric `driverNumber` and signature tie-breaking), and marks all eligible co-present signatures seen so simultaneous `OverallFastest: true` entries never flip-flop across cooldown boundaries.
   - Core flag, light, RC alert, and weather detection run strictly on the 8 public core topics; optional guarded topics degrade gracefully when absent, empty, or withheld.

5. **Priority Alert Queue (`engine/alert-queue.ts`)**:
   - Deterministic `idle` / `showing` state machine with monotonic `seq` and `arrivalSeq`-backed FIFO tiebreaking per priority (`0` highest, `3` lowest).
   - `P0` alerts immediately preempt an active `priority > 0` alert (without preempting an active `P0`).
   - Every `showing -> idle` transition (expiry or `dismiss`) enforces `effectiveGapMs = Math.max(300, alertGapMs)`.
   - Exceeding `maxAlertQueue` (default `12`) evicts the oldest lowest-priority candidate across `(queued + incoming)`.

6. **Pure Engine Purity (`engine/`)**:
   - Verified zero imports or runtime calls to `elysia`, DOM globals (`window`, `document`), `node:fs`, `fetch`, `setTimeout`, or `Date.now()` across all files under `engine/`.

## Verification Log
- **Typecheck**: `bun run typecheck` (`tsc --noEmit`) — exited `0` (0 errors).
- **Tests**: `bun run test` (`bun run typecheck && bun test`) — exited `0`:
  - `49 pass, 0 fail, 11669 expect() calls` across 5 files:
    - `tests/alert-queue.test.mjs`: `8/8` pass
    - `tests/d0-contract.test.mjs`: `5/5` pass
    - `tests/delay-buffer.test.mjs`: `13/13` pass (including out-of-order `receivedAtMs` & `interlagos-2026-quali.jsonl` offset replays)
    - `tests/event-detector.test.mjs`: `13/13` pass (including multi-candidate `OverallFastest` deduplication and full `merger -> DelayBuffer -> EventDetector -> AlertQueue` replay of `zandvoort-2026-race.jsonl` and `interlagos-2026-quali.jsonl`)
    - `tests/merger.test.mjs`: `10/10` pass
- **Purity Check**: `Select-String -Path engine\*.ts -Pattern 'elysia|window|document|node:fs|fetch|setTimeout|Date\.now'` matched only comments (`engine/types.ts:5`, `engine/delay-buffer.ts:5`, `engine/event-detector.ts:8`, `engine/alert-queue.ts:146`) — zero imports or runtime usages.
- **Sibling Repos**: Verified `LiveOverlay`, `F1 Dash`, `FastF1`, `F1GStats`, `to-the-flag`, and `stream-helmet-filter` have zero modified or committed files.
