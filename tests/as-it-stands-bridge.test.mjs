import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DEFAULT_DIRECTOR_CONFIG } from '../engine/types.ts'
import { AsItStandsBridge } from '../server/as-it-stands-bridge.ts'
import { DirectorHub } from '../server/director-hub.ts'

function sampleTtfResponse(overrides = {}) {
  return {
    season: 2026,
    asOfRound: 16,
    round: 17,
    kind: 'race',
    tier: 'full',
    liveApplied: true,
    provisional: false,
    lap: 35,
    totalLaps: 57,
    sessionName: 'Dutch Grand Prix — Race',
    updatedAt: '2026-08-23T14:30:00Z',
    wdc: [
      {
        rank: 1,
        baseRank: 1,
        deltaRank: 0,
        driver: 'ANT',
        name: 'Kimi Antonelli',
        team: 'mercedes',
        teamName: 'Mercedes',
        points: 345,
        basePoints: 320,
        deltaPoints: 25,
        status: 'alive',
        gapToLeader: 0,
        pointsToClinch: 71,
      },
      {
        rank: 2,
        baseRank: 3,
        deltaRank: 1,
        driver: 'NOR',
        name: 'Lando Norris',
        team: 'mclaren',
        teamName: 'McLaren',
        points: 316,
        basePoints: 298,
        deltaPoints: 18,
        status: 'alive',
        gapToLeader: 29,
        pointsToClinch: null,
      },
    ],
    wcc: [
      {
        rank: 1,
        baseRank: 1,
        deltaRank: 0,
        team: 'mercedes',
        name: 'Mercedes',
        points: 581,
        basePoints: 548,
        deltaPoints: 33,
        status: 'alive',
        gapToLeader: 0,
        pointsToClinch: 110,
      },
    ],
    titleSummary: {
      leader: 'ANT',
      leaderPoints: 345,
      second: 'NOR',
      secondPoints: 316,
      gap: 29,
      leaderStatus: 'alive',
      pointsToClinch: 71,
      clinchedBy: null,
      wccLeader: 'mercedes',
      wccLeaderName: 'Mercedes',
      wccGap: 69,
      wccClinchedBy: null,
    },
    ...overrides,
  }
}

function sampleRaceState(order = { '12': '1', '1': '2' }, extra = {}) {
  const lines = {}
  for (const [num, pos] of Object.entries(order)) {
    lines[num] = { Position: pos }
  }
  return {
    SessionInfo: { Type: 'Race', Name: 'Race', Meeting: { Name: 'Dutch Grand Prix' } },
    SessionStatus: { Status: 'Started' },
    LapCount: { CurrentLap: 35, TotalLaps: 57 },
    DriverList: { '12': { Tla: 'ANT' }, '1': { Tla: 'NOR' } },
    TimingData: { Lines: lines },
    ...extra,
  }
}

const ENABLED_CONFIG = {
  ...DEFAULT_DIRECTOR_CONFIG,
  asItStands: {
    ...DEFAULT_DIRECTOR_CONFIG.asItStands,
    enabled: true,
  },
}

