# Idea Pool (Deferred / Out of Active Scope)

Ideas parked here intentionally so `theDirector` stays lean, fast, and focused on reliable watchalong automation.

1. **OBS WebSocket v5 Automation (`[Webcam-Race]` & Frame Borders)**
   - Connect to OBS Studio built-in WebSocket v5 (`127.0.0.1:4455`) to trigger Move Transition on nested scene `[Webcam-Race]` when `SESSION_PHASE` changes (`LIVE`: `0.5333 @ 996,40` · `PRE/POST`: `0.6000 @ 884,31` · `RED FLAG TALK`: `0.6222 @ 847,28`).
   - Switch webcam border frame `obj-webcam-frame-race-{clear,amber,red,chequered}-1920x1080.png` following Spoiler-Shield-delayed `RACE_FLAG`.

2. **External Rain Probability % Forecast (`RAIN_RISK`)**
   - Public `F1 Dash` `WeatherData.Rainfall` is binary (`"0"` / `"1"`), so `theDirector` currently outputs honest `DRY // CLEAR` or `WET // RAIN`.
   - Future enhancement: fetch real precipitation probability % from a free weather API (e.g., Open-Meteo by circuit coordinates) to populate `05% // DRY` / `85% // WET`.

3. **Phase Card `dataSlotBounds` Widgets (Section 4)**
   - `16:9` Pre-Race / Post-Race (`920×568 @ 52,310`): Starting Grid Top 20, Standings, Podium / Tebak Podium winners.
   - `16:9` Red Flag Talk (`404×568 @ 540,310`): Race Control Log / incident summary / tyre notes.
   - `9:16` All Phases (`952×420 @ 64,976`): Compact Starting Grid / Top 10 / Tebak Podium winners / countdown.

4. **Re-enable "As It Stands" (`to-the-flag`) Mid-Season**
   - Code is implemented and intact (`server/as-it-stands-bridge.ts`), currently held with `enabled: false` for early season until a LiveOverlay standings slot is created.

5. **Phase D5 — `stream-helmet-filter` 3D AR Bridge**
   - Loopback HTTP server (`127.0.0.1:3210`) in `stream-helmet-filter` (`feat/remote-trigger` branch) to auto-trigger 3D FIA props with priority `Manual ('H') > Hand Gesture > Auto-Director`.

6. **Phase D6 — 2-Hour Race Stress & Soak Suite**
   - Virtual 2-hour race stress test (`bun run test:stress`) simulating heavy `TimingData` deltas, lap-1 RC bursts, delay shifts, and SSE disconnects.

7. **FIA Broadcast Audio Chime**
   - Local `.mp3` chime played cleanly on `RED_FLAG`, `SAFETY_CAR`, or `PENALTY` alerts (no CDN).
