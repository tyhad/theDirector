# Phase D2 — Elysia Server, SSE Client, Replay Loader & `LiveOverlay` Driver

## Objectives
1. Implement the `theDirector` Bun + ElysiaJS server (`port 3200`) integrating all Phase D1 pure `engine/` modules.
2. Connect to `F1 Dash` (`127.0.0.1:4000/api/realtime` SSE) with exponential reconnect backoff and malformed-line resilience.
3. Provide an offline Replay Loader (`tests/fixtures/*.jsonl`) with speed/pause/resume/stop controls.
4. Implement an edge-triggered `LiveOverlayBridge` driving `F1_Portrait_2` (`FLAG`, `LIGHT`, `MID MARQUEE` save-and-restore) via `LiveOverlay`'s existing `/api/control-state/*` endpoints (**0 changes to `LiveOverlay`**).
5. Enforce LAN security (`DIRECTOR_WRITE_TOKEN` >= 16 chars on non-loopback `HOST`, `404` on `/api/dev/inject` in production).

## Deliverables
- [x] `server/config-store.ts` + `director-config.example.json`
- [x] `server/sse-client.ts`
- [x] `server/replay-loader.ts`
- [x] `server/liveoverlay-bridge.ts`
- [x] `server/director-hub.ts`
- [x] `server/index.ts` (HTTP API routes per `docs/SPEC.md` §5)
- [x] `scripts/dummy-race.mjs` (`bun run dummy-race`)
- [x] `tests/sse-client.test.mjs`, `tests/liveoverlay-bridge.test.mjs`, `tests/api.test.mjs`

## API Endpoints
- `GET /api/health`
- `GET /api/feed/live`
- `GET /api/feed/status`
- `GET /api/feed/alert`
- `GET /api/config` & `POST /api/config`
- `POST /api/delay` (`delaySec`, `deltaSec`, `alignToEventId`)
- `POST /api/override` (`mode`, `forcedFlag`, `forcedLight`, `forceClear`)
- `GET /api/replay/fixtures` & `POST /api/replay/control`
- `POST /api/dev/inject` (dev-only)

## Verification
- Automated: `bun run test` (`tsc --noEmit` + all Bun unit/integration tests across D0, D1, and D2).
- Manual browser/OBS live control UI will be added in **Phase D3** (`public/control.html`); dry-run automation can already be tested against `LiveOverlay` using `bun run dev` + `bun run dummy-race`.
