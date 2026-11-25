# Idea Pool (Deferred / Out of MVP Scope)

Ideas parked here intentionally so `theDirector` MVP (Phases D0–D3) stays lean, fast, and focused on replacing manual `F1_Portrait_2` clicks.

1. **Phase D5 — `stream-helmet-filter` 3D AR Bridge**
   - Loopback HTTP server (`127.0.0.1:3210`, stdlib `ThreadingHTTPServer` + non-blocking `queue.Queue`) in `stream-helmet-filter` (`feat/remote-trigger` branch).
   - Auto-trigger 3D FIA props (Safety Car, Red Flag, `+5s` board) with strict priority: `Manual Keyboard ('H') > Hand Gesture > Auto-Director`.
   - Requires 60 FPS soak verification (`< 16.6 ms` frame budget, 0% dropped frames).

2. **Phase D6 — 2-Hour Race Stress & Soak Suite**
   - Virtual 2-hour race stress test (`bun run test:stress`) simulating thousands of `TimingData` deltas, lap-1 `RaceControlMessages` bursts, 10x delay slider shifts, and 5x SSE disconnects.

3. **Optional Standalone `/overlay/alert` FIA Pop-up Card**
   - Dedicated transparent OBS Browser Source (`overlay-alert.html`) for broadcast-style FIA Stewards / Fastest Lap pop-up cards if ever needed alongside `F1_Portrait_2`.

4. **FIA Broadcast Audio Chime**
   - Local `.mp3` chime played cleanly on `RED_FLAG`, `SAFETY_CAR`, or `PENALTY` alerts (no CDN).

5. **Live "As It Stands" WDC/WCC Integration (`to-the-flag`)**
   - Stream live `TimingData` provisional order into `to-the-flag` to show live projected championship standings without needing paywalled `ChampionshipPrediction`.

6. **OBS WebSocket Auto Scene-Switch**
   - Automatically switch OBS scenes on `Red Flag` or `SessionStatus: Finished`.

7. **`ExtrapolatedClock` -> `LiveOverlay` Timer Sync**
   - Optional sync between F1 session countdown (`ExtrapolatedClock`) and `LiveOverlay` `Timer` control group.
