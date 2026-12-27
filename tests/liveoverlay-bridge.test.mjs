import { describe, expect, test } from 'bun:test'
import { DEFAULT_DIRECTOR_CONFIG } from '../engine/types.ts'
import { LiveOverlayBridge } from '../server/liveoverlay-bridge.ts'

function makeEmptyTexts(overrides = {}) {
  return {
    gpTitle: null,
    circuit: null,
    sessionName: null,
    lapCounter: null,
    gpSession9x16: null,
    lapMeta9x16: null,
    trackTemp: null,
    airTemp: null,
    windHumid: null,
    rainRisk: null,
    drsZones: null,
    preraceTitle: null,
    ...overrides,
  }
}

function makeSnapshot(overrides = {}) {
  return {
    mode: 'auto',
    connected: true,
    replayActive: false,
    delaySec: 25,
    trackFlag: 'clear',
    sessionPhase: 'LIVE',
    suggestedSessionPhase: 'LIVE',
    raceFlag: 'CLEAR',
    eventBanner: 'OFF',
    eventDetail: null,
    trackMap: 'ON',
    asItStandsView: 'OFF',
    sessionName: 'Race',
    sessionType: 'Race',
    currentLap: 10,
    totalLaps: 58,
    clockRemaining: null,
    rainfall: false,
    trackTempC: '37.4',
    airTempC: '23.1',
    windKph: 11,
    humidityPct: 48,
    drsActive: true,
    overlayTexts: makeEmptyTexts(),
    fastestLap: null,
    alert: {
      state: 'idle',
      seq: 0,
      alert: null,
      showUntilMs: 0,
      queueLength: 0,
    },
    topicHealth: {},
    updatedAtMs: 1000,
    ...overrides,
  }
}

