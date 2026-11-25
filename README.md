# `theDirector`

Standalone **Formula 1 Auto-Director** (`Bun + TypeScript + ElysiaJS`) that ingests unauthenticated public F1 live timing from `F1 Dash`, applies a server-side **Spoiler Shield** delay buffer, and automatically drives `LiveOverlay` (`F1_Portrait_2` — `FLAG`, `LIGHT`, and `MID MARQUEE`) with **0 extra OBS Browser Sources**.

## Status
- **Phase D0** *(in progress)*: Repo foundation, No-F1TV live probe, contracts, and 2026 replay fixtures.
- **Phase D1**: Core pure engine (`merger`, `delay-buffer`, `event-detector`, `alert-queue`).
- **Phase D2**: Elysia server, SSE client, replay loader, `LiveOverlay` edge-triggered driver.
- **Phase D3**: Mobile-friendly Director Control Panel (`/`) & live rehearsal.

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
- [`docs/IDEA_POOL.md`](./docs/IDEA_POOL.md) — Deferred ideas (Helmet 3D bridge, 2h soak test, etc.)
