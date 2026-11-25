# Changelog

All notable changes to `theDirector` are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0-d0] - 2026-11-25

### Added
- Initialized standalone `theDirector` repository (`Bun + TypeScript + ElysiaJS`).
- Added `engine/types.ts` freezing public/guarded/excluded F1 topics, track flag states, alert priorities, and `LiveOverlay` (`F1_Portrait_2`) mapping contracts.
- Added `AGENTS.md` (repo rules + 100% Gemini model/swarm routing), `docs/SPEC.md`, `docs/IDEA_POOL.md`, `docs/PHASE_D0.md`, and `README.md`.
- Added `scripts/probe-f1-dash.mjs` and `docs/LIVE_PROBE.md` for No-F1TV SignalR verification.
- Added `scripts/build-fixture.mjs` and 2026 offline replay fixtures (`zandvoort-2026-race.jsonl`, `interlagos-2026-quali.jsonl`).
- Added `tests/d0-contract.test.mjs` covering topic classification and fixture invariants.
