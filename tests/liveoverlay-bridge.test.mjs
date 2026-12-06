import { describe, expect, test } from 'bun:test'
import { DEFAULT_DIRECTOR_CONFIG } from '../engine/types.ts'
import { LiveOverlayBridge } from '../server/liveoverlay-bridge.ts'

function makeSnapshot(overrides = {}) {
  return {
    mode: 'auto',
    connected: true,
    replayActive: false,
    delaySec: 25,
    trackFlag: 'clear',
    liveOverlayFlag: 'NONE',
    liveOverlayLight: 'OFF',
    sessionName: 'Race',
    sessionType: 'Race',
    currentLap: 10,
    totalLaps: 57,
    clockRemaining: null,
    rainfall: false,
    trackTempC: '30',
    airTempC: '22',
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

describe('server/liveoverlay-bridge (edge-triggered F1_Portrait_2 driver)', () => {
  test('pushes FLAG and LIGHT only on transitions with X-Secret-Token header', async () => {
    const calls = []
    const mockFetch = async (url, init = {}) => {
      calls.push({
        url: String(url),
        method: init.method || 'GET',
        headers: init.headers || {},
        body: init.body ? JSON.parse(String(init.body)) : null,
      })
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }

    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      secret: 'super-secret-token',
      fetchFn: mockFetch,
      now: () => 5000,
    })

    // First apply pushes initial NONE + OFF
    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    expect(calls.length).toBe(2)
    expect(calls[0].url).toBe('http://127.0.0.1:3000/api/control-state/event-states/FLAG/set')
    expect(calls[0].body).toEqual({ value: 'NONE' })
    expect(calls[0].headers['X-Secret-Token']).toBe('super-secret-token')
    expect(calls[1].url).toBe('http://127.0.0.1:3000/api/control-state/event-states/LIGHT/set')
    expect(calls[1].body).toEqual({ value: 'OFF' })

    // Repeated apply with identical state must send ZERO extra requests (edge-triggered)
    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    expect(calls.length).toBe(2)

    // Transition to SC sends only FLAG update
    await bridge.apply(
      makeSnapshot({ trackFlag: 'sc', liveOverlayFlag: 'SC' }),
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(calls.length).toBe(3)
    expect(calls[2].url).toBe('http://127.0.0.1:3000/api/control-state/event-states/FLAG/set')
    expect(calls[2].body).toEqual({ value: 'SC' })
    expect(bridge.getStatus().reachable).toBe(true)
    expect(bridge.getStatus().pushCount).toBe(3)
  })

  test('saves previous MID MARQUEE before alert and restores it on idle', async () => {
    const calls = []
    const mockFetch = async (url, init = {}) => {
      const urlStr = String(url)
      const method = init.method || 'GET'
      calls.push({
        url: urlStr,
        method,
        body: init.body ? JSON.parse(String(init.body)) : null,
      })
      if (method === 'GET' && urlStr.endsWith('/api/control-state')) {
        return new Response(
          JSON.stringify({ texts: { 'MID MARQUEE': { value: 'SUBSCRIBE TYHAD F1' } } }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }

    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      fetchFn: mockFetch,
    })

    // Seed baseline FLAG/LIGHT
    await bridge.apply(makeSnapshot(), DEFAULT_DIRECTOR_CONFIG)
    calls.length = 0

    // Alert #1 starts showing -> GET control-state then POST MID MARQUEE
    await bridge.apply(
      makeSnapshot({
        alert: {
          state: 'showing',
          seq: 1,
          alert: {
            id: 'a1',
            kind: 'PENALTY',
            priority: 1,
            title: 'FIA PENALTY',
            body: '5s VER',
            marqueeText: 'FIA PENALTY: 5s VER',
            createdAtMs: 1000,
          },
          showUntilMs: 6000,
          queueLength: 0,
        },
      }),
      DEFAULT_DIRECTOR_CONFIG,
    )

    expect(calls.length).toBe(2)
    expect(calls[0]).toEqual({
      url: 'http://127.0.0.1:3000/api/control-state',
      method: 'GET',
      body: null,
    })
    expect(calls[1]).toEqual({
      url: 'http://127.0.0.1:3000/api/control-state/texts/MID%20MARQUEE/set',
      method: 'POST',
      body: { value: 'FIA PENALTY: 5s VER' },
    })

    // Alert returns to idle -> restores 'SUBSCRIBE TYHAD F1'
    await bridge.apply(
      makeSnapshot({
        alert: { state: 'idle', seq: 1, alert: null, showUntilMs: 0, queueLength: 0 },
      }),
      DEFAULT_DIRECTOR_CONFIG,
    )

    expect(calls.length).toBe(3)
    expect(calls[2]).toEqual({
      url: 'http://127.0.0.1:3000/api/control-state/texts/MID%20MARQUEE/set',
      method: 'POST',
      body: { value: 'SUBSCRIBE TYHAD F1' },
    })
    expect(bridge.getStatus().marqueeOverridden).toBe(false)
  })

  test('forceClear resets FLAG/LIGHT and restores marquee; offline target fails silently', async () => {
    const calls = []
    let offline = false
    const mockFetch = async (url, init = {}) => {
      if (offline) {
        throw new Error('ECONNREFUSED')
      }
      const urlStr = String(url)
      const method = init.method || 'GET'
      calls.push({ url: urlStr, method, body: init.body ? JSON.parse(String(init.body)) : null })
      if (method === 'GET') {
        return new Response(
          JSON.stringify({ texts: { 'MID MARQUEE': { value: 'ORIGINAL' } } }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }

    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      fetchFn: mockFetch,
    })

    await bridge.apply(
      makeSnapshot({
        liveOverlayFlag: 'SC',
        alert: {
          state: 'showing',
          seq: 1,
          alert: {
            id: 'sc1',
            kind: 'SAFETY_CAR',
            priority: 0,
            title: 'SAFETY CAR',
            body: 'SC DEPLOYED',
            marqueeText: 'SAFETY CAR DEPLOYED',
            createdAtMs: 100,
          },
          showUntilMs: 5100,
          queueLength: 0,
        },
      }),
      DEFAULT_DIRECTOR_CONFIG,
    )
    calls.length = 0

    await bridge.forceClear(DEFAULT_DIRECTOR_CONFIG)
    expect(calls.map((c) => c.body)).toEqual([
      { value: 'NONE' },
      { value: 'OFF' },
      { value: 'ORIGINAL' },
    ])

    // Go offline and ensure bridge never throws
    offline = true
    await bridge.apply(
      makeSnapshot({ liveOverlayFlag: 'RED' }),
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(bridge.getStatus().reachable).toBe(false)
    expect(bridge.getStatus().lastError).toContain('ECONNREFUSED')
  })

  test('pushTexts is strictly edge-triggered across multiple LiveOverlay text groups', async () => {
    const calls = []
    const bridge = new LiveOverlayBridge({
      baseUrl: 'http://127.0.0.1:3000',
      fetchFn: async (url, init = {}) => {
        calls.push({ url: String(url), body: JSON.parse(String(init.body)) })
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      },
    })

    await bridge.pushTexts(
      [
        { group: 'LIVE WDC', value: ' 1  ANT  345 (+25)  —' },
        { group: 'LIVE WCC', value: ' 1  MER  581 (+33)  —' },
      ],
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(calls.length).toBe(2)

    // Same values -> 0 extra pushes
    await bridge.pushTexts(
      [
        { group: 'LIVE WDC', value: ' 1  ANT  345 (+25)  —' },
        { group: 'LIVE WCC', value: ' 1  MER  581 (+33)  —' },
      ],
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(calls.length).toBe(2)

    // Only WDC changed -> 1 push
    await bridge.pushTexts(
      [
        { group: 'LIVE WDC', value: ' 1  NOR  346 (+25) ▲1' },
        { group: 'LIVE WCC', value: ' 1  MER  581 (+33)  —' },
      ],
      DEFAULT_DIRECTOR_CONFIG,
    )
    expect(calls.length).toBe(3)
    expect(calls[2].url).toBe('http://127.0.0.1:3000/api/control-state/texts/LIVE%20WDC/set')
  })

  test('does not poison edge cache on failed POST and detects outage/recovery via checkHealth()', async () => {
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

    await bridge.apply(makeSnapshot({ liveOverlayFlag: 'YELLOW' }), DEFAULT_DIRECTOR_CONFIG)
    expect(bridge.getStatus().reachable).toBe(false)
    expect(bridge.getStatus().lastPushedFlag).toBeNull()

    const okTexts = await bridge.pushTexts([{ group: 'LIVE WDC', value: '1 ANT' }], DEFAULT_DIRECTOR_CONFIG)
    expect(okTexts).toBe(false)

    // Still failing health probe
    expect(await bridge.checkHealth()).toEqual({ reachable: false, recovered: false })

    // Server comes back -> checkHealth detects recovery & resets tracking
    offline = false
    clockMs += 2000
    expect(await bridge.checkHealth()).toEqual({ reachable: true, recovered: true })

    await bridge.apply(makeSnapshot({ liveOverlayFlag: 'YELLOW' }), DEFAULT_DIRECTOR_CONFIG)
    expect(bridge.getStatus().lastPushedFlag).toBe('YELLOW')
    expect(await bridge.pushTexts([{ group: 'LIVE WDC', value: '1 ANT' }], DEFAULT_DIRECTOR_CONFIG)).toBe(true)
  })
})
