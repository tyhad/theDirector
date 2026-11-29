# Phase L — Live "As It Stands" WDC/WCC Integration

## Overview

Phase L connects live, unauthenticated F1 timing from `F1 Dash` through `theDirector`'s Spoiler Shield delay buffer into `to-the-flag`'s pure FIA championship engine, and pushes cleanly aligned Top-10 WDC & WCC tables straight to `LiveOverlay` (`F1_Portrait_2`) — with **zero F1TV authentication**, **zero SQLite writes**, and **zero edits to `LiveOverlay`**.

## End-to-End Pipeline

```text
F1 Dash (:4000 /api/realtime)
  -> theDirector Merger + DelayBuffer (Spoiler Shield)
  -> engine/live-order.ts (extract Top 10 Race / Top 8 Sprint + DNF "out", guard TimingData.Withheld)
  -> server/as-it-stands-bridge.ts (throttle >= 5s, dedupe on orderHash + tier)
  -> POST to-the-flag (:3100/api/live/state)  [100% in-memory, never writes SQLite]
       ├─ returns live WDC/WCC rows + deltaRank + deltaPoints + titleSummary
       └─ powers to-the-flag Web UI "● Live" toggle (GET /api/live/state every 2s)
  -> engine/live-order.ts formatLiveWdcText / formatLiveWccText / formatLiveTitleText
  -> POST LiveOverlay (:3000/api/control-state/texts/:name/set)
       ├─ LIVE WDC   (Top 10 aligned monospace with (+pts) and ▲/▼/—)
       ├─ LIVE WCC   (Top 10 aligned monospace with 3-letter team codes)
       └─ LIVE TITLE (optional 1-line summary / clinch pace banner)
```

## LiveOverlay Text Format

Live Race/Sprint (with points delta and rank arrows):

```text
 1  ANT  345 (+25)  —
 2  NOR  316 (+18) ▲1
 3  VER  309 (+15) ▼1
10  ALO   42 ( +1)  —
```

Baseline (outside Race/Sprint — Practice, Qualifying, or pre-race):

```text
 1  ANT  320
 2  NOR  298
```

## LiveOverlay Scene Setup (No Code Edits Required)

In `LiveOverlay` (`http://127.0.0.1:3000`), add Text items in your scene bound to control text groups:

- `LIVE WDC` — Top 10 Drivers Championship (use a monospace/tabular font so columns align cleanly).
- `LIVE WCC` — Top 10 Constructors Championship.
- `LIVE TITLE` *(optional)* — Enable `Push LIVE TITLE` in `theDirector` Settings if you want the 1-line leader/clinch banner.

## Configuration

Environment variables (`.env`):

- `TO_THE_FLAG_URL=http://127.0.0.1:3100`
- `TTF_WRITE_TOKEN=` *(optional; sent as `Authorization: Bearer <token>` if `to-the-flag` requires a write token)*

API endpoints added to `theDirector`:

- `POST /api/as-it-stands/refresh` — Force immediate recompute & push to `LiveOverlay`.
- `POST /api/as-it-stands/clear` — Clear in-memory live state in `to-the-flag` (`DELETE /api/live/state`).

## Verification

- **Automated**:
  - `bun run typecheck` (`tsc --noEmit`) passes with exit code `0`.
  - `bun run test` passes `77/77` tests across 11 files, covering `engine/live-order.ts` purity & 2026 fixture replay (`tests/live-order.test.mjs`), `AsItStandsBridge` throttling/dedup/fail-silent/withheld-freeze (`tests/as-it-stands-bridge.test.mjs`), `LiveOverlayBridge.pushTexts` edge-triggering (`tests/liveoverlay-bridge.test.mjs`), Control Panel formatter & anti-XSS invariants (`tests/f1-live-format.test.mjs`), and API endpoints (`tests/api.test.mjs`).
- **Manual (Browser / Live Watchalong)**:
  - Verified during real usage with no issues across the Control Panel (including the collapsed **Offline 2026 Replay** under the **Dev** drawer), `to-the-flag`, and `LiveOverlay` (`F1_Portrait_2`).
