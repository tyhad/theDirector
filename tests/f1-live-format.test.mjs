import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  formatAsItStandsStatus,
  formatBannerBadge,
  formatDelayLabel,
  formatF1DashPill,
  formatFlagBadge,
  formatLapLabel,
  formatLiveOverlayPill,
  formatPhaseBadge,
  formatRelativeAge,
  formatReplayProgress,
  formatToTheFlagPill,
  formatWeatherLine,
  summarizeTopicHealth,
} from '../public/f1-live-format.js'
import { DirectorHub } from '../server/director-hub.ts'
import { createDirectorApp } from '../server/index.ts'

describe('public/f1-live-format.js', () => {
  test('formats flags, phases, banners, delay, lap, weather, age, and replay progress', () => {
    expect(formatFlagBadge('SC')).toEqual({
      label: 'Safety Car',
      short: 'SC',
      tone: 'orange',
      symbol: '◆',
    })
    expect(formatFlagBadge('CHEQUERED').label).toBe('Chequered Flag')
    expect(formatFlagBadge('UNKNOWN').label).toBe('Track Clear')

    expect(formatPhaseBadge('RED FLAG TALK').label).toBe('RED FLAG TALK')
    expect(formatPhaseBadge('PRE-RACE').label).toBe('PRE-RACE')
    expect(formatBannerBadge('FASTEST LAP').label).toBe('FASTEST LAP')
    expect(formatBannerBadge('OFF').label).toBe('OFF')

    expect(formatDelayLabel(25)).toBe('25.0s')
    expect(formatDelayLabel(-3)).toBe('0.0s')

    expect(formatLapLabel(34, 57, null)).toBe('Lap 34 / 57')
    expect(formatLapLabel(0, 72, null)).toBe('Lap 0 / 72')
    expect(formatLapLabel(0, 0, '14:22', 'Q1')).toBe('Q1 · 14:22')
    expect(formatLapLabel(0, 0, null, 'Q2')).toBe('Q2')
    expect(formatLapLabel(null, null, '08:12')).toBe('Clock 08:12')
    expect(formatLapLabel(null, null, null)).toBe('Standby')

    expect(formatWeatherLine('31.2', '23.0', true, 11, 48, '4 ACTIVE')).toBe(
      'WET // RAIN · Track 31.2°C · Air 23.0°C · 11 KPH · 48% · DRS 4 ACTIVE',
    )
    expect(formatWeatherLine(null, null, false)).toBe('DRY // CLEAR')

    expect(formatRelativeAge(100_000, 112_400)).toBe('12s ago')
    expect(formatRelativeAge(100_000, 225_000)).toBe('2m 05s ago')

    expect(formatReplayProgress(125_000, 5400_000)).toBe('02:05 / 1:30:00')
  })

  test('summarizes and sorts topicHealth by category (core -> optional -> excluded)', () => {
    const summary = summarizeTopicHealth({
      'CarData.z': { topic: 'CarData.z', category: 'excluded', status: 'missing', summary: '' },
      TimingData: { topic: 'TimingData', category: 'optional', status: 'withheld', summary: 'Withheld' },
      TrackStatus: { topic: 'TrackStatus', category: 'core', status: 'present', summary: 'Status=1' },
    })

    expect(summary.map((s) => s.topic)).toEqual(['TrackStatus', 'TimingData', 'CarData.z'])
    expect(summary.map((s) => s.tone)).toEqual(['green', 'yellow', 'excluded'])
  })

  test('distinguishes LiveOverlay auth errors (401/403) from unreachable and ok states', () => {
    expect(formatLiveOverlayPill(null).text).toBe('LiveOverlay: Standby')
    expect(formatLiveOverlayPill({ enabled: false }).text).toBe('LiveOverlay: Disabled')
    expect(formatLiveOverlayPill({ enabled: true, reachable: true, pushCount: 7 })).toEqual({
      text: 'LiveOverlay: OK (7)',
      tone: 'green',
      title: '',
    })
    const authErr = formatLiveOverlayPill({
      enabled: true,
      reachable: false,
      lastError: 'LiveOverlay HTTP 401 on POST /api/control-state/event-states/FLAG/set',
    })
    expect(authErr.text).toBe('LiveOverlay: Auth Error (401)')
    expect(authErr.tone).toBe('yellow')
    expect(authErr.title).toContain('HTTP 401')

    const netErr = formatLiveOverlayPill({
      enabled: true,
      reachable: false,
      lastError: 'ECONNREFUSED',
    })
    expect(netErr.text).toBe('LiveOverlay: Unreachable')
    expect(netErr.tone).toBe('red')
    expect(netErr.title).toBe('ECONNREFUSED')
  })

  test('formats to-the-flag status pill and As It Stands subtitle', () => {
    expect(formatToTheFlagPill(null).text).toBe('to-the-flag: Standby')
    expect(formatToTheFlagPill({ enabled: false }).text).toBe('to-the-flag: Disabled')
    expect(formatToTheFlagPill({ enabled: true, withheld: true }).tone).toBe('yellow')
    expect(formatToTheFlagPill({ enabled: true, reachable: true, computeCount: 4 })).toEqual({
      text: 'to-the-flag: OK (4)',
      tone: 'green',
      title: '',
    })
    expect(
      formatToTheFlagPill({
        enabled: true,
        reachable: false,
        lastError: 'to-the-flag HTTP 401 on POST /api/live/state',
      }).text,
    ).toBe('to-the-flag: Auth Error (401)')

    expect(
      formatAsItStandsStatus({
        liveApplied: true,
        kind: 'race',
        round: 17,
        lap: 35,
        totalLaps: 57,
        tier: 'full',
      }),
    ).toBe('Live Race · R17 · Lap 35/57')
    expect(formatAsItStandsStatus({ withheld: true })).toContain('Timing Withheld')

    expect(formatF1DashPill(null, { active: true, fixtureName: 'race.jsonl' }, 1000)).toEqual({
      text: 'Replay: race.jsonl',
      tone: 'purple',
      title: '',
    })
    expect(formatF1DashPill({ connected: false, lastError: 'ECONNREFUSED', reconnectAttempts: 3 }, null, 1000).tone).toBe('red')
    expect(formatF1DashPill({ connected: true, lastEventAtMs: null }, null, 1000).tone).toBe('yellow')
    expect(formatF1DashPill({ connected: true, lastEventAtMs: 1000 }, null, 100_000).tone).toBe('yellow')
    expect(formatF1DashPill({ connected: true, lastEventAtMs: 95_000 }, null, 100_000).tone).toBe('green')
  })
})

