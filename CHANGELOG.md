# Changelog

All notable changes to `theDirector` are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
