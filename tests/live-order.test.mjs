import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  abbreviateTeam,
  detectScoringSessionKind,
  extractLiveOrder,
  formatLiveTitleText,
  formatLiveWccText,
  formatLiveWdcText,
  formatStandingsWccTitle,
  formatStandingsWdcTitle,
} from '../engine/live-order.ts'
import { applyReplayFrame } from '../engine/merger.ts'

describe('engine/live-order (pure scoring extractor & aligned Top-10 formatter)', () => {
  test('detectScoringSessionKind accepts only Race and Sprint, rejecting Practice and Qualifying', () => {
    expect(detectScoringSessionKind({ Type: 'Race', Name: 'Race' })).toBe('race')
    expect(detectScoringSessionKind({ Type: 'Sprint', Name: 'Sprint' })).toBe('sprint')
    expect(detectScoringSessionKind({ Type: 'Race', Name: 'Dutch Grand Prix' })).toBe('race')

    expect(detectScoringSessionKind({ Type: 'Practice', Name: 'Practice 1' })).toBeNull()
    expect(detectScoringSessionKind({ Type: 'Qualifying', Name: 'Qualifying' })).toBeNull()
    expect(detectScoringSessionKind({ Type: 'Qualifying', Name: 'Sprint Qualifying' })).toBeNull()
    expect(detectScoringSessionKind({ Type: 'Qualifying', Name: 'Sprint Shootout' })).toBeNull()
    expect(detectScoringSessionKind(null)).toBeNull()
  })

  test('extractLiveOrder honors TimingData.Withheld=true freeze contract', () => {
    const state = {
      SessionInfo: { Type: 'Race', Name: 'Race', Meeting: { Name: 'Dutch Grand Prix' } },
      LapCount: { CurrentLap: 12, TotalLaps: 72 },
      TimingData: { Withheld: true, Lines: { '1': { Position: '1' } } },
      DriverList: { '1': { Tla: 'NOR' } },
    }
    const res = extractLiveOrder(state)
    expect(res.withheld).toBe(true)
    expect(res.kind).toBe('race')
    expect(res.fixed).toEqual({})
    expect(res.orderHash).toBe('withheld')
  })

  test('extractLiveOrder extracts Top 10 + DNF in Race and Top 8 in Sprint with stable orderHash', () => {
    const driverList = {
      '1': { Tla: 'NOR' },
      '12': { Tla: 'ANT' },
      '33': { Tla: 'VER' },
      '16': { Tla: 'LEC' },
      '44': { Tla: 'HAM' },
      '63': { Tla: 'RUS' },
      '81': { Tla: 'PIA' },
      '14': { Tla: 'ALO' },
      '10': { Tla: 'GAS' },
      '55': { Tla: 'SAI' },
      '23': { Tla: 'ALB' },
      '18': { Tla: 'STR' },
    }
    const lines = {
      '12': { Position: '1' },
      '1': { Position: '2' },
      '33': { Position: '3' },
      '16': { Position: '4' },
      '44': { Position: '5' },
      '63': { Position: '6' },
      '81': { Position: '7' },
      '14': { Position: '8' },
      '10': { Position: '9' },
      '55': { Position: '10' },
      '23': { Position: '11' }, // outside Top 10
      '18': { Position: '12', Retired: true }, // DNF -> "out"
    }

    const raceOrder = extractLiveOrder({
      SessionInfo: { Type: 'Race', Name: 'Race', Meeting: { Name: 'Monaco GP' } },
      SessionStatus: { Status: 'Started' },
      LapCount: { CurrentLap: 40, TotalLaps: 78 },
      DriverList: driverList,
      TimingData: { Lines: lines },
    })

    expect(raceOrder.kind).toBe('race')
    expect(raceOrder.withheld).toBe(false)
    expect(raceOrder.provisional).toBe(false)
    expect(raceOrder.lap).toBe(40)
    expect(raceOrder.totalLaps).toBe(78)
    expect(raceOrder.fixed).toEqual({
      ANT: 1,
      NOR: 2,
      VER: 3,
      LEC: 4,
      HAM: 5,
      RUS: 6,
      PIA: 7,
      ALO: 8,
      GAS: 9,
      SAI: 10,
      STR: 'out',
    })
    expect(raceOrder.fixed.ALB).toBeUndefined()

    // Changing P11 outside points must NOT change orderHash
    const raceOrder2 = extractLiveOrder({
      SessionInfo: { Type: 'Race', Name: 'Race', Meeting: { Name: 'Monaco GP' } },
      SessionStatus: { Status: 'Started' },
      LapCount: { CurrentLap: 41, TotalLaps: 78 },
      DriverList: driverList,
      TimingData: { Lines: { ...lines, '23': { Position: '14' } } },
    })
    expect(raceOrder2.orderHash).toBe(raceOrder.orderHash)

    // Sprint only extracts P1..P8 + out
    const sprintOrder = extractLiveOrder({
      SessionInfo: { Type: 'Sprint', Name: 'Sprint' },
      SessionStatus: { Status: 'Finished' },
      DriverList: driverList,
      TimingData: { Lines: lines },
    })
    expect(sprintOrder.kind).toBe('sprint')
    expect(sprintOrder.provisional).toBe(true)
    expect(sprintOrder.fixed.ALO).toBe(8)
    expect(sprintOrder.fixed.GAS).toBeUndefined()
    expect(sprintOrder.fixed.STR).toBe('out')
  })

  test('formats cleanly aligned Top-10 WDC and WCC multiline strings with arrows and baseline mode', () => {
    const wdcRows = [
      { rank: 1, baseRank: 1, deltaRank: 0, driver: 'ANT', name: 'Kimi Antonelli', team: 'mercedes', teamName: 'Mercedes', points: 345, basePoints: 320, deltaPoints: 25, status: 'alive', gapToLeader: 0, pointsToClinch: 71 },
      { rank: 2, baseRank: 3, deltaRank: 1, driver: 'NOR', name: 'Lando Norris', team: 'mclaren', teamName: 'McLaren', points: 316, basePoints: 298, deltaPoints: 18, status: 'alive', gapToLeader: 29, pointsToClinch: null },
      { rank: 3, baseRank: 2, deltaRank: -1, driver: 'VER', name: 'Max Verstappen', team: 'red_bull', teamName: 'Red Bull Racing', points: 309, basePoints: 294, deltaPoints: 15, status: 'alive', gapToLeader: 36, pointsToClinch: null },
      { rank: 10, baseRank: 10, deltaRank: 0, driver: 'ALO', name: 'Fernando Alonso', team: 'aston_martin', teamName: 'Aston Martin', points: 42, basePoints: 41, deltaPoints: 1, status: 'eliminated', gapToLeader: 303, pointsToClinch: null },
    ]

    const liveText = formatLiveWdcText(wdcRows, { maxRows: 10, liveApplied: true })
    expect(liveText.split('\n')).toEqual([
      ' 1  ANT  320  345  +25',
      ' 2  NOR  298  316  +18',
      ' 3  VER  294  309  +15',
      '10  ALO   41   42   +1',
    ])

    const baselineText = formatLiveWdcText(wdcRows, { maxRows: 10, liveApplied: false })
    expect(baselineText.split('\n')).toEqual([
      ' 1  ANT  320  320   +0',
      ' 2  NOR  298  298   +0',
      ' 3  VER  294  294   +0',
      '10  ALO   41   41   +0',
    ])

    const wccRows = [
      { rank: 1, baseRank: 1, deltaRank: 0, team: 'mercedes', name: 'Mercedes', points: 581, basePoints: 548, deltaPoints: 33, status: 'alive', gapToLeader: 0, pointsToClinch: 110 },
      { rank: 2, baseRank: 3, deltaRank: 1, team: 'mclaren', name: 'McLaren', points: 512, basePoints: 487, deltaPoints: 25, status: 'alive', gapToLeader: 69, pointsToClinch: null },
    ]
    expect(formatLiveWccText(wccRows, { maxRows: 10, liveApplied: true }).split('\n')).toEqual([
      ' 1  MER  548  581  +33',
      ' 2  MCL  487  512  +25',
    ])
    expect(formatStandingsWdcTitle({ liveApplied: true, lap: 12, totalLaps: 72 })).toBe(
      'LIVE AS IT STANDS · LAP 12 / 72',
    )
    expect(formatStandingsWdcTitle({ liveApplied: false })).toBe('DRIVERS CHAMPIONSHIP · BASELINE')
    expect(formatStandingsWccTitle({ liveApplied: true })).toBe('CONSTRUCTORS CHAMPIONSHIP · LIVE')
    expect(formatStandingsWccTitle({ liveApplied: true, provisional: true })).toBe(
      'CONSTRUCTORS CHAMPIONSHIP · PROVISIONAL',
    )
    expect(abbreviateTeam('red_bull', 'Red Bull Racing')).toBe('RBR')
    expect(abbreviateTeam('audi', 'Audi')).toBe('AUD')
    expect(abbreviateTeam('cadillac', 'Cadillac')).toBe('CAD')

    expect(
      formatLiveTitleText(
        {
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
        { liveApplied: true },
      ),
    ).toBe('AS IT STANDS · ANT +29 over NOR · Needs 71 pts')

    expect(
      formatLiveTitleText(
        {
          leader: 'ANT',
          leaderPoints: 410,
          second: 'NOR',
          secondPoints: 320,
          gap: 90,
          leaderStatus: 'clinched',
          pointsToClinch: 0,
          clinchedBy: 'ANT',
          wccLeader: 'mercedes',
          wccLeaderName: 'Mercedes',
          wccGap: 150,
          wccClinchedBy: 'Mercedes',
        },
        { liveApplied: true },
      ),
    ).toBe('★ CLINCH PACE · ANT +90 over NOR · WDC CLINCHED')
  })

  test('replays real 2026 fixtures cleanly (Zandvoort Race extracts order; Interlagos Quali stays baseline)', () => {
    const loadFixture = (name) =>
      readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf-8')
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l))

    let raceState = {}
    let raceKindSeen = false
    for (const frame of loadFixture('zandvoort-2026-race.jsonl')) {
      raceState = applyReplayFrame(raceState, frame)
      const order = extractLiveOrder(raceState)
      if (order.kind === 'race') raceKindSeen = true
    }
    expect(raceKindSeen).toBe(true)

    let qualiState = {}
    for (const frame of loadFixture('interlagos-2026-quali.jsonl')) {
      qualiState = applyReplayFrame(qualiState, frame)
      const order = extractLiveOrder(qualiState)
      expect(order.kind).toBeNull()
      expect(order.orderHash).toBe('baseline')
    }
  })

  test('engine/live-order.ts preserves strict engine purity (zero framework, fs, network, timer, or Date.now)', () => {
    const src = readFileSync(resolve(process.cwd(), 'engine/live-order.ts'), 'utf-8')
    expect(src).not.toMatch(/from\s+['"](elysia|node:fs|fs|http|https)['"]/)
    expect(src).not.toMatch(/\b(fetch|setTimeout|setInterval|Date\.now)\s*\(/)
  })
})
