import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  buildDeterministicRaceId,
  evaluatePodiumLock,
  evaluatePodiumOpen,
  evaluatePodiumResolve,
  parseSessionStartEpochMs,
} from '../engine/podium-lifecycle.ts'
import { DEFAULT_PODIUM_AUTO_CONFIG } from '../engine/types.ts'

function makeDrivers(count = 12) {
  const tlas = ['ANT', 'NOR', 'VER', 'LEC', 'HAM', 'RUS', 'PIA', 'ALO', 'GAS', 'SAI', 'ALB', 'STR']
  const out = {}
  for (let i = 0; i < count; i++) {
    const num = String(i + 1)
    out[num] = { Tla: tlas[i], FirstName: `First${i}`, LastName: `Last${i}`, FullName: `First${i} Last${i}` }
  }
  return out
}

function makeTimingLines(count = 12, lapsEach = 57, overrides = {}) {
  const lines = {}
  for (let i = 0; i < count; i++) {
    const num = String(i + 1)
    lines[num] = { Position: String(i + 1), NumberOfLaps: lapsEach, ...(overrides[num] || {}) }
  }
  return lines
}

describe('engine/podium-lifecycle (pure No-F1TV Tebak Podium detector)', () => {
  test('parses StartDate + GmtOffset and enforces H-5m open window while rejecting stale off-session snapshots', () => {
    const startUtc = parseSessionStartEpochMs('2026-11-29T16:00:00', '03:00:00') // 13:00:00Z
    expect(startUtc).toBe(Date.parse('2026-11-29T13:00:00Z'))
    expect(parseSessionStartEpochMs('2026-08-23T13:00:00+00:00', '02:00:00')).toBe(
      Date.parse('2026-08-23T13:00:00Z'),
    )
    expect(parseSessionStartEpochMs('2026-11-29T15:00:00', '-05:00:00')).toBe(
      Date.parse('2026-11-29T20:00:00Z'),
    )

    const rawState = {
      SessionInfo: {
        Key: 9901,
        Type: 'Race',
        Name: 'Race',
        StartDate: '2026-11-29T16:00:00',
        GmtOffset: '03:00:00',
        Meeting: { Key: 1250, Name: 'Qatar Grand Prix' },
      },
      SessionStatus: { Status: 'Inactive' },
      DriverList: makeDrivers(4),
    }

    // H-6 min -> null
    expect(evaluatePodiumOpen(rawState, startUtc - 6 * 60_000, DEFAULT_PODIUM_AUTO_CONFIG)).toBeNull()

    // H-5 min -> OPEN
    const at5 = evaluatePodiumOpen(rawState, startUtc - 5 * 60_000, DEFAULT_PODIUM_AUTO_CONFIG)
    expect(at5).not.toBeNull()
    expect(at5.raceId).toBe('2026-1250-9901-race')
    expect(at5.kind).toBe('race')
    expect(at5.drivers.length).toBe(4)

    // H-3 min -> OPEN
    expect(evaluatePodiumOpen(rawState, startUtc - 3 * 60_000, DEFAULT_PODIUM_AUTO_CONFIG)).not.toBeNull()

    // Stale snapshot (yesterday / > 30 min past StartDate) -> null
    expect(evaluatePodiumOpen(rawState, startUtc + 1_800_000, DEFAULT_PODIUM_AUTO_CONFIG)).toBeNull()
  })

  test('ignores Practice & Qualifying always and respects includeSprint toggle', () => {
    const startUtc = Date.parse('2026-11-29T13:00:00Z')
    const nowMs = startUtc - 5 * 60_000

    for (const info of [
      { Type: 'Practice', Name: 'Practice 1', StartDate: '2026-11-29T13:00:00Z' },
      { Type: 'Qualifying', Name: 'Qualifying', StartDate: '2026-11-29T13:00:00Z' },
      { Type: 'Qualifying', Name: 'Sprint Qualifying', StartDate: '2026-11-29T13:00:00Z' },
    ]) {
      expect(evaluatePodiumOpen({ SessionInfo: info }, nowMs, DEFAULT_PODIUM_AUTO_CONFIG)).toBeNull()
    }

    const sprintState = {
      SessionInfo: { Key: 9900, Type: 'Sprint', Name: 'Sprint', StartDate: '2026-11-29T13:00:00Z', Meeting: { Key: 1250, Name: 'Qatar' } },
      SessionStatus: { Status: 'Inactive' },
      DriverList: makeDrivers(3),
    }
    expect(evaluatePodiumOpen(sprintState, nowMs, DEFAULT_PODIUM_AUTO_CONFIG)?.kind).toBe('sprint')
    expect(evaluatePodiumOpen(sprintState, nowMs, { ...DEFAULT_PODIUM_AUTO_CONFIG, includeSprint: false })).toBeNull()
    expect(buildDeterministicRaceId(sprintState.SessionInfo, 'sprint')).toBe('2026-1250-9900-sprint')
  })

  test('evaluates LOCKED on SessionStatus Started and RESOLVED on Chequered + Top 10 finish with Withheld guard', () => {
    const baseState = {
      SessionInfo: { Key: 9901, Type: 'Race', Name: 'Race', StartDate: '2026-11-29T13:00:00Z', Meeting: { Key: 1250, Name: 'Qatar' } },
      SessionStatus: { Status: 'Started' },
      LapCount: { CurrentLap: 57, TotalLaps: 57 },
      TrackStatus: { Status: '1', Message: 'AllClear' },
      DriverList: makeDrivers(12),
      TimingData: { Lines: makeTimingLines(12, 57, { '10': { NumberOfLaps: 56 } }) },
    }

    expect(evaluatePodiumLock(baseState, DEFAULT_PODIUM_AUTO_CONFIG)?.raceId).toBe('2026-1250-9901-race')

    // Not chequered yet -> null
    expect(evaluatePodiumResolve(baseState, DEFAULT_PODIUM_AUTO_CONFIG)).toBeNull()

    // Chequered Flag active, but P10 is still on lap 56 -> wait
    const cheqWait = {
      ...baseState,
      RaceControlMessages: { Messages: { '0': { Category: 'Flag', Flag: 'CHEQUERED', Message: 'CHEQUERED FLAG' } } },
    }
    expect(evaluatePodiumResolve(cheqWait, DEFAULT_PODIUM_AUTO_CONFIG)).toBeNull()

    // Withheld=true -> strictly null even if Finished!
    const withheldState = {
      ...cheqWait,
      SessionStatus: { Status: 'Finished' },
      TimingData: { Withheld: true, Lines: makeTimingLines(12, 57) },
    }
    expect(evaluatePodiumResolve(withheldState, DEFAULT_PODIUM_AUTO_CONFIG)).toBeNull()

    // Top 10 all finished lap 57 -> RESOLVED [ANT, NOR, VER]
    const cheqDone = {
      ...cheqWait,
      TimingData: { Lines: makeTimingLines(12, 57) },
    }
    const res1 = evaluatePodiumResolve(cheqDone, DEFAULT_PODIUM_AUTO_CONFIG)
    expect(res1?.actual).toEqual(['ANT', 'NOR', 'VER'])

    // Red Flag / SessionStatus Finished fallback even with fewer laps
    const redStop = {
      ...baseState,
      SessionStatus: { Status: 'Finished' },
      TimingData: { Lines: makeTimingLines(12, 30) },
    }
    expect(evaluatePodiumResolve(redStop, DEFAULT_PODIUM_AUTO_CONFIG)?.actual).toEqual(['ANT', 'NOR', 'VER'])

    // SessionStatus 'Ends' resolves even before all cars complete 57 laps
    const endsStop = {
      ...baseState,
      SessionStatus: { Status: 'Ends' },
      TimingData: { Lines: makeTimingLines(12, 50) },
    }
    expect(evaluatePodiumResolve(endsStop, DEFAULT_PODIUM_AUTO_CONFIG)?.actual).toEqual(['ANT', 'NOR', 'VER'])

    // Lapped P10 (GapToLeader: '1L', 56 laps vs leader 57) resolves under Chequered
    const lappedP10 = {
      ...cheqWait,
      TimingData: { Lines: makeTimingLines(12, 57, { '10': { NumberOfLaps: 56, GapToLeader: '1L' } }) },
    }
    expect(evaluatePodiumResolve(lappedP10, DEFAULT_PODIUM_AUTO_CONFIG)?.actual).toEqual(['ANT', 'NOR', 'VER'])
  })

  test('engine/podium-lifecycle.ts preserves strict engine purity', () => {
    const src = readFileSync(resolve(process.cwd(), 'engine/podium-lifecycle.ts'), 'utf-8')
    expect(src).not.toMatch(/from\s+['"](elysia|node:fs|fs|http|https)['"]/)
    expect(src).not.toMatch(/\b(fetch|setTimeout|setInterval|Date\.now)\s*\(/)
  })
})
