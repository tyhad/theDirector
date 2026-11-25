# AGENTS.md — `theDirector`

## What this is
`theDirector` is a standalone, local-first Formula 1 **Auto-Director** (`Bun + TypeScript + Elysia`). It ingests unauthenticated public F1 live timing from a local `F1 Dash` SSE stream (`127.0.0.1:4000`), applies a server-side **Spoiler Shield** delay buffer, detects track/race-control/lap/weather events, and automatically drives `LiveOverlay` (`127.0.0.1:3000`, scene `F1_Portrait_2`) via its existing HTTP Control State API — **with 0 extra OBS Browser Sources** for MVP.

---

## Hard Rules (Non-Negotiable)

1. **Sibling Repo Git Hygiene**:
   - **NEVER** edit or commit on branch `main` of any sibling repository (`LiveOverlay`, `F1 Dash`, `FastF1`, `F1GStats`, `to-the-flag`, `stream-helmet-filter`).
   - If a future feature ever requires touching a sibling repo, **stop**, ask the owner for approval, and create a dedicated `feat/<name>` branch first.
2. **Strict No-F1TV-Auth Contract**:
   - **NEVER** depend on paywalled / F1TV-authenticated topics (`CarData.z`, `Position.z`, `TeamRadio` MP3 `/static/`, `ChampionshipPrediction`, or OpenF1 paid live tier).
   - Core features must run on public topics (`TrackStatus`, `RaceControlMessages`, `SessionStatus`, `SessionInfo`, `LapCount`, `WeatherData`, `ExtrapolatedClock`, `DriverList`).
   - Optional guarded topics (`TimingData`, `TimingAppData`, `TimingStats`, `TopThree`) must degrade gracefully when absent, empty, or `Withheld: true`.
3. **Pure Engine Separation (`engine/`)**:
   - Everything in `engine/` must be pure TypeScript: plain data in, plain data out.
   - **Forbidden in `engine/`**: `elysia`, DOM globals, `node:fs`, `fetch`, `setTimeout`, or direct `Date.now()` calls. Time must be passed via an injectable clock so all unit tests run deterministically in milliseconds.
4. **Server = Single Source of Truth**:
   - The Spoiler Shield delay buffer and Priority Alert Queue live exclusively on the server (`theDirector`).
   - Pushes to `LiveOverlay` must be **edge-triggered** (only on state transitions / new alerts / idle restore) — never spam `POST` on a polling timer or clobber manual user overrides.
5. **Security & Anti-XSS**:
   - All external strings (Race Control messages, driver names, session names) must be rendered with `textContent` — **never `innerHTML`**.
   - Default `HOST` is `127.0.0.1`. When `HOST` is non-loopback (LAN mode, e.g. `0.0.0.0`), `DIRECTOR_WRITE_TOKEN` (minimum 16 characters) is mandatory for all `POST/PUT/PATCH/DELETE` mutations.
6. **Scope Discipline & Idea Pool**:
   - Work one phase at a time in order (`D0 -> D1 -> D2 -> D3`).
   - Any idea outside the active phase goes into `docs/IDEA_POOL.md`, never into unrequested code.
7. **Mandatory Phase Exit Gates**:
   - `bun run typecheck` (`tsc --noEmit`) exits `0`.
   - `bun run test` passes 100%.
   - `CHANGELOG.md`, `README.md`, and `docs/PHASE_Dx.md` are updated in the same phase.
   - For visual/overlay or live-control UI changes, explicitly state what was verified automatically vs manually in a real browser/OBS.

---

## 100% Gemini Model Routing & Swarm Policy

> **Quota Rule:** Claude and GPT quotas are exhausted. **All planning, coding, testing, review, and docs run 100% on the Gemini family.**

### Model Profiles & Roles

