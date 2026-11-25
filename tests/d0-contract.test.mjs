import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EXCLUDED_PAYWALLED_TOPICS } from '../engine/types.ts'
import { classifyTopicPayload } from '../scripts/probe-f1-dash.mjs'

function loadJsonl(relPath) {
  const fullPath = resolve(process.cwd(), relPath)
  const raw = readFileSync(fullPath, 'utf-8').trim()
  return raw.split(/\r?\n/).map((line) => JSON.parse(line))
}

describe('Phase D0: Topic Classifier', () => {
  test('classifies missing, withheld, empty, and present payloads', () => {
    expect(classifyTopicPayload('TrackStatus', undefined).status).toBe('missing')
    expect(classifyTopicPayload('TrackStatus', null).status).toBe('missing')
    expect(classifyTopicPayload('TimingData', { Withheld: true, Lines: {} }).status).toBe('withheld')
    expect(classifyTopicPayload('TrackStatus', {}).status).toBe('empty')
    expect(classifyTopicPayload('TopThree', []).status).toBe('empty')
    expect(classifyTopicPayload('RaceControlMessages', { Messages: [] }).status).toBe('empty')
    expect(classifyTopicPayload('TimingData', { Lines: {} }).status).toBe('empty')

    const ts = classifyTopicPayload('TrackStatus', { Status: '4', Message: 'SCDeployed' })
    expect(ts.status).toBe('present')
    expect(ts.summary).toContain('4')

    const dl = classifyTopicPayload('DriverList', { '1': {}, '3': {} })
    expect(dl.status).toBe('present')
    expect(dl.summary).toBe('2 drivers')
  })
})

describe('Phase D0: 2026 Replay Fixtures', () => {
  const fixturePaths = [
    'tests/fixtures/zandvoort-2026-race.jsonl',
    'tests/fixtures/interlagos-2026-quali.jsonl',
  ]

  for (const relPath of fixturePaths) {
    test(`${relPath} satisfies ReplayFrameLine invariants and No-F1TV boundary`, () => {
      const frames = loadJsonl(relPath)
      expect(frames.length).toBeGreaterThan(20)

      const first = frames[0]
      expect(first.offsetMs).toBe(0)
      expect(first.event).toBe('initial')
      expect(first.data.SessionInfo).toBeDefined()
      expect(Object.keys(first.data.DriverList || {}).length).toBeGreaterThanOrEqual(20)

      let prevOffset = 0
      for (const frame of frames) {
        expect(typeof frame.offsetMs).toBe('number')
        expect(Number.isFinite(frame.offsetMs)).toBe(true)
        expect(frame.offsetMs).toBeGreaterThanOrEqual(prevOffset)
        expect(frame.event === 'initial' || frame.event === 'update').toBe(true)
        expect(frame.data && typeof frame.data === 'object').toBe(true)

        for (const forbidden of EXCLUDED_PAYWALLED_TOPICS) {
          expect(frame.data[forbidden]).toBeUndefined()
        }
        prevOffset = frame.offsetMs
      }
    })
  }

  test('zandvoort-2026-race.jsonl contains rich race events', () => {
    const frames = loadJsonl('tests/fixtures/zandvoort-2026-race.jsonl')
    const trackStatuses = new Set()
    let hasDoubleYellow = false
    let hasPenaltyOrInvestigation = false
    let hasChequered = false
    let maxLap = 0
    let hasFastestLap = false
    let hasRain = false

    for (const f of frames) {
      if (f.data.TrackStatus?.Status) {
        trackStatuses.add(String(f.data.TrackStatus.Status))
      }
      const msgs = f.data.RaceControlMessages?.Messages
      if (msgs && typeof msgs === 'object') {
        const list = Array.isArray(msgs) ? msgs : Object.values(msgs)
        for (const m of list) {
          const msgUpper = String(m.Message || '').toUpperCase()
          if (String(m.Flag || '').toUpperCase() === 'DOUBLE YELLOW') hasDoubleYellow = true
          if (msgUpper.includes('PENALTY') || msgUpper.includes('INVESTIGATION')) {
            hasPenaltyOrInvestigation = true
          }
          if (String(m.Flag || '').toUpperCase() === 'CHEQUERED') hasChequered = true
        }
      }
      if (f.data.LapCount?.CurrentLap) {
        maxLap = Math.max(maxLap, Number(f.data.LapCount.CurrentLap))
      }
      const lines = f.data.TimingData?.Lines
      if (lines && typeof lines === 'object') {
        for (const entry of Object.values(lines)) {
          if (entry?.LastLapTime?.OverallFastest === true) hasFastestLap = true
        }
      }
      if (f.data.WeatherData?.Rainfall === '1') {
        hasRain = true
      }
    }

    expect(trackStatuses.has('1')).toBe(true)
    expect(trackStatuses.has('2')).toBe(true)
    expect(trackStatuses.has('4') || trackStatuses.has('6')).toBe(true)
    expect(hasDoubleYellow).toBe(true)
    expect(hasPenaltyOrInvestigation).toBe(true)
    expect(hasChequered).toBe(true)
    expect(maxLap).toBeGreaterThan(1)
    expect(hasFastestLap).toBe(true)
    expect(hasRain).toBe(true)
  })

  test('interlagos-2026-quali.jsonl contains Red Flag and Rain', () => {
    const frames = loadJsonl('tests/fixtures/interlagos-2026-quali.jsonl')
    let hasRed = false
    let hasRain = false

    for (const f of frames) {
      if (f.data.TrackStatus?.Status === '5') hasRed = true
      if (f.data.WeatherData?.Rainfall === '1') hasRain = true
    }

    expect(hasRed).toBe(true)
    expect(hasRain).toBe(true)
  })
})
