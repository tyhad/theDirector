import { afterEach, describe, expect, test } from 'bun:test'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DirectorHub } from '../server/director-hub.ts'
import { createDirectorApp, validateLanAuthConfig } from '../server/index.ts'

function tempConfigPath() {
  return join(tmpdir(), `thedirector-test-${crypto.randomUUID()}.json`)
}

async function reqJson(app, path, options = {}) {
  const { method = 'GET', body, headers = {} } = options
  const res = await app.handle(
    new Request(`http://127.0.0.1:3200${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  )
  const json = await res.json().catch(() => null)
  return { status: res.status, json }
}

describe('server/index & server/director-hub API', () => {
  /** @type {Array<() => void>} */
  const cleanups = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  function createTestContext(appOptions = {}, hubOptions = {}) {
    const cfgPath = tempConfigPath()
    const bridgeCalls = []
    let clockMs = 100_000

    const hub = new DirectorHub({
      configPath: cfgPath,
      fixturesDir: resolve(process.cwd(), 'tests/fixtures'),
      autoStartSse: false,
      now: () => clockMs,
      bridgeFetchFn: async (url, init = {}) => {
        bridgeCalls.push({
          url: String(url),
          method: init.method || 'GET',
          body: init.body ? JSON.parse(String(init.body)) : null,
        })
        if ((init.method || 'GET') === 'GET') {
          return new Response(
            JSON.stringify({ texts: { 'MID MARQUEE': { value: 'BASE TEXT' } } }),
            { status: 200 },
          )
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
      ttfFetchFn: async (url, init = {}) => {
        if ((init.method || 'GET') === 'DELETE') {
          return new Response(JSON.stringify({ ok: true, active: false }), { status: 200 })
        }
        return new Response(
          JSON.stringify({
            season: 2026,
            asOfRound: 16,
            round: 17,
            kind: 'race',
            tier: 'full',
            liveApplied: false,
            provisional: false,
            wdc: [
              {
                rank: 1,
                baseRank: 1,
                deltaRank: 0,
                driver: 'ANT',
                name: 'Kimi Antonelli',
                team: 'mercedes',
                teamName: 'Mercedes',
                points: 320,
                basePoints: 320,
                deltaPoints: 0,
                status: 'alive',
                gapToLeader: 0,
                pointsToClinch: 90,
              },
            ],
            wcc: [
              {
                rank: 1,
                baseRank: 1,
                deltaRank: 0,
                team: 'mercedes',
                name: 'Mercedes',
                points: 548,
                basePoints: 548,
                deltaPoints: 0,
                status: 'alive',
                gapToLeader: 0,
                pointsToClinch: 140,
              },
            ],
            titleSummary: {
              leader: 'ANT',
              leaderPoints: 320,
              second: 'NOR',
              secondPoints: 298,
              gap: 22,
              leaderStatus: 'alive',
              pointsToClinch: 90,
              clinchedBy: null,
              wccLeader: 'mercedes',
              wccLeaderName: 'Mercedes',
              wccGap: 61,
              wccClinchedBy: null,
            },
          }),
          { status: 200 },
        )
      },
      ...hubOptions,
    })

    cleanups.push(() => {
      hub.stop()
      try {
        unlinkSync(cfgPath)
      } catch {
        // ignore if never created
      }
    })

    const app = createDirectorApp(hub, appOptions)
    return {
      hub,
      app,
      bridgeCalls,
      getNow: () => clockMs,
      advanceMs: (delta) => {
        clockMs += delta
      },
    }
  }

  test('validateLanAuthConfig enforces >= 16-char token on non-loopback hosts', () => {
    expect(() => validateLanAuthConfig('127.0.0.1', '')).not.toThrow()
    expect(() => validateLanAuthConfig('localhost', '')).not.toThrow()
    expect(() => validateLanAuthConfig('::1', '')).not.toThrow()
    expect(() => validateLanAuthConfig('0.0.0.0', '')).toThrow(/DIRECTOR_WRITE_TOKEN/)
    expect(() => validateLanAuthConfig('0.0.0.0', 'too-short-12345')).toThrow(/DIRECTOR_WRITE_TOKEN/)
    expect(() => validateLanAuthConfig('0.0.0.0', 'valid-token-123456')).not.toThrow()
  })

  test('enforces DIRECTOR_WRITE_TOKEN on mutations while keeping GET feeds readable', async () => {
    const token = 'director-secret-token-2026'
    const { app } = createTestContext({ writeToken: token })

    const health = await reqJson(app, '/api/health')
    expect(health.status).toBe(200)
    expect(health.json.status).toBe('ok')

    const unauth = await reqJson(app, '/api/delay', {
      method: 'POST',
      body: { delaySec: 30 },
    })
    expect(unauth.status).toBe(401)

    const withSecretHeader = await reqJson(app, '/api/delay', {
      method: 'POST',
      body: { delaySec: 30 },
      headers: { 'X-Secret-Token': token },
    })
    expect(withSecretHeader.status).toBe(200)
    expect(withSecretHeader.json.delaySec).toBe(30)

    const withBearer = await reqJson(app, '/api/delay', {
      method: 'POST',
      body: { deltaSec: 5 },
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(withBearer.status).toBe(200)
    expect(withBearer.json.delaySec).toBe(35)
  })

  test('clamps delay, aligns delay to recent event, and persists config updates', async () => {
    const { app, hub, advanceMs } = createTestContext()
    await hub.init()

    const clampedHigh = await reqJson(app, '/api/delay', {
      method: 'POST',
      body: { delaySec: 999 },
    })
    expect(clampedHigh.json.delaySec).toBe(120)

    const clampedLow = await reqJson(app, '/api/delay', {
      method: 'POST',
      body: { delaySec: -20 },
    })
    expect(clampedLow.json.delaySec).toBe(0)

    // Ingest a raw TrackStatus update at t = 100_000, then advance 27.5s and align delay to it
    hub.ingestFrame(
      { offsetMs: 0, event: 'update', data: { TrackStatus: { Status: '4', Message: 'SCDeployed' } } },
      100_000,
    )
    const live = await reqJson(app, '/api/feed/live')
    const scEvent = live.json.recentEvents.find((e) => e.kind === 'TRACK_STATUS')
    expect(scEvent).toBeDefined()

    advanceMs(27_500)
    const aligned = await reqJson(app, '/api/delay', {
      method: 'POST',
      body: { alignToEventId: scEvent.id },
    })
    expect(aligned.status).toBe(200)
    expect(aligned.json.delaySec).toBe(27.5)

    // Config update clamps & preserves valid fields
    const updatedCfg = await reqJson(app, '/api/config', {
      method: 'POST',
      body: {
        alertGapMs: 50, // must clamp >= 300
        filters: { trackLimits: true },
      },
    })
    expect(updatedCfg.status).toBe(200)
    expect(updatedCfg.json.config.alertGapMs).toBe(300)
    expect(updatedCfg.json.config.filters.trackLimits).toBe(true)
    expect(updatedCfg.json.config.filters.penalties).toBe(true)
  })

  test('override FORCE CLEAR beats active SC and paused stops bridge pushes', async () => {
    const { app, bridgeCalls } = createTestContext()

    // Inject initial + SC via dev endpoint
    await reqJson(app, '/api/dev/inject', {
      method: 'POST',
      body: {
        event: 'initial',
        data: {
          SessionInfo: { Type: 'Race', Name: 'Test GP' },
          TrackStatus: { Status: '1', Message: 'AllClear' },
          RaceControlMessages: { Messages: [] },
        },
      },
    })

    const scRes = await reqJson(app, '/api/dev/inject', {
      method: 'POST',
      body: {
        event: 'update',
        data: {
          TrackStatus: { Status: '4', Message: 'SCDeployed' },
          RaceControlMessages: {
            Messages: {
              '0': {
                Utc: '2026-08-23T14:00:00Z',
                Category: 'SafetyCar',
                Message: 'SAFETY CAR DEPLOYED',
              },
            },
          },
        },
      },
    })
    expect(scRes.status).toBe(200)
    expect(scRes.json.snapshot.liveOverlayFlag).toBe('SC')

    // Master panic override FORCE CLEAR
    const clearRes = await reqJson(app, '/api/override', {
      method: 'POST',
      body: { forceClear: true },
    })
    expect(clearRes.status).toBe(200)
    expect(clearRes.json.snapshot.mode).toBe('manual')
    expect(clearRes.json.snapshot.liveOverlayFlag).toBe('NONE')
    expect(clearRes.json.snapshot.alert.state).toBe('idle')

    // Switch to paused and verify bridge receives no new pushes on injected RED
    await reqJson(app, '/api/override', { method: 'POST', body: { mode: 'paused' } })
    const countBeforePause = bridgeCalls.length
    await reqJson(app, '/api/dev/inject', {
      method: 'POST',
      body: {
        event: 'update',
        data: { TrackStatus: { Status: '5', Message: 'Red' } },
      },
    })
    expect(bridgeCalls.length).toBe(countBeforePause)
  })

  test('/api/dev/inject returns 404 in production mode unless explicitly allowed', async () => {
    const { app } = createTestContext({ isProduction: true, allowDevInject: false })
    const res = await reqJson(app, '/api/dev/inject', {
      method: 'POST',
      body: { data: { TrackStatus: { Status: '5' } } },
    })
    expect(res.status).toBe(404)
  })

  test('lists and controls offline 2026 replay fixtures cleanly', async () => {
    const { app } = createTestContext()

    const listRes = await reqJson(app, '/api/replay/fixtures')
    expect(listRes.status).toBe(200)
    expect(listRes.json.fixtures).toContain('zandvoort-2026-race.jsonl')
    expect(listRes.json.fixtures).toContain('interlagos-2026-quali.jsonl')

    // Reject path traversal
    const badStart = await reqJson(app, '/api/replay/control', {
      method: 'POST',
      body: { action: 'start', fixture: '../package.json' },
    })
    expect(badStart.status).toBe(400)

    const startRes = await reqJson(app, '/api/replay/control', {
      method: 'POST',
      body: { action: 'start', fixture: 'zandvoort-2026-race.jsonl', speed: 20 },
    })
    expect(startRes.status).toBe(200)
    expect(startRes.json.replay.active).toBe(true)
    expect(startRes.json.replay.fixtureName).toBe('zandvoort-2026-race.jsonl')

    const statusFeed = await reqJson(app, '/api/feed/status')
    expect(statusFeed.status).toBe(200)
    expect(statusFeed.json.replayActive).toBe(true)

    const stopRes = await reqJson(app, '/api/replay/control', {
      method: 'POST',
      body: { action: 'stop' },
    })
    expect(stopRes.status).toBe(200)
    expect(stopRes.json.replay.active).toBe(false)
  })

  test('supports /api/as-it-stands/refresh, /api/as-it-stands/clear, and exposes toTheFlag health', async () => {
    const { app } = createTestContext()

    const refreshRes = await reqJson(app, '/api/as-it-stands/refresh', {
      method: 'POST',
      body: {},
    })
    expect(refreshRes.status).toBe(200)
    expect(refreshRes.json.success).toBe(true)
    expect(refreshRes.json.asItStands.wdcText).toBe(' 1  ANT  320')
    expect(refreshRes.json.toTheFlag.reachable).toBe(true)

    const health = await reqJson(app, '/api/health')
    expect(health.json.toTheFlag.computeCount).toBe(1)

    const clearRes = await reqJson(app, '/api/as-it-stands/clear', {
      method: 'POST',
      body: {},
    })
    expect(clearRes.status).toBe(200)
    expect(clearRes.json.cleared).toBe(true)
  })

  test('supports POST /api/reconnect for target=all and validates invalid target', async () => {
    const { app } = createTestContext()

    const badRes = await reqJson(app, '/api/reconnect', {
      method: 'POST',
      body: { target: 'unknown' },
    })
    expect(badRes.status).toBe(400)

    const okRes = await reqJson(app, '/api/reconnect', {
      method: 'POST',
      body: { target: 'all' },
    })
    expect(okRes.status).toBe(200)
    expect(okRes.json.success).toBe(true)
    expect(okRes.json.health.liveOverlay.reachable).toBe(true)
    expect(okRes.json.health.toTheFlag.reachable).toBe(true)
  })
})
