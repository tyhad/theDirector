# Phase D0 — Repo Setup, No-F1TV Probe & 2026 Replay Fixtures

## Objectives
1. Initialize standalone repository `C:\Users\Setyo\Python\theDirector` (`main` branch) without modifying any sibling repository.
2. Freeze core contracts in `engine/types.ts`, `AGENTS.md`, `docs/SPEC.md`, and `docs/IDEA_POOL.md`.
3. Empirically probe `F1 Dash` (`realtime.exe`) without any F1TV login/token and record findings in `docs/LIVE_PROBE.md`.
4. Build offline 2026 replay fixtures (`tests/fixtures/*.jsonl`) from free cached OpenF1 historical data.
5. Pass `bun run typecheck` and `tests/d0-contract.test.mjs`.

## Deliverables
- [x] `package.json`, `tsconfig.json`, `.gitignore`, `.env.example`
- [x] `engine/types.ts`
- [x] `AGENTS.md`, `docs/SPEC.md`, `docs/IDEA_POOL.md`, `README.md`, `CHANGELOG.md`
- [x] `scripts/probe-f1-dash.mjs` + `docs/LIVE_PROBE.md`
- [x] `scripts/build-fixture.mjs` + `tests/fixtures/zandvoort-2026-race.jsonl` (746 frames, 171.6 KB) + `tests/fixtures/interlagos-2026-quali.jsonl` (376 frames, 206.2 KB)
- [x] `tests/d0-contract.test.mjs`

## Verification Log
- **Live Probe (`F1 Dash` `realtime.exe`, no F1TV auth)**: `200 OK`, 14 top-level keys; all 8 Core Public topics `present`, `TimingData`/`TimingAppData`/`TimingStats` `present`, `CarData.z`/`Position.z`/`ChampionshipPrediction` `missing`. Recorded in `docs/LIVE_PROBE.md`.
- **Tests & Typecheck**: `bun run test` (`tsc --noEmit` + `bun test`).
- **Sibling Repos**: Verified `LiveOverlay` and `F1 Dash` have zero unintended changes; port `4000` is closed.