| Model | Pool | Role in `theDirector` |
|---|---|---|
| **Gemini 4 Neon** (`High` / `XHigh`) | Daily | **Swarm Coordinator**, frozen contracts (`engine/types.ts`, `docs/SPEC.md`), complex stateful logic (`delay-buffer.ts`, `event-detector.ts`, `director-hub.ts`) |
| **Gemini 4 Hydrogen** (`Medium` / `High`) | Daily | **Primary Implementer (~50% workload)**: routine modules (`merger.ts`, `alert-queue.ts`, `sse-client.ts`, `replay-loader.ts`, `liveoverlay-bridge.ts`, Control UI, unit tests) |
| **Gemini 4 Carbon** (`Medium` / `High`) | Pro/Tiered | **Gate Reviewer & Final Escalation** (fresh-context review of diff + test output + DoD). *Fallback if unavailable/limited: fresh-context `Gemini 4 Neon (XHigh)` or `Gemini 4 Argon (High)`* |
| **Gemini 4 Argon** (`Medium` / `High`) | Weekly | **Cross-variant Reviewer** + **primary fallback** if daily Neon/Hydrogen pool runs low |
| **Gemini 3.8 Flash** (`Low` / `Medium`) | Daily | Docs (`README.md`, `CHANGELOG.md`, `docs/`), small CLI scripts (`dummy-race.mjs`), fixture summaries |

### Escalation & Review Rules
1. **2-Strike Escalation Ladder**: After 2 failed attempts at the same DoD, escalate one step:
   `Gemini 3.8 Flash` -> `Gemini 4 Hydrogen (High)` -> `Gemini 4 Neon (High/XHigh)` -> `Gemini 4 Carbon (High)` (or `Gemini 4 Argon (High)`).
2. **Fresh-Context Reviewer**: The reviewer must be a separate agent/worker with no implementation history, receiving only `git diff` + test output + phase DoD.
3. **Swarm (`/teamwork`) File Ownership**:
   - **Phase D1 (`engine/`)**:
     - Coordinator (`Neon High`) locks `engine/types.ts` first, then spawns:
     - `worker-merger-queue` (`Hydrogen High`, fallback `Neon Medium`): `engine/merger.ts`, `engine/alert-queue.ts`, `tests/merger.test.mjs`, `tests/alert-queue.test.mjs`
     - `worker-delay` (`Neon High`, fallback `Argon High`): `engine/delay-buffer.ts`, `tests/delay-buffer.test.mjs`
     - `worker-detector` (`Neon High`, fallback `Argon High`): `engine/event-detector.ts`, `tests/event-detector.test.mjs`
     - `reviewer-d1` (`Carbon High` or fresh `Neon XHigh`, fallback `Argon High`)
   - **Phase D2 (`server/` + `scripts/`)**:
     - `worker-sse-replay` (`Hydrogen High`, fallback `Neon Medium`): `server/sse-client.ts`, `server/replay-loader.ts`, `tests/sse-client.test.mjs`
     - `worker-liveoverlay-driver` (`Hydrogen High`, fallback `Neon Medium`): `server/config-store.ts`, `server/liveoverlay-bridge.ts`, `tests/liveoverlay-bridge.test.mjs`
     - `worker-hub-api` (`Neon High`, fallback `Argon High`): `server/director-hub.ts`, `server/index.ts`, `tests/api.test.mjs`
     - `worker-dummy` (`3.8 Flash Medium`, fallback `Hydrogen Low`): `scripts/dummy-race.mjs`
     - `reviewer-d2` (`Carbon High` or fresh `Neon XHigh`, fallback `Argon High`)
   - **Phase D3 (`public/` + final docs)**:
     - `worker-control-ui` (`Hydrogen High`, fallback `Neon Medium`): `public/control.html`, `public/f1-live-format.js`, `tests/f1-live-format.test.mjs`
     - `worker-docs` (`3.8 Flash Medium`, fallback `Hydrogen Low`): `README.md`, `CHANGELOG.md`, `docs/PHASE_D3.md`
     - `reviewer-final` (`Carbon High` or fresh `Neon XHigh`, fallback `Argon High`)