describe('server/liveoverlay-bridge (edge-triggered tyhad-watchalong-2027 driver)', () => {
  test('pushes 4 event states only on transitions with X-Secret-Token header', async () => {
    const calls = []
    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      secret: 'super-secret-token',
      now: () => 5000,
      fetchFn: async (url, init = {}) => {
        calls.push({
          url: String(url),
          method: init.method || 'GET',
          headers: init.headers || {},
          body: init.body ? JSON.parse(String(init.body)) : null,
        })
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
    })

    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    expect(calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:3000/api/control-state/event-states/SESSION_PHASE/set',
      'http://127.0.0.1:3000/api/control-state/event-states/RACE_FLAG/set',
      'http://127.0.0.1:3000/api/control-state/event-states/TRACK_MAP/set',
      'http://127.0.0.1:3000/api/control-state/event-states/AS_IT_STANDS/set',
      'http://127.0.0.1:3000/api/control-state/event-states/EVENT_BANNER/set',
    ])
    expect(calls[0].headers['X-Secret-Token']).toBe('super-secret-token')
    expect(calls.map((c) => c.body)).toEqual([
      { value: 'LIVE' },
      { value: 'CLEAR' },
      { value: 'ON' },
      { value: 'OFF' },
      { value: 'OFF' },
    ])

    // Edge-triggered: identical snapshots send ZERO extra requests
    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    expect(calls.length).toBe(5)

    // Transition to SC sends only RACE_FLAG
    await bridge.apply(
      makeSnapshot({ trackFlag: 'sc', raceFlag: 'SC' }),
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(calls.length).toBe(6)
    expect(calls[5].url).toBe('http://127.0.0.1:3000/api/control-state/event-states/RACE_FLAG/set')
    expect(calls[5].body).toEqual({ value: 'SC' })
  })

  test('always POSTs EVENT_DETAIL BEFORE activating EVENT_BANNER and resets to OFF on idle', async () => {
    const calls = []
    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      fetchFn: async (url, init = {}) => {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
    })

    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    calls.length = 0

    await bridge.apply(
      makeSnapshot({
        eventBanner: 'PENALTY',
        eventDetail: 'HAM · +5 SEC TRACK LIMITS',
      }),
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(calls.map((c) => [c.url.split('/').slice(-2).join('/'), c.body.value])).toEqual([
      ['EVENT_DETAIL/set', 'HAM · +5 SEC TRACK LIMITS'],
      ['EVENT_BANNER/set', 'PENALTY'],
    ])

    await bridge.apply(makeSnapshot({ eventBanner: 'OFF', eventDetail: null }), DEFAULT_DIRECTOR_CONFIG)
    expect(calls.length).toBe(3)
    expect(calls[2].url).toBe('http://127.0.0.1:3000/api/control-state/event-states/EVENT_BANNER/set')
    expect(calls[2].body).toEqual({ value: 'OFF' })
  })

  test('throttles weather texts by weatherMinIntervalMs but flushes immediately on rainfall flip', async () => {
    let clockMs = 10_000
    const calls = []
    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      now: () => clockMs,
      fetchFn: async (url, init = {}) => {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
    })

    const cfg = {
      ...DEFAULT_DIRECTOR_CONFIG,
      liveOverlay: { ...DEFAULT_DIRECTOR_CONFIG.liveOverlay, weatherMinIntervalMs: 30_000 },
    }

    // First push sends weather immediately
    await bridge.apply(
      makeSnapshot({
        overlayTexts: makeEmptyTexts({
          gpTitle: 'AUSTRALIAN GRAND PRIX',
          trackTemp: '37.4°C',
          airTemp: '23.1°C',
          windHumid: '11 KPH · 48%',
          rainRisk: 'DRY // CLEAR',
          preraceTitle: 'LIGHTS OUT IN 12:30',
        }),
      }),
      cfg,
    )
    expect(calls.some((c) => c.url.includes('TRACK_TEMP'))).toBe(true)
    expect(calls.some((c) => c.url.includes('RAIN_RISK'))).toBe(true)
    // Opt-in PRERACE_TITLE stays untouched by default
    expect(calls.some((c) => c.url.includes('PRERACE_TITLE'))).toBe(false)
    calls.length = 0

    // Inside 30s throttle with same rainfall -> weather update held back
    clockMs += 10_000
    await bridge.apply(
      makeSnapshot({
        overlayTexts: makeEmptyTexts({
          gpTitle: 'AUSTRALIAN GRAND PRIX',
          trackTemp: '38.0°C',
          rainRisk: 'DRY // CLEAR',
        }),
      }),
      cfg,
    )
    expect(calls.length).toBe(0)

    // Rainfall flip -> pushes immediately before 30s
    clockMs += 2_000
    await bridge.apply(
      makeSnapshot({
        rainfall: true,
        overlayTexts: makeEmptyTexts({
          gpTitle: 'AUSTRALIAN GRAND PRIX',
          trackTemp: '38.0°C',
          rainRisk: 'WET // RAIN',
        }),
      }),
      cfg,
    )
    expect(calls.some((c) => c.url.includes('TRACK_TEMP') && c.body.value === '38.0°C')).toBe(true)
    expect(calls.some((c) => c.url.includes('RAIN_RISK') && c.body.value === 'WET // RAIN')).toBe(true)
    calls.length = 0

    // Opt-in PRERACE_TITLE only pushes when autoPreraceCountdown=true AND sessionPhase='PRE-RACE'
    await bridge.apply(
      makeSnapshot({
        sessionPhase: 'PRE-RACE',
        rainfall: true,
        overlayTexts: makeEmptyTexts({ preraceTitle: 'LIGHTS OUT IN 05:00' }),
      }),
      {
        ...cfg,
        liveOverlay: { ...cfg.liveOverlay, autoPreraceCountdown: true },
      },
    )
    expect(calls.some((c) => c.url.includes('PRERACE_TITLE') && c.body.value === 'LIGHTS OUT IN 05:00')).toBe(true)
  })

  test('forceClear resets only RACE_FLAG and EVENT_BANNER; offline target fails silently', async () => {
    const calls = []
    let offline = false
    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      fetchFn: async (url, init = {}) => {
        if (offline) throw new Error('ECONNREFUSED')
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
    })

    await bridge.forceClear(DEFAULT_DIRECTOR_CONFIG)
    expect(calls.map((c) => [c.url.split('/').slice(-2).join('/'), c.body.value])).toEqual([
      ['RACE_FLAG/set', 'CLEAR'],
      ['EVENT_BANNER/set', 'OFF'],
    ])

    offline = true
    await bridge.apply(makeSnapshot({ raceFlag: 'RED' }), DEFAULT_DIRECTOR_CONFIG)
    expect(bridge.getStatus().reachable).toBe(false)
    expect(bridge.getStatus().lastError).toContain('ECONNREFUSED')
  })

  test('pushTexts is strictly edge-triggered and checkHealth detects recovery', async () => {
    let offline = true
    let clockMs = 10_000
    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      retryCooldownMs: 1000,
      now: () => clockMs,
      fetchFn: async () => {
        if (offline) throw new Error('ECONNREFUSED')
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
      },
    })

    await bridge.apply(makeSnapshot({ raceFlag: 'YELLOW' }), DEFAULT_DIRECTOR_CONFIG)
    expect(bridge.getStatus().reachable).toBe(false)
    expect(bridge.getStatus().lastPushedFlag).toBeNull()

    expect(await bridge.pushTexts([{ group: 'LIVE WDC', value: '1 ANT' }], DEFAULT_DIRECTOR_CONFIG)).toBe(false)
    expect(await bridge.checkHealth()).toEqual({ reachable: false, recovered: false })

    offline = false
    clockMs += 2000
    expect(await bridge.checkHealth()).toEqual({ reachable: true, recovered: true })

    await bridge.apply(makeSnapshot({ raceFlag: 'YELLOW' }), DEFAULT_DIRECTOR_CONFIG)
    expect(bridge.getStatus().lastPushedFlag).toBe('YELLOW')
    expect(await bridge.pushTexts([{ group: 'LIVE WDC', value: '1 ANT' }], DEFAULT_DIRECTOR_CONFIG)).toBe(true)
  })
})
