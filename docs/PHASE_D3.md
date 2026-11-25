# Phase D3 — Director Control Panel UI (`/`) & Final Documentation

## Objectives
1. Build a clean, offline-ready, mobile-friendly Control Panel at `http://127.0.0.1:3200` using the dark-slate timing-tower design tokens (`#14161a` / `#1e2124` / `#282c30`, sage accent `#7b8472`, semantic F1 timing colors).
2. Expose live watchalong controls: Master Switch (`AUTO / PAUSE / FORCE CLEAR`), Spoiler Shield slider + presets + nudge + 1-tap `Sync`, Manual Backup `FLAG`/`LIGHT`, Recent Events, Offline 2026 Replay Player, Topic Health (No-F1TV), and Settings (Filters, `LiveOverlay` mapping, LAN Write Token).
3. Enforce strict anti-XSS (`textContent` only, zero `innerHTML`) and zero external CDN requests.
4. Finalize `README.md` (with Live Watchalong SOP) and `CHANGELOG.md` (`v0.1.0`).

## Deliverables
- [x] `public/f1-live-format.js` — Shared pure formatting helpers
- [x] `public/styles.css` — Self-contained dark-slate responsive CSS (zero CDN)
- [x] `public/control.html` & `public/control.js` — Mobile-first Control Panel with `sessionStorage` LAN token flow
- [x] `server/index.ts` — Serves `/` and static assets from `public/` (`no-cache`)
- [x] `tests/f1-live-format.test.mjs` — Formatter unit tests, anti-XSS/zero-CDN static audit, and static route tests
- [x] Finalized `README.md` & `CHANGELOG.md` (`0.1.0`)

## Verification Notes (Automated vs Manual)
- **Verified automatically**:
  - `bun run typecheck` (`tsc --noEmit`) — `0` errors.
  - `bun run test` — All unit, SSE, LiveOverlay bridge, API, 2026 fixture replay, formatter, anti-XSS, and static serving tests pass.
- **For manual verification in browser + OBS**:
  1. Start `LiveOverlay` (`:3000`, open `F1_Portrait_2` in OBS).
  2. Start `theDirector` (`bun run dev`) and open `http://127.0.0.1:3200` (or `http://<LAN-IP>:3200` on phone with `HOST=0.0.0.0` + `DIRECTOR_WRITE_TOKEN`).
  3. Pick `zandvoort-2026-race.jsonl` in **Offline 2026 Replay** (`5×` or `10×`) and click **Start Replay** — confirm `F1_Portrait_2` animates `FLAG` (`YELLOW`, `doubleYELLOW`, `VSC`, `GREEN -> NONE`, `Chequered Flag`) and `MID MARQUEE` automatically, and verify **FORCE CLEAR** immediately resets `FLAG=NONE`, `LIGHT=OFF`, and restores `MID MARQUEE`.
