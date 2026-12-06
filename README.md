# `theDirector`

Standalone **Formula 1 Auto-Director** (`Bun + TypeScript + ElysiaJS`) that ingests unauthenticated public F1 live timing from `F1 Dash`, applies a server-side **Spoiler Shield** delay buffer, and automatically drives `LiveOverlay` (`F1_Portrait_2` — `FLAG`, `LIGHT`, and `MID MARQUEE`) with **0 extra OBS Browser Sources**.

## Status — `v0.2.2` (MVP + Phase L + Tebak Podium + Stability)
- **Phase D0** *(complete)*: Repo foundation, No-F1TV live probe, contracts, and 2026 replay fixtures.
- **Phase D1** *(complete)*: Core pure engine (`engine/`: `merger`, `delay-buffer`, `event-detector`, `alert-queue`) + unit and 2026 replay tests.
- **Phase D2** *(complete)*: Elysia server (`:3200`), F1 Dash SSE client, offline replay loader, edge-triggered `LiveOverlay` driver (`FLAG`/`LIGHT`/`MID MARQUEE`), LAN write-token guard, and `dummy-race` dry-run script.
- **Phase D3** *(complete)*: Mobile-friendly offline Director Control Panel (`/`) with Spoiler Shield sync, Master Switch (`AUTO / PAUSE / FORCE CLEAR`), Topic Health monitor, Manual Backup, and 2026 Replay Player.
- **Phase L** *(complete)*: Live **"As It Stands"** WDC/WCC integration — feeds Spoiler-Shield-delayed running order into `to-the-flag` (`:3100`, 100% in-memory) and pushes aligned Top-10 `LIVE WDC`, `LIVE WCC`, and optional `LIVE TITLE` text groups to `LiveOverlay` (`F1_Portrait_2`) with zero F1TV auth.
- **Tebak Podium F1 & Reliability** *(complete)*: Pure No-F1TV auto-lifecycle (`engine/podium-lifecycle.ts`, `server/podium-bridge.ts`: H-5m `open` → `lock` → `resolve`), 10s downstream health probes + auto-resync, 1-click **`↻ Reconnect`** (`POST /api/reconnect`), `F1 Dash: Stale` detection, and auto-pruning daily logs (`logs/director-YYYY-MM-DD.log`, 14-day retention, 2MB/day cap).

---

## Live Watchalong SOP (Startup Order)

1. **Start `F1 Dash`** (`realtime` on `http://127.0.0.1:4000`, no F1TV login needed).
2. **Start `LiveOverlay`** (`http://127.0.0.1:3000`, scene `F1_Portrait_2` loaded in OBS).
3. *(Optional, for Live WDC/WCC)* **Start `to-the-flag`** (`http://127.0.0.1:3100`; configure `TO_THE_FLAG_URL` and optional `TTF_WRITE_TOKEN` in `.env` — see [`docs/PHASE_L.md`](./docs/PHASE_L.md)).
4. **Start `theDirector`**:
   ```powershell
   bun run start
   ```
5. **Open Director Control Panel**:
   - Local desktop: `http://127.0.0.1:3200`
   - Phone on Wi-Fi/LAN: set `HOST=0.0.0.0` and `DIRECTOR_WRITE_TOKEN=<16+ chars>` in `.env`, then open `http://<PC-IP>:3200` on your phone.
6. **Calibrate Spoiler Shield (once per race)**:
   - When you see a Yellow Flag / SC / Lap change on your TV broadcast, tap **Sync ke Event Terakhir** (or tap **Sync** on that row in *Recent Events*) to lock `delaySec` accurately so overlays never spoil your viewers.
7. **Emergency Fallback**:
   - Tap **FORCE CLEAR** anytime to immediately push `FLAG=NONE`, `LIGHT=OFF`, and restore `MID MARQUEE`.

---

## Testing Without a Live Race

- **Option A — 2026 Real Replay Fixtures (recommended)**:
  1. Start `LiveOverlay` (`:3000`) and `theDirector` (`bun run dev`).
  2. Open `http://127.0.0.1:3200` -> expand **Dev** drawer -> **Offline 2026 Replay** -> select `zandvoort-2026-race.jsonl` or `interlagos-2026-quali.jsonl` -> pick `5×` or `10×` -> **Start Replay**.
- **Option B — 12-Step Synthetic Dry-Run**:
  ```powershell
  bun run dummy-race
  ```

---

## Commands
```powershell
bun install
bun run dev            # Start theDirector in watch mode (127.0.0.1:3200)
bun run start          # Start theDirector server
bun run dummy-race     # Run 12-step synthetic race against /api/dev/inject
bun run typecheck      # Strict TypeScript check (tsc --noEmit)
bun run test           # Typecheck + full Bun test suite
bun run probe          # Probe local F1 Dash (port 4000) without F1TV auth
bun run build-fixture  # Build 2026 SSE replay fixtures from free OpenF1 data
```

## Architecture & Documentation
- [`engine/`](./engine/) — Pure TypeScript core (`types.ts`, `merger.ts`, `delay-buffer.ts`, `event-detector.ts`, `alert-queue.ts`, `live-order.ts`, `podium-lifecycle.ts`)
- [`server/`](./server/) — `config-store.ts`, `sse-client.ts`, `replay-loader.ts`, `liveoverlay-bridge.ts`, `as-it-stands-bridge.ts`, `podium-bridge.ts`, `error-log.ts`, `director-hub.ts`, `index.ts`
- [`public/`](./public/) — `control.html`, `control.js`, `f1-live-format.js`, `styles.css` (zero CDN, strict `textContent`)
- [`AGENTS.md`](./AGENTS.md) — Repo hard rules & 100% Gemini model/swarm policy
- [`docs/SPEC.md`](./docs/SPEC.md) — Architecture, No-F1TV contract, `F1_Portrait_2` state mapping, API spec
- [`docs/LIVE_PROBE.md`](./docs/LIVE_PROBE.md) — Empirical No-F1TV SignalR probe report
- [`docs/PHASE_D0.md`](./docs/PHASE_D0.md) · [`docs/PHASE_D1.md`](./docs/PHASE_D1.md) · [`docs/PHASE_D2.md`](./docs/PHASE_D2.md) · [`docs/PHASE_D3.md`](./docs/PHASE_D3.md) · [`docs/PHASE_L.md`](./docs/PHASE_L.md)
- [`docs/IDEA_POOL.md`](./docs/IDEA_POOL.md) — Deferred ideas (Helmet 3D bridge, 2h soak test, etc.)
