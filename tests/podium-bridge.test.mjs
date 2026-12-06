import { afterEach, describe, expect, test } from 'bun:test'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DirectorHub } from '../server/director-hub.ts'
import { createDirectorApp } from '../server/index.ts'

describe('server/podium-bridge & DirectorHub auto-lifecycle', () => {
  const cleanups = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  test('fires OPEN from rawState immediately, LOCKED & RESOLVED only after DelayBuffer, edge-triggered 1x with X-Secret-Token', async () => {
    const cfgPath = join(tmpdir(), `thedirector-podium-${crypto.randomUUID()}.json`)
    const podiumCalls = []
    const startUtc = Date.parse('2026-11-29T13:00:00Z')
    let clockMs = startUtc - 5 * 60_000 // H-5m

    const hub = new DirectorHub({
      configPath: cfgPath,
      fixturesDir: resolve(process.cwd(), 'tests/fixtures'),
      autoStartSse: false,
      liveOverlaySecret: 'secret-podium-2026',
      now: () => clockMs,
      podiumFetchFn: async (url, init = {}) => {
        podiumCalls.push({
          url: String(url),
          headers: init.headers || {},
          body: init.body ? JSON.parse(String(init.body)) : null,
        })
        return new Response(JSON.stringify({ ok: true, changed: true }), { status: 200 })
      },
      bridgeFetchFn: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
    })
    cleanups.push(() => {
      hub.stop()
      try { unlinkSync(cfgPath) } catch {}
    })

    await hub.updateConfig({ delaySec: 40 })

    const drivers = {
      '12': { Tla: 'ANT', FirstName: 'Kimi', LastName: 'Antonelli', FullName: 'Kimi Antonelli' },
      '1': { Tla: 'NOR', FirstName: 'Lando', LastName: 'Norris', FullName: 'Lando Norris' },
      '3': { Tla: 'VER', FirstName: 'Max', LastName: 'Verstappen', FullName: 'Max Verstappen' },
    }

    // 1. Pre-race initial frame -> OPEN fires immediately from rawState (NO 40s wait)
    hub.ingestFrame({
      offsetMs: 0,
      event: 'initial',
      data: {
        SessionInfo: {
          Key: 9901,
          Type: 'Race',
          Name: 'Race',
          StartDate: '2026-11-29T13:00:00Z',
          Meeting: { Key: 1250, Name: 'Qatar GP' },
        },
        SessionStatus: { Status: 'Inactive' },
        DriverList: drivers,
      },
    }, clockMs)
    hub.tick(clockMs)
    await hub.flushPodium()

    expect(podiumCalls.length).toBe(1)
    expect(podiumCalls[0].url).toBe('http://127.0.0.1:3000/api/podium/open')
    expect(podiumCalls[0].headers['X-Secret-Token']).toBe('secret-podium-2026')
    expect(podiumCalls[0].body.raceId).toBe('2026-1250-9901-race')
    expect(podiumCalls[0].body.drivers.length).toBe(3)

    // Repeat tick -> edge-triggered (still 1 call)
    hub.tick(clockMs + 1000)
    await hub.flushPodium()
    expect(podiumCalls.length).toBe(1)

    // 2. Lights out (SessionStatus: Started) at startUtc -> held in 40s DelayBuffer!
    clockMs = startUtc
    hub.ingestFrame({
      offsetMs: 0,
      event: 'update',
      data: { SessionStatus: { Status: 'Started' } },
    }, clockMs)
    hub.tick(clockMs)
    await hub.flushPodium()
    expect(podiumCalls.length).toBe(1) // NOT locked yet!

    // Advance past 40s Spoiler Shield -> LOCKED fires 1x
    clockMs += 40_000
    hub.tick(clockMs)
    await hub.flushPodium()
    expect(podiumCalls.length).toBe(2)
    expect(podiumCalls[1].url).toBe('http://127.0.0.1:3000/api/podium/lock')

    // 3. Chequered Flag + Top 3 finished -> held in 40s DelayBuffer, then RESOLVED fires 1x
    hub.ingestFrame({
      offsetMs: 0,
      event: 'update',
      data: {
        LapCount: { CurrentLap: 57, TotalLaps: 57 },
        RaceControlMessages: { Messages: { '0': { Category: 'Flag', Flag: 'CHEQUERED', Message: 'CHEQUERED FLAG' } } },
        TimingData: {
          Lines: {
            '12': { Position: '1', NumberOfLaps: 57 },
            '1': { Position: '2', NumberOfLaps: 57 },
            '3': { Position: '3', NumberOfLaps: 57 },
          },
        },
      },
    }, clockMs)
    hub.tick(clockMs)
    await hub.flushPodium()
    expect(podiumCalls.length).toBe(2)

    clockMs += 40_000
    hub.tick(clockMs)
    await hub.flushPodium()
    expect(podiumCalls.length).toBe(3)
    expect(podiumCalls[2].url).toBe('http://127.0.0.1:3000/api/podium/resolve')
    expect(podiumCalls[2].body.actual).toEqual(['ANT', 'NOR', 'VER'])

    // Check /api/health and /api/feed/live expose podiumAuto
    const app = createDirectorApp(hub)
    const health = await (await app.handle(new Request('http://127.0.0.1:3200/api/health'))).json()
    expect(health.podiumAuto.pushCount).toBe(3)
    expect(health.podiumAuto.lastAction).toBe('resolve')
    const live = await (await app.handle(new Request('http://127.0.0.1:3200/api/feed/live'))).json()
    expect(live.podiumAuto.lastRaceId).toBe('2026-1250-9901-race')

    // Disabling podium.enabled updates podiumAuto.enabled immediately in health
    await hub.updateConfig({ podium: { enabled: false } })
    expect(hub.getHealth(clockMs).podiumAuto.enabled).toBe(false)
  })

  test('fails silently when LiveOverlay is offline, retries after cooldown on recovery, and resets tracking on replay start', async () => {
    const cfgPath = join(tmpdir(), `thedirector-podium-off-${crypto.randomUUID()}.json`)
    const startUtc = Date.parse('2026-11-29T13:00:00Z')
    let clockMs = startUtc - 5 * 60_000
    let offline = true

    const hub = new DirectorHub({
      configPath: cfgPath,
      fixturesDir: resolve(process.cwd(), 'tests/fixtures'),
      autoStartSse: false,
      now: () => clockMs,
      podiumFetchFn: async () => {
        if (offline) throw new Error('ECONNREFUSED')
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
      bridgeFetchFn: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
    })
    cleanups.push(() => {
      hub.stop()
      try { unlinkSync(cfgPath) } catch {}
    })

    await hub.injectDevEvent({
      event: 'initial',
      data: {
        SessionInfo: {
          Key: 9901,
          Type: 'Race',
          Name: 'Race',
          StartDate: '2026-11-29T13:00:00Z',
          Meeting: { Key: 1250, Name: 'Qatar GP' },
        },
        SessionStatus: { Status: 'Inactive' },
        DriverList: { '12': { Tla: 'ANT' } },
      },
    }, clockMs)

    const health = hub.getHealth(clockMs)
    expect(health.podiumAuto.reachable).toBe(false)
    expect(health.podiumAuto.lastError).toContain('ECONNREFUSED')
    expect(health.podiumAuto.sentActions).toEqual([])

    // LiveOverlay comes back online -> retries after cooldown and succeeds
    offline = false
    clockMs += 6_000
    hub.tick(clockMs)
    await hub.flushPodium()

    const recoveredHealth = hub.getHealth(clockMs)
    expect(recoveredHealth.podiumAuto.reachable).toBe(true)
    expect(recoveredHealth.podiumAuto.pushCount).toBe(1)
    expect(recoveredHealth.podiumAuto.sentActions).toContain('2026-1250-9901-race:open')

    await hub.controlReplay({ action: 'start', fixture: 'zandvoort-2026-race.jsonl', speed: 10 })
    expect(hub.getHealth(clockMs).podiumAuto.sentActions).toEqual([])
    await hub.controlReplay({ action: 'stop' })
  })
})
