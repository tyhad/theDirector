# `theDirector`

Standalone **Formula 1 Auto-Director** (`Bun + TypeScript + ElysiaJS`) that ingests unauthenticated public F1 live timing from `F1 Dash`, applies a server-side **Spoiler Shield** delay buffer, and automatically drives `LiveOverlay` (`F1_Portrait_2` — `FLAG`, `LIGHT`, and `MID MARQUEE`) with **0 extra OBS Browser Sources**.

## Status
- **Phase D0** *(complete)*: Repo foundation, No-F1TV live probe, contracts, and 2026 replay fixtures.
- **Phase D1** *(complete)*: Core pure engine (`engine/`: `merger`, `delay-buffer`, `event-detector`, `alert-queue`) + unit and 2026 replay tests (`49/49` passing across 5 files).
- **Phase D2** *(upcoming)*: Elysia server, SSE client, replay loader, `LiveOverlay` edge-triggered driver.
- **Phase D3** *(upcoming)*: Mobile-friendly Director Control Panel (`/`) & live rehearsal.

## Pure Engine (`engine/`) & Tests
- [`engine/types.ts`](./engine/types.ts) — Frozen topic lists, alert priorities, config defaults, and `F1_Portrait_2` contracts
- [`engine/merger.ts`](./engine/merger.ts) — Immutable SignalR / F1 Dash array-index deep merge (`deepClone`, `mergeF1State`, `applyReplayFrame`)
- [`engine/delay-buffer.ts`](./engine/delay-buffer.ts) — Spoiler Shield ring buffer (`DelayBuffer`: `0–120s` delay, `180s` retention, baseline preservation, chronological sorting & per-entry `drainDue`)
- [`engine/event-detector.ts`](./engine/event-detector.ts) — Pure state diff (`EventDetector`, `computeTopicHealth`, `mapTrackStatusToFlag`, `classifyRaceControlMessage`, Fastest Lap guard & signature deduplication, rain hysteresis)
- [`engine/alert-queue.ts`](./engine/alert-queue.ts) — Priority state machine (`AlertQueue`: `P0` preemption, `>= 300ms` cooldown gap, `maxAlertQueue = 12` eviction)
- [`tests/`](./tests/) — `d0-contract.test.mjs`, `merger.test.mjs`, `delay-buffer.test.mjs`, `event-detector.test.mjs`, and `alert-queue.test.mjs`

## Prerequisites
- [Bun](https://bun.sh/) `>= 1.1`
- Local `F1 Dash` (`realtime` service on port `4000`) for live sessions, or built-in offline replay fixtures for testing.
- Local `LiveOverlay` (`http://127.0.0.1:3000`) for overlay automation.

## Commands
```powershell
bun install
bun run typecheck
bun run test
bun run probe          # Probe local F1 Dash (port 4000) without F1TV auth
bun run build-fixture  # Build 2026 SSE replay fixtures from free OpenF1 data
```

## Documentation
- [`AGENTS.md`](./AGENTS.md) — Repo hard rules & 100% Gemini model/swarm policy
- [`docs/SPEC.md`](./docs/SPEC.md) — Architecture, No-F1TV contract, `F1_Portrait_2` state mapping, API spec
- [`docs/LIVE_PROBE.md`](./docs/LIVE_PROBE.md) — Empirical No-F1TV SignalR probe report
- [`docs/PHASE_D0.md`](./docs/PHASE_D0.md) — Phase D0 deliverables & verification log
- [`docs/PHASE_D1.md`](./docs/PHASE_D1.md) — Phase D1 pure engine architecture, design rules & verification log
- [`docs/IDEA_POOL.md`](./docs/IDEA_POOL.md) — Deferred ideas (Helmet 3D bridge, 2h soak test, etc.)