describe('server/as-it-stands-bridge (to-the-flag -> LiveOverlay)', () => {
  test('throttles, deduplicates by orderHash+tier, sends Bearer token, and freezes on TimingData.Withheld', async () => {
    const calls = []
    const snapshots = []

    const bridge = new AsItStandsBridge({
      baseUrl: 'http://127.0.0.1:3100',
      writeToken: 'ttf-secret-2026',
      fetchFn: async (url, init = {}) => {
        calls.push({
          url: String(url),
          method: init.method || 'GET',
          headers: init.headers || {},
          body: init.body ? JSON.parse(String(init.body)) : null,
        })
        return new Response(JSON.stringify(sampleTtfResponse()), { status: 200 })
      },
      onSnapshot: (snap) => {
        snapshots.push(snap)
      },
    })

    // First compute succeeds
    const s1 = await bridge.processState(sampleRaceState(), 10_000, ENABLED_CONFIG)
    expect(s1).not.toBeNull()
    expect(calls.length).toBe(1)
    expect(calls[0].url).toBe('http://127.0.0.1:3100/api/live/state')
    expect(calls[0].headers['Authorization']).toBe('Bearer ttf-secret-2026')
    expect(calls[0].body.fixed).toEqual({ ANT: 1, NOR: 2 })
    expect(s1.wdcText).toContain(' 1  ANT  320  345  +25')
    expect(s1.wdcText).toContain(' 2  NOR  298  316  +18')
    expect(s1.wccText).toBe(' 1  MER  548  581  +33')
    expect(s1.wdcTitleText).toBe('LIVE AS IT STANDS · LAP 35 / 57')
    expect(s1.wccTitleText).toBe('CONSTRUCTORS CHAMPIONSHIP · LIVE')
    expect(snapshots.length).toBe(1)

    // Identical order + lap after 10s -> deduplicated (0 extra calls)
    await bridge.processState(sampleRaceState(), 20_000, ENABLED_CONFIG)
    expect(calls.length).toBe(1)

    // Changed order within minIntervalMs (5000ms) -> throttled (0 extra calls)
    await bridge.processState(sampleRaceState({ '1': '1', '12': '2' }), 12_000, ENABLED_CONFIG)
    expect(calls.length).toBe(1)

    // Changed order after minIntervalMs -> triggers compute
    await bridge.processState(sampleRaceState({ '1': '1', '12': '2' }), 16_000, ENABLED_CONFIG)
    expect(calls.length).toBe(2)
    expect(calls[1].body.fixed).toEqual({ NOR: 1, ANT: 2 })

    // TimingData.Withheld === true -> freezes last snapshot without calling to-the-flag
    const frozen = await bridge.processState(
      sampleRaceState({ '1': '1' }, { TimingData: { Withheld: true, Lines: {} } }),
      30_000,
      ENABLED_CONFIG,
    )
    expect(calls.length).toBe(2)
    expect(frozen.withheld).toBe(true)
    expect(frozen.wdcText).toContain(' 1  ANT  320  345  +25')
    expect(bridge.getStatus().withheld).toBe(true)

    // clearRemote sends DELETE and clears snapshot
    const cleared = await bridge.clearRemote()
    expect(cleared).toBe(true)
    expect(calls.length).toBe(3)
    expect(calls[2].method).toBe('DELETE')
    expect(bridge.getSnapshot()).toBeNull()
  })

  test('fails silently when to-the-flag is offline or returns 401', async () => {
    let mode = 'offline'
    const bridge = new AsItStandsBridge({
      baseUrl: 'http://127.0.0.1:3100',
      fetchFn: async () => {
        if (mode === 'offline') throw new Error('ECONNREFUSED')
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })
      },
    })

    const r1 = await bridge.processState(sampleRaceState(), 10_000, ENABLED_CONFIG)
    expect(r1).toBeNull()
    expect(bridge.getStatus().reachable).toBe(false)
    expect(bridge.getStatus().lastError).toContain('ECONNREFUSED')

    mode = 'auth'
    const r2 = await bridge.processState(sampleRaceState(), 20_000, ENABLED_CONFIG)
    expect(r2).toBeNull()
    expect(bridge.getStatus().reachable).toBe(false)
    expect(bridge.getStatus().lastError).toContain('HTTP 401')
  })

  test('DirectorHub wires delayed state -> to-the-flag -> LiveOverlay LIVE WDC, LIVE WCC, and optional LIVE TITLE', async () => {
    const loCalls = []
    const ttfCalls = []
    let clockMs = 100_000

    const hub = new DirectorHub({
      configPath: join(tmpdir(), `thedirector-ais-${crypto.randomUUID()}.json`),
      fixturesDir: resolve(process.cwd(), 'tests/fixtures'),
      autoStartSse: false,
      now: () => clockMs,
      bridgeFetchFn: async (url, init = {}) => {
        loCalls.push({
          url: String(url),
          method: init.method || 'GET',
          body: init.body ? JSON.parse(String(init.body)) : null,
        })
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
      ttfFetchFn: async (url, init = {}) => {
        ttfCalls.push({
          url: String(url),
          method: init.method || 'GET',
          body: init.body ? JSON.parse(String(init.body)) : null,
        })
        return new Response(JSON.stringify(sampleTtfResponse()), { status: 200 })
      },
    })

    try {
      await hub.updateConfig({
        delaySec: 10,
        asItStands: { enabled: true, pushTitleText: true },
      })

      // Ingest frame at t=100_000 -> held in DelayBuffer for 10s (Spoiler Shield!)
      hub.ingestFrame({ offsetMs: 0, event: 'initial', data: sampleRaceState() }, clockMs)
      hub.tick(clockMs)
      await hub.flushAsItStands()
      expect(ttfCalls.length).toBe(0)

      // Advance past 10s Spoiler Shield -> computes & pushes LIVE WDC, LIVE WCC, LIVE TITLE
      clockMs += 10_000
      hub.tick(clockMs)
      await hub.flushAsItStands()
      await hub.flushBridge()

      expect(ttfCalls.length).toBe(1)
      const textPushes = loCalls.filter((c) => c.url.includes('/api/control-state/texts/STANDINGS_'))
      expect(textPushes.map((c) => c.url)).toEqual([
        'http://127.0.0.1:3000/api/control-state/texts/STANDINGS_WDC_ROWS/set',
        'http://127.0.0.1:3000/api/control-state/texts/STANDINGS_WCC_ROWS/set',
        'http://127.0.0.1:3000/api/control-state/texts/STANDINGS_WDC_TITLE/set',
        'http://127.0.0.1:3000/api/control-state/texts/STANDINGS_WCC_TITLE/set',
      ])
      expect(textPushes[0].body.value).toContain(' 1  ANT  320  345  +25')
      expect(textPushes[1].body.value).toBe(' 1  MER  548  581  +33')
      expect(textPushes[2].body.value).toBe('LIVE AS IT STANDS · LAP 35 / 57')
      expect(textPushes[3].body.value).toBe('CONSTRUCTORS CHAMPIONSHIP · LIVE')
    } finally {
      hub.stop()
    }
  })

  test('does not commit lastKey when onSnapshot fails and supports checkHealth() recovery', async () => {
    let ttfOk = true
    let pushOk = false
    const bridge = new AsItStandsBridge({
      baseUrl: 'http://127.0.0.1:3100',
      fetchFn: async (url) => {
        if (!ttfOk) throw new Error('ECONNREFUSED')
        if (String(url).endsWith('/api/health')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        return new Response(JSON.stringify(sampleTtfResponse()), { status: 200 })
      },
      onSnapshot: () => pushOk,
    })

    // onSnapshot returns false -> lastKey must NOT be committed, so next forced/cooled call re-pushes
    await bridge.processState(sampleRaceState(), 10_000, ENABLED_CONFIG)
    expect(bridge.getStatus().computeCount).toBe(1)

    pushOk = true
    await bridge.processState(sampleRaceState(), 20_000, ENABLED_CONFIG)
    expect(bridge.getStatus().computeCount).toBe(2)

    // Simulate outage -> checkHealth detects offline & recovery
    ttfOk = false
    expect(await bridge.checkHealth()).toEqual({ reachable: false, recovered: false })
    ttfOk = true
    expect(await bridge.checkHealth()).toEqual({ reachable: true, recovered: true })
  })
})