describe('Phase D3 UI security, offline & static serving invariants', () => {
  test('public/ files enforce strict anti-XSS (zero innerHTML/document.write) and zero CDN links', () => {
    const publicDir = resolve(process.cwd(), 'public')
    for (const file of ['control.html', 'control.js', 'f1-live-format.js']) {
      const content = readFileSync(join(publicDir, file), 'utf-8')
      expect(content).not.toMatch(/\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write/)
    }

    const html = readFileSync(join(publicDir, 'control.html'), 'utf-8')
    expect(html).not.toMatch(/<(script|link)[^>]+https?:\/\//i)
  })

  test('serves Control Panel HTML and static assets over real HTTP at /, /control, /control.html, /styles.css, /control.js, /f1-live-format.js', async () => {
    const hub = new DirectorHub({
      configPath: join(tmpdir(), `thedirector-ui-${crypto.randomUUID()}.json`),
      autoStartSse: false,
    })
    const app = createDirectorApp(hub)
    app.listen({ hostname: '127.0.0.1', port: 0 })

    try {
      // Wait a tick for @elysiajs/static async plugin mount on listen
      await Bun.sleep(50)
      const port = app.server?.port
      expect(typeof port).toBe('number')

      for (const path of ['/', '/control', '/control.html', '/styles.css', '/control.js', '/f1-live-format.js']) {
        const res = await fetch(`http://127.0.0.1:${port}${path}`)
        expect(res.status).toBe(200)
        const text = await res.text()
        expect(text.length).toBeGreaterThan(100)
      }
    } finally {
      await app.stop(true)
      hub.stop()
    }
  })
})
