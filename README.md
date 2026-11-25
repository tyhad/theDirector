# `theDirector`

Standalone **Formula 1 Auto-Director** (`Bun + TypeScript + ElysiaJS`) that ingests unauthenticated public F1 live timing from `F1 Dash`, applies a server-side **Spoiler Shield** delay buffer, and automatically drives `LiveOverlay` (`F1_Portrait_2` — `FLAG`, `LIGHT`, and `MID MARQUEE`) with **0 extra OBS Browser Sources**.

## Status
- **Phase D0** *(complete)*: Repo foundation, No-F1TV live probe, contracts, and 2026 replay fixtures.
- **Phase D1** *(complete)*: Core pure engine (`engine/`: `merger`, `delay-buffer`, `event-detector`, `alert-queue`) + unit and 2026 replay tests.
- **Phase D2** *(complete)*: Elysia server (`:3200`), F1 Dash SSE client, offline replay loader, edge-triggered `LiveOverlay` driver (`FLAG`/`LIGHT`/`MID MARQUEE`), LAN write-token guard, and `dummy-race` dry-run script.
- **Phase D3** *(upcoming)*: Mobile-friendly Director Control Panel (`/`) & live rehearsal.

## Pure Engine (`engine/`), Server (`server/`) & Tests
- [`engine/`](./engine/) — Pure TypeScript core (`types.ts`, `merger.ts`, `delay-buffer.ts`, `event-detector.ts`, `alert-queue.ts`)
- [`server/config-store.ts`](./server/config-store.ts) — Atomic `director-config.json` persistence & validation
- [`server/sse-client.ts`](./server/sse-client.ts) — F1 Dash SSE consumer with exponential reconnect backoff & watchdog
- [`server/replay-loader.ts`](./server/replay-loader.ts) — Offline 2026 JSONL replay player (`0.5x–500x`, pause/resume/stop)
- [`server/liveoverlay-bridge.ts`](./server/liveoverlay-bridge.ts) — Edge-triggered HTTP driver for `LiveOverlay` `F1_Portrait_2` (`FLAG`, `LIGHT`, `MID MARQUEE` save-and-restore)
- [`server/director-hub.ts`](./server/director-hub.ts) & [`server/index.ts`](./server/index.ts) — Central orchestrator, Master Override (`auto`/`paused`/`manual`/`forceClear`), Spoiler Shield alignment, and Elysia API
- [`tests/`](./tests/) — `d0-contract`, `merger`, `delay-buffer`, `event-detector`, `alert-queue`, `sse-client`, `liveoverlay-bridge`, and `api` test suites

## Prerequisites
- [Bun](https://bun.sh/) `>= 1.1`
- Local `F1 Dash` (`realtime` service on port `4000`) for live sessions, or built-in offline replay fixtures for testing.
- Local `LiveOverlay` (`http://127.0.0.1:3000`) for overlay automation.

## Commands
```powershell
bun install
bun run dev            # Start theDirector API server in watch mode (127.0.0.1:3200)
bun run start          # Start theDirector API server
bun run dummy-race     # Run 12-step synthetic race against /api/dev/inject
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
- [`docs/PHASE_D2.md`](./docs/PHASE_D2.md) — Phase D2 server, SSE client, replay loader & `LiveOverlay` bridge log
- [`docs/IDEA_POOL.md`](./docs/IDEA_POOL.md) — Deferred ideas (Helmet 3D bridge, 2h soak test, etc.)
