import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { AlertQueue } from '../engine/alert-queue.ts'
import { DelayBuffer } from '../engine/delay-buffer.ts'
import {
  EventDetector,
  classifyRaceControlMessage,
  computeTopicHealth,
  mapTrackStatusToFlag,
} from '../engine/event-detector.ts'
import { applyReplayFrame } from '../engine/merger.ts'
import {
  DEFAULT_DIRECTOR_CONFIG,
  EXCLUDED_PAYWALLED_TOPICS,
  OPTIONAL_GUARDED_TOPICS,
  PUBLIC_CORE_TOPICS,
} from '../engine/types.ts'

function loadJsonl(relPath) {
  const fullPath = resolve(process.cwd(), relPath)
  const raw = readFileSync(fullPath, 'utf-8').trim()
  return raw.split(/\r?\n/).map((line) => JSON.parse(line))
}

function makeConfig(filterOverrides = {}, liveOverlayOverrides = {}) {
  return {
    ...DEFAULT_DIRECTOR_CONFIG,
    filters: {
      ...DEFAULT_DIRECTOR_CONFIG.filters,
      ...filterOverrides,
    },
    liveOverlay: {
      ...DEFAULT_DIRECTOR_CONFIG.liveOverlay,
      ...liveOverlayOverrides,
    },
  }
}

function makeBaseState(overrides = {}) {
  return {
    SessionInfo: { Name: 'Race', Type: 'Race' },
    SessionStatus: { Status: 'Started' },
    TrackStatus: { Status: '1', Message: 'AllClear' },
    LapCount: { CurrentLap: 1, TotalLaps: 50 },
    WeatherData: { Rainfall: '0', TrackTemp: '30.5', AirTemp: '20.1' },
    ExtrapolatedClock: { Remaining: '01:30:00' },
    DriverList: {
      '1': { RacingNumber: '1', Tla: 'NOR', TeamName: 'McLaren', TeamColour: 'FF8000' },
      '3': { RacingNumber: '3', Tla: 'VER', TeamName: 'Red Bull Racing', TeamColour: '3671C6' },
      '16': { RacingNumber: '16', Tla: 'LEC', TeamName: 'Ferrari', TeamColour: 'E80020' },
    },
    RaceControlMessages: { Messages: [] },
    TimingData: { Lines: {}, Withheld: false },
    ...overrides,
  }
}

describe('engine/event-detector: computeTopicHealth', () => {
  test('classifies core, optional, and excluded topics accurately and preserves timestamps', () => {
    const state = makeBaseState({
      TimingData: { Withheld: true, Lines: {} },
      TimingAppData: { Lines: {} },
      TopThree: { Withheld: false, Lines: [] },
    })

    const h1 = computeTopicHealth(state, undefined, 1000)

    for (const topic of PUBLIC_CORE_TOPICS) {
      expect(h1[topic]?.category).toBe('core')
    }
    for (const topic of OPTIONAL_GUARDED_TOPICS) {
      expect(h1[topic]?.category).toBe('optional')
    }
    for (const topic of EXCLUDED_PAYWALLED_TOPICS) {
      expect(h1[topic]?.category).toBe('excluded')
      expect(h1[topic]?.status).toBe('missing')
      expect(h1[topic]?.lastUpdatedAtMs).toBeNull()
    }

    expect(h1.TrackStatus?.status).toBe('present')
    expect(h1.TrackStatus?.lastUpdatedAtMs).toBe(1000)
    expect(h1.RaceControlMessages?.status).toBe('empty')
    expect(h1.TimingData?.status).toBe('withheld')
    expect(h1.TimingAppData?.status).toBe('empty')
    expect(h1.TimingStats?.status).toBe('missing')
    expect(h1.TopThree?.status).toBe('empty')

    // Subsequent update changing only TrackStatus updates only TrackStatus timestamp
    const state2 = makeBaseState({
      ...state,
      TrackStatus: { Status: '4', Message: 'SCDeployed' },
    })
    const h2 = computeTopicHealth(state2, h1, 2500)
    expect(h2.TrackStatus?.lastUpdatedAtMs).toBe(2500)
    expect(h2.DriverList?.lastUpdatedAtMs).toBe(1000)
  })
})

describe('engine/event-detector: mapTrackStatusToFlag', () => {
  test('maps TrackStatus codes and distinguishes YELLOW vs doubleYELLOW without Category:Other false positives', () => {
    expect(mapTrackStatusToFlag({ Status: '1' }, { Messages: [] })).toBe('clear')
    expect(mapTrackStatusToFlag({ Status: '4' }, { Messages: [] })).toBe('sc')
    expect(mapTrackStatusToFlag({ Status: '5' }, { Messages: [] })).toBe('red')
    expect(mapTrackStatusToFlag({ Status: '6' }, { Messages: [] })).toBe('vsc')
    expect(mapTrackStatusToFlag({ Status: '7' }, { Messages: [] })).toBe('vsc_ending')

    expect(
      mapTrackStatusToFlag(
        { Status: '2' },
        { Messages: [{ Category: 'Flag', Flag: 'YELLOW', Scope: 'Sector', Message: 'YELLOW IN SECTOR 1' }] },
      ),
    ).toBe('yellow')

    expect(
      mapTrackStatusToFlag(
        { Status: '2' },
        { Messages: [{ Category: 'Flag', Flag: 'DOUBLE YELLOW', Scope: 'Sector', Message: 'DOUBLE YELLOW IN SECTOR 7' }] },
      ),
    ).toBe('double_yellow')

    expect(
      mapTrackStatusToFlag(
        { Status: '3' },
        { Messages: [{ Category: 'Flag', Message: 'DOUBLE YELLOW IN TRACK SECTOR 4' }] },
      ),
    ).toBe('double_yellow')

    // Negative test: Interlagos i=78 Category: 'Other' lap-deletion mentioning DOUBLE YELLOW
    expect(
      mapTrackStatusToFlag(
        { Status: '2' },
        {
          Messages: [
            { Category: 'Flag', Flag: 'YELLOW', Scope: 'Sector', Message: 'YELLOW IN TRACK SECTOR 3' },
            {
              Category: 'Other',
              Lap: 0,
              Message: 'CAR 18 (STR) TIME 1:42.680 DELETED - DOUBLE YELLOW AT TURN 3 LAP 4 16:29:11',
            },
          ],
        },
      ),
    ).toBe('yellow')
  })

  test('latches chequered across post-chequered yellow and unlatches on GREEN LIGHT - PIT EXIT OPEN', () => {
    const cheqMessages = {
      Messages: [
        { Category: 'Flag', Flag: 'CHEQUERED', Scope: 'Track', Message: 'CHEQUERED FLAG' },
        { Category: 'Flag', Flag: 'YELLOW', Scope: 'Sector', Message: 'YELLOW IN SECTOR 9' },
      ],
    }
    expect(mapTrackStatusToFlag({ Status: '2' }, cheqMessages, 'clear')).toBe('chequered')

    const unlatchedMessages = {
      Messages: [
        ...cheqMessages.Messages,
        { Category: 'Flag', Flag: 'GREEN', Scope: 'Track', Message: 'GREEN LIGHT - PIT EXIT OPEN' },
      ],
    }
    expect(mapTrackStatusToFlag({ Status: '1' }, unlatchedMessages, 'chequered')).toBe('clear')
  })
})

describe('engine/event-detector: classifyRaceControlMessage', () => {
  test('classifies P0-P3 messages accurately and avoids common false positives', () => {
    expect(classifyRaceControlMessage({ Category: 'Flag', Flag: 'RED', Message: 'RED FLAG' })).toEqual({
      kind: 'RED_FLAG',
      priority: 0,
    })
    expect(classifyRaceControlMessage({ Category: 'Other', Message: 'RED FLAG - RACE SUSPENDED' })).toEqual({
      kind: 'RED_FLAG',
      priority: 0,
    })

    expect(classifyRaceControlMessage({ Category: 'SafetyCar', Message: 'SAFETY CAR DEPLOYED' })).toEqual({
      kind: 'SAFETY_CAR',
      priority: 0,
    })
    // Negative check: SAFETY CAR LIGHTS ON in Category: 'Other' is NOT a Safety Car deployment
    expect(classifyRaceControlMessage({ Category: 'Other', Message: 'SAFETY CAR LIGHTS ON' })).toEqual({
      kind: 'OTHER',
      priority: 3,
    })

    expect(classifyRaceControlMessage({ Category: 'SafetyCar', Message: 'VSC DEPLOYED' })).toEqual({
      kind: 'VSC',
      priority: 1,
    })
    expect(classifyRaceControlMessage({ Category: 'SafetyCar', Message: 'VIRTUAL SAFETY CAR ENDING' })).toEqual({
      kind: 'VSC',
      priority: 1,
    })

    expect(
      classifyRaceControlMessage({
        Category: 'Other',
        Message: 'FIA STEWARDS: 10 SECOND TIME PENALTY FOR CAR 43 (COL)',
      }),
    ).toEqual({ kind: 'PENALTY', priority: 1 })
    // Negative check: PENALTY SERVED is not a fresh penalty
    expect(
      classifyRaceControlMessage({
        Category: 'Other',
        Message: 'FIA STEWARDS: PENALTY SERVED - DRIVE THROUGH PENALTY FOR CAR 41 (LIN)',
      }),
    ).toEqual({ kind: 'OTHER', priority: 3 })

    expect(
      classifyRaceControlMessage({
        Category: 'Other',
        Message: 'FIA STEWARDS: TURN 14 INCIDENT INVOLVING CAR 41 (LIN) UNDER INVESTIGATION',
      }),
    ).toEqual({ kind: 'INVESTIGATION', priority: 2 })
    expect(
      classifyRaceControlMessage({
        Category: 'Other',
        Message: 'INCIDENT INVOLVING CAR 87 (BEA) NOTED - REVERSING IN THE PIT LANE',
      }),
    ).toEqual({ kind: 'INVESTIGATION', priority: 2 })
    // Negative check: NO FURTHER INVESTIGATION is not an active investigation
    expect(
      classifyRaceControlMessage({
        Category: 'Other',
        Message: 'FIA STEWARDS: INCIDENT INVOLVING CAR 23 (ALB) REVIEWED NO FURTHER INVESTIGATION',
      }),
    ).toEqual({ kind: 'OTHER', priority: 3 })

    expect(
      classifyRaceControlMessage({ Category: 'Other', Message: 'PIT EXIT CLOSED' }),
    ).toEqual({ kind: 'PIT', priority: 2 })

    expect(
      classifyRaceControlMessage({ Category: 'Other', Message: 'DRS ENABLED' }),
    ).toEqual({ kind: 'DRS', priority: 3 })

    expect(
      classifyRaceControlMessage({
        Category: 'Other',
        Message: 'CAR 87 (BEA) LAP DELETED - TRACK LIMITS AT TURN 12 LAP 11 (PIT)',
      }),
    ).toEqual({ kind: 'TRACK_LIMITS', priority: 3 })

    expect(
      classifyRaceControlMessage({ Category: 'Flag', Flag: 'BLUE', Scope: 'Driver', Message: 'BLUE FLAG FOR CAR 10' }),
    ).toEqual({ kind: 'FLAG', priority: 3, isBlueFlag: true })

    expect(
      classifyRaceControlMessage({ Category: 'Other', Message: 'EXTRA FORMATION LAP' }),
    ).toEqual({ kind: 'FLAG', priority: 3, isFormationLap: true })
  })
})

describe('engine/event-detector: EventDetector state machine', () => {
  test('emits NONE on clear startup and GREEN for greenClearMs on hazard -> clear, cancelled by new hazard', () => {
    const detector = new EventDetector()
    const cfg = makeConfig({}, { greenClearMs: 4000 })

    // Startup in clear -> NONE (never GREEN)
    const initRes = detector.process(makeBaseState(), 1000, cfg)
    expect(initRes.trackFlag).toBe('clear')
    expect(initRes.liveOverlayFlag).toBe('NONE')
    expect(initRes.alerts).toEqual([])

    // Hazard -> VSC
    const vscRes = detector.process(
      makeBaseState({ TrackStatus: { Status: '6', Message: 'VSCDeployed' } }),
      2000,
      cfg,
    )
    expect(vscRes.trackFlag).toBe('vsc')
    expect(vscRes.liveOverlayFlag).toBe('VSC')

    // Clear -> GREEN for 4000ms (until 7000ms)
    const clearRes = detector.process(
      makeBaseState({ TrackStatus: { Status: '1', Message: 'AllClear' } }),
      3000,
      cfg,
    )
    expect(clearRes.trackFlag).toBe('clear')
    expect(clearRes.liveOverlayFlag).toBe('GREEN')

    expect(detector.tick(6999, cfg).liveOverlayFlag).toBe('GREEN')
    expect(detector.tick(7000, cfg).liveOverlayFlag).toBe('NONE')

    // Hazard -> Clear -> New hazard before greenClearMs cancels green timer immediately
    detector.process(makeBaseState({ TrackStatus: { Status: '4', Message: 'SCDeployed' } }), 8000, cfg)
    const green2 = detector.process(makeBaseState({ TrackStatus: { Status: '1', Message: 'AllClear' } }), 9000, cfg)
    expect(green2.liveOverlayFlag).toBe('GREEN')

    const cancelledByYellow = detector.process(
      makeBaseState({ TrackStatus: { Status: '2', Message: 'Yellow' } }),
      10500,
      cfg,
    )
    expect(cancelledByYellow.liveOverlayFlag).toBe('YELLOW')
    expect(detector.tick(15000, cfg).liveOverlayFlag).toBe('YELLOW')
  })

  test('LIGHT emits only FORMATION LAP, OFF, and optional BLUE (never START)', () => {
    const detector = new EventDetector({ blueLightDurationMs: 3000 })
    const cfgDefault = makeConfig({ blueFlag: false })
    const cfgBlue = makeConfig({ blueFlag: true })

    const r0 = detector.process(makeBaseState(), 0, cfgDefault)
    expect(r0.liveOverlayLight).toBe('OFF')

    // Formation lap -> FORMATION LAP
    const rForm = detector.process(
      makeBaseState({
        RaceControlMessages: {
          Messages: [{ Utc: 't1', Lap: 1, Category: 'Other', Message: 'FORMATION LAP' }],
        },
      }),
      1000,
      cfgDefault,
    )
    expect(rForm.liveOverlayLight).toBe('FORMATION LAP')

    // STANDING START / RACE START -> OFF (NEVER 'START'!)
    const rStart = detector.process(
      makeBaseState({
        RaceControlMessages: {
          Messages: [
            { Utc: 't1', Lap: 1, Category: 'Other', Message: 'FORMATION LAP' },
            { Utc: 't2', Lap: 1, Category: 'Other', Message: 'STANDING START' },
            { Utc: 't3', Lap: 1, Category: 'Other', Message: 'RACE START' },
          ],
        },
      }),
      2000,
      cfgDefault,
    )
    expect(rStart.liveOverlayLight).toBe('OFF')
    expect(rStart.liveOverlayLight).not.toBe('START')

    // Blue flag ignored when filters.blueFlag === false
    const rBlueDisabled = detector.process(
      makeBaseState({
        RaceControlMessages: {
          Messages: [
            { Utc: 't1', Lap: 1, Category: 'Other', Message: 'FORMATION LAP' },
            { Utc: 't2', Lap: 1, Category: 'Other', Message: 'STANDING START' },
            { Utc: 't3', Lap: 1, Category: 'Other', Message: 'RACE START' },
            { Utc: 't4', Lap: 5, Category: 'Flag', Flag: 'BLUE', Scope: 'Driver', Message: 'BLUE FLAG FOR CAR 10' },
          ],
        },
      }),
      3000,
      cfgDefault,
    )
    expect(rBlueDisabled.liveOverlayLight).toBe('OFF')
    expect(rBlueDisabled.alerts.some((a) => a.kind === 'FLAG')).toBe(false)

    // Blue flag activates BLUE when filters.blueFlag === true and expires via tick()
    const rBlueEnabled = detector.process(
      makeBaseState({
        RaceControlMessages: {
          Messages: [
            { Utc: 't1', Lap: 1, Category: 'Other', Message: 'FORMATION LAP' },
            { Utc: 't2', Lap: 1, Category: 'Other', Message: 'STANDING START' },
            { Utc: 't3', Lap: 1, Category: 'Other', Message: 'RACE START' },
            { Utc: 't4', Lap: 5, Category: 'Flag', Flag: 'BLUE', Scope: 'Driver', Message: 'BLUE FLAG FOR CAR 10' },
            { Utc: 't5', Lap: 6, Category: 'Flag', Flag: 'BLUE', Scope: 'Driver', Message: 'BLUE FLAG FOR CAR 18' },
          ],
        },
      }),
      4000,
      cfgBlue,
    )
    expect(rBlueEnabled.liveOverlayLight).toBe('BLUE')
    expect(rBlueEnabled.alerts.some((a) => a.kind === 'FLAG')).toBe(true)
    expect(detector.tick(6999, cfgBlue).liveOverlayLight).toBe('BLUE')
    expect(detector.tick(7000, cfgBlue).liveOverlayLight).toBe('OFF')
  })

  test('Fastest Lap guard enforces Race Lap < 3, Qualifying Lap 2 allowed, cooldown, and Withheld skip', () => {
    const detector = new EventDetector({ fastestLapCooldownMs: 5000 })
    const cfg = makeConfig({ fastestLap: true })

    detector.process(makeBaseState(), 0, cfg)

    // Race Lap 2 -> ignored
    const raceLap2 = detector.process(
      makeBaseState({
        LapCount: { CurrentLap: 2, TotalLaps: 50 },
        TimingData: {
          Withheld: false,
          Lines: {
            '1': { RacingNumber: '1', NumberOfLaps: 2, LastLapTime: { Value: '1:20.000', OverallFastest: true } },
          },
        },
      }),
      10_000,
      cfg,
    )
    expect(raceLap2.fastestLap).toBeNull()
    expect(raceLap2.alerts).toEqual([])

    // Race Lap 3 -> emitted
    const raceLap3 = detector.process(
      makeBaseState({
        LapCount: { CurrentLap: 3, TotalLaps: 50 },
        TimingData: {
          Withheld: false,
          Lines: {
            '1': { RacingNumber: '1', NumberOfLaps: 3, LastLapTime: { Value: '1:18.500', OverallFastest: true } },
          },
        },
      }),
      20_000,
      cfg,
    )
    expect(raceLap3.fastestLap?.driverTla).toBe('NOR')
    expect(raceLap3.alerts.length).toBe(1)
    expect(raceLap3.alerts[0]?.kind).toBe('FASTEST_LAP')
    expect(raceLap3.alerts[0]?.priority).toBe(1)

    // Cooldown (< 5000ms) suppresses alert while updating fastestLap metadata
    const withinCooldown = detector.process(
      makeBaseState({
        LapCount: { CurrentLap: 3, TotalLaps: 50 },
        TimingData: {
          Withheld: false,
          Lines: {
            '3': { RacingNumber: '3', NumberOfLaps: 3, LastLapTime: { Value: '1:18.100', OverallFastest: true } },
          },
        },
      }),
      23_000,
      cfg,
    )
    expect(withinCooldown.fastestLap?.driverTla).toBe('VER')
    expect(withinCooldown.alerts).toEqual([])

    // After cooldown (>= 5000ms), new fastest lap emits again
    const afterCooldown = detector.process(
      makeBaseState({
        LapCount: { CurrentLap: 4, TotalLaps: 50 },
        TimingData: {
          Withheld: false,
          Lines: {
            '16': { RacingNumber: '16', NumberOfLaps: 4, LastLapTime: { Value: '1:17.900', OverallFastest: true } },
          },
        },
      }),
      25_500,
      cfg,
    )
    expect(afterCooldown.alerts.length).toBe(1)
    expect(afterCooldown.alerts[0]?.driverTla).toBe('LEC')

    // Withheld: true skips cleanly
    const withheld = detector.process(
      makeBaseState({
        TimingData: {
          Withheld: true,
          Lines: {
            '1': { RacingNumber: '1', NumberOfLaps: 5, LastLapTime: { Value: '1:15.000', OverallFastest: true } },
          },
        },
      }),
      35_000,
      cfg,
    )
    expect(withheld.alerts).toEqual([])
    expect(withheld.fastestLap?.driverTla).toBe('LEC')

    // Qualifying allows Lap 2
    detector.reset()
    detector.process(
      makeBaseState({ SessionInfo: { Name: 'Qualifying', Type: 'Qualifying' } }),
      0,
      cfg,
    )
    const qualiLap2 = detector.process(
      makeBaseState({
        SessionInfo: { Name: 'Qualifying', Type: 'Qualifying' },
        TimingData: {
          Withheld: false,
          Lines: {
            '3': { RacingNumber: '3', NumberOfLaps: 2, LastLapTime: { Value: '1:37.932', OverallFastest: true } },
          },
        },
      }),
      10_000,
      cfg,
    )
    expect(qualiLap2.fastestLap?.lap).toBe(2)
    expect(qualiLap2.alerts.length).toBe(1)
    expect(qualiLap2.alerts[0]?.kind).toBe('FASTEST_LAP')
  })

  test('does not flip-flop FASTEST_LAP when >= 2 drivers simultaneously hold OverallFastest: true', () => {
    const detector = new EventDetector({ fastestLapCooldownMs: 5000 })
    const cfg = makeConfig({ fastestLap: true })
    const driverList = {
      '1': { RacingNumber: '1', Tla: 'VER', TeamName: 'Red Bull Racing', TeamColour: '3671C6' },
      '3': { RacingNumber: '3', Tla: 'RIC', TeamName: 'RB', TeamColour: '6692FF' },
      '16': { RacingNumber: '16', Tla: 'LEC', TeamName: 'Ferrari', TeamColour: 'E80020' },
    }

    detector.process(makeBaseState({ DriverList: driverList }), 0, cfg)

    // t=10_000: Driver 1 (VER, 1:20.000, Lap 4) gets OverallFastest: true
    const r1 = detector.process(
      makeBaseState({
        DriverList: driverList,
        LapCount: { CurrentLap: 4, TotalLaps: 50 },
        TimingData: {
          Withheld: false,
          Lines: {
            '1': { RacingNumber: '1', NumberOfLaps: 4, LastLapTime: { Value: '1:20.000', OverallFastest: true } },
          },
        },
      }),
      10_000,
      cfg,
    )
    expect(r1.fastestLap?.driverTla).toBe('VER')
    expect(r1.alerts.map((a) => `${a.kind}:${a.driverTla}`)).toEqual(['FASTEST_LAP:VER'])

    // t=16_000: Driver 16 (LEC, 1:19.500, Lap 4) gets OverallFastest: true while Driver 1 retains OverallFastest: true
    const overlappingState = makeBaseState({
      DriverList: driverList,
      LapCount: { CurrentLap: 4, TotalLaps: 50 },
      TimingData: {
        Withheld: false,
        Lines: {
          '1': { RacingNumber: '1', NumberOfLaps: 4, LastLapTime: { Value: '1:20.000', OverallFastest: true } },
          '16': { RacingNumber: '16', NumberOfLaps: 4, LastLapTime: { Value: '1:19.500', OverallFastest: true } },
        },
      },
    })
    const r2 = detector.process(overlappingState, 16_000, cfg)
    expect(r2.fastestLap?.driverTla).toBe('LEC')
    expect(r2.fastestLap?.lapTime).toBe('1:19.500')
    expect(r2.alerts.map((a) => `${a.kind}:${a.driverTla}`)).toEqual(['FASTEST_LAP:LEC'])

    // Repeated calls with unchanged TimingData past fastestLapCooldownMs emit ZERO alerts and keep LEC
    for (const ts of [22_000, 28_000, 34_000]) {
      const rUnchanged = detector.process(overlappingState, ts, cfg)
      expect(rUnchanged.alerts).toEqual([])
      expect(rUnchanged.fastestLap?.driverTla).toBe('LEC')
      expect(rUnchanged.fastestLap?.lapTime).toBe('1:19.500')
    }

    // Genuinely new faster lap by VER (1:19.200, Lap 5) still emits cleanly
    const r3 = detector.process(
      makeBaseState({
        DriverList: driverList,
        LapCount: { CurrentLap: 5, TotalLaps: 50 },
        TimingData: {
          Withheld: false,
          Lines: {
            '1': { RacingNumber: '1', NumberOfLaps: 5, LastLapTime: { Value: '1:19.200', OverallFastest: true } },
            '16': { RacingNumber: '16', NumberOfLaps: 4, LastLapTime: { Value: '1:19.500', OverallFastest: true } },
          },
        },
      }),
      40_000,
      cfg,
    )
    expect(r3.fastestLap?.driverTla).toBe('VER')
    expect(r3.fastestLap?.lapTime).toBe('1:19.200')
    expect(r3.alerts.map((a) => `${a.kind}:${a.driverTla}`)).toEqual(['FASTEST_LAP:VER'])

    // Simultaneous multi-candidate frame selects the fastest parsed lap time and does not re-emit slower stale ones
    detector.reset()
    detector.process(makeBaseState({ DriverList: driverList }), 0, cfg)
    const multiState = makeBaseState({
      DriverList: driverList,
      LapCount: { CurrentLap: 4, TotalLaps: 50 },
      TimingData: {
        Withheld: false,
        Lines: {
          '1': { RacingNumber: '1', NumberOfLaps: 4, LastLapTime: { Value: '1:20.000', OverallFastest: true } },
          '3': { RacingNumber: '3', NumberOfLaps: 4, LastLapTime: { Value: '1:19.800', OverallFastest: true } },
          '16': { RacingNumber: '16', NumberOfLaps: 4, LastLapTime: { Value: '1:19.500', OverallFastest: true } },
        },
      },
    })
    const rMulti = detector.process(multiState, 10_000, cfg)
    expect(rMulti.fastestLap?.driverTla).toBe('LEC')
    expect(rMulti.fastestLap?.lapTime).toBe('1:19.500')
    expect(rMulti.alerts.map((a) => `${a.kind}:${a.driverTla}`)).toEqual(['FASTEST_LAP:LEC'])
    expect(detector.process(multiState, 20_000, cfg).alerts).toEqual([])
  })

  test('rain hysteresis suppresses rapid flapping and degrades gracefully without optional topics', () => {
    const detector = new EventDetector({ rainCooldownMs: 60_000 })
    const cfg = makeConfig({ rain: true })

    // Core-only state (missing all optional topics TimingData, TimingAppData, TimingStats, TopThree)
    const coreOnly = {
      SessionInfo: { Name: 'Race', Type: 'Race' },
      SessionStatus: { Status: 'Started' },
      TrackStatus: { Status: '1', Message: 'AllClear' },
      LapCount: { CurrentLap: 1, TotalLaps: 50 },
      WeatherData: { Rainfall: '0' },
      DriverList: {},
      RaceControlMessages: { Messages: [] },
    }
    const r0 = detector.process(coreOnly, 0, cfg)
    expect(r0.topicHealth.TimingData?.status).toBe('missing')
    expect(r0.rainfall).toBe(false)

    // Dry -> Wet triggers RAIN P2
    const r1 = detector.process({ ...coreOnly, WeatherData: { Rainfall: '1' } }, 10_000, cfg)
    expect(r1.rainfall).toBe(true)
    expect(r1.alerts.length).toBe(1)
    expect(r1.alerts[0]?.kind).toBe('RAIN')
    expect(r1.alerts[0]?.priority).toBe(2)

    // Flap 1 -> 0 -> 1 inside 60s cooldown does NOT emit duplicate RAIN
    detector.process({ ...coreOnly, WeatherData: { Rainfall: '0' } }, 20_000, cfg)
    const rFlap = detector.process({ ...coreOnly, WeatherData: { Rainfall: '1' } }, 30_000, cfg)
    expect(rFlap.alerts).toEqual([])

    // After cooldown expires, new 0 -> 1 emits RAIN again
    detector.process({ ...coreOnly, WeatherData: { Rainfall: '0' } }, 65_000, cfg)
    const rAfter = detector.process({ ...coreOnly, WeatherData: { Rainfall: '1' } }, 75_000, cfg)
    expect(rAfter.alerts.length).toBe(1)
    expect(rAfter.alerts[0]?.kind).toBe('RAIN')
  })

  test('seeds initial RC messages cleanly and deduplicates repeated RC entries', () => {
    const detector = new EventDetector()
    const initialWithHistory = makeBaseState({
      RaceControlMessages: {
        Messages: [
          { Utc: '2026-08-23T12:00:00Z', Lap: 1, Category: 'SafetyCar', Message: 'VSC DEPLOYED' },
        ],
      },
    })

    // First frame seeds baseline without historical alert flood
    const r0 = detector.process(initialWithHistory, 0)
    expect(r0.alerts).toEqual([])

    // Re-processing identical state emits zero alerts
    const rDup = detector.process(initialWithHistory, 1000)
    expect(rDup.alerts).toEqual([])

    // New RC message emits once, repeated call deduplicates
    const withNew = makeBaseState({
      RaceControlMessages: {
        Messages: [
          { Utc: '2026-08-23T12:00:00Z', Lap: 1, Category: 'SafetyCar', Message: 'VSC DEPLOYED' },
          { Utc: '2026-08-23T12:05:00Z', Lap: 3, Category: 'Flag', Flag: 'RED', Message: 'RED FLAG' },
        ],
      },
    })
    const r1 = detector.process(withNew, 2000)
    expect(r1.alerts.length).toBe(1)
    expect(r1.alerts[0]?.kind).toBe('RED_FLAG')

    const r2 = detector.process(withNew, 3000)
    expect(r2.alerts).toEqual([])
  })

  test('respects every AlertFilterConfig toggle across RC, Rain, and Fastest Lap', () => {
    const detector = new EventDetector()
    const allOff = makeConfig({
      fastestLap: false,
      rain: false,
      drs: false,
      penalties: false,
      investigations: false,
      trackLimits: false,
      pitStops: false,
      blueFlag: false,
    })

    detector.process(makeBaseState(), 0, allOff)

    const noisyState = makeBaseState({
      LapCount: { CurrentLap: 5, TotalLaps: 50 },
      WeatherData: { Rainfall: '1', TrackTemp: '28', AirTemp: '19' },
      TimingData: {
        Withheld: false,
        Lines: {
          '1': { RacingNumber: '1', NumberOfLaps: 5, LastLapTime: { Value: '1:15.000', OverallFastest: true } },
        },
      },
      RaceControlMessages: {
        Messages: [
          { Utc: 'u1', Lap: 5, Category: 'Other', Message: 'DRS ENABLED' },
          { Utc: 'u2', Lap: 5, Category: 'Other', Message: 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 1 (NOR)' },
          { Utc: 'u3', Lap: 5, Category: 'Other', Message: 'FIA STEWARDS: INCIDENT INVOLVING CAR 3 (VER) UNDER INVESTIGATION' },
          { Utc: 'u4', Lap: 5, Category: 'Other', Message: 'CAR 16 (LEC) TIME 1:16.000 DELETED - TRACK LIMITS AT TURN 1' },
          { Utc: 'u5', Lap: 5, Category: 'Other', Message: 'PIT EXIT CLOSED' },
          { Utc: 'u6', Lap: 5, Category: 'Flag', Flag: 'BLUE', Scope: 'Driver', Message: 'BLUE FLAG FOR CAR 16' },
          { Utc: 'u7', Lap: 5, Category: 'SafetyCar', Message: 'VSC DEPLOYED' },
        ],
      },
    })

    const resOff = detector.process(noisyState, 10_000, allOff)
    // Only VSC (unfiltered P1) should emit; all filtered categories are suppressed
    expect(resOff.alerts.map((a) => a.kind)).toEqual(['VSC'])
    expect(resOff.liveOverlayLight).toBe('OFF')

    // Now re-run from fresh detector with all filters enabled
    detector.reset()
    const allOn = makeConfig({
      fastestLap: true,
      rain: true,
      drs: true,
      penalties: true,
      investigations: true,
      trackLimits: true,
      pitStops: true,
      blueFlag: true,
    })
    detector.process(makeBaseState(), 0, allOn)
    const resOn = detector.process(noisyState, 10_000, allOn)
    const kinds = new Set(resOn.alerts.map((a) => a.kind))
    expect(kinds.has('DRS')).toBe(true)
    expect(kinds.has('PENALTY')).toBe(true)
    expect(kinds.has('INVESTIGATION')).toBe(true)
    expect(kinds.has('TRACK_LIMITS')).toBe(true)
    expect(kinds.has('PIT')).toBe(true)
    expect(kinds.has('FLAG')).toBe(true)
    expect(kinds.has('VSC')).toBe(true)
    expect(kinds.has('RAIN')).toBe(true)
    expect(kinds.has('FASTEST_LAP')).toBe(true)
    expect(resOn.liveOverlayLight).toBe('BLUE')
  })
})

describe('Phase D1 Full Pipeline Replay: 2026 JSONL Fixtures', () => {
  test('replays zandvoort-2026-race.jsonl through merger -> DelayBuffer -> EventDetector -> AlertQueue', () => {
    const frames = loadJsonl('tests/fixtures/zandvoort-2026-race.jsonl')
    const buffer = new DelayBuffer({ delaySec: 25 })
    const detector = new EventDetector({ fastestLapCooldownMs: 5000, rainCooldownMs: 300_000 })
    const queue = new AlertQueue()

    let mergedState = {}
    const allAlerts = []
    const seenAlertIds = new Set()
    const lightValues = new Set()
    let flagAtPostChequeredYellow = null
    let lastDetection = null

    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i]
      mergedState = applyReplayFrame(mergedState, frame)
      buffer.push(mergedState, frame.offsetMs)

      for (const due of buffer.drainDue(frame.offsetMs)) {
        const res = detector.process(due.state, due.receivedAtMs + 25_000, DEFAULT_DIRECTOR_CONFIG)
        lastDetection = res
        lightValues.add(res.liveOverlayLight)
        for (const alert of res.alerts) {
          expect(seenAlertIds.has(alert.id)).toBe(false)
          seenAlertIds.add(alert.id)
          allAlerts.push(alert)
          const qSnap = queue.enqueue(alert, alert.createdAtMs)
          expect(qSnap.queueLength).toBeLessThanOrEqual(DEFAULT_DIRECTOR_CONFIG.maxAlertQueue)
        }
        queue.tick(due.receivedAtMs + 25_000)
        if (due.seq === 724) {
          // frame index 723 is seq 724 (post-chequered TrackStatus: "2")
          flagAtPostChequeredYellow = res.liveOverlayFlag
        }
      }
    }

    // Drain remaining buffered frames after end of replay
    const endMs = frames[frames.length - 1].offsetMs + 30_000
    for (const due of buffer.drainDue(endMs)) {
      const res = detector.process(due.state, due.receivedAtMs + 25_000, DEFAULT_DIRECTOR_CONFIG)
      lastDetection = res
      lightValues.add(res.liveOverlayLight)
      for (const alert of res.alerts) {
        expect(seenAlertIds.has(alert.id)).toBe(false)
        seenAlertIds.add(alert.id)
        allAlerts.push(alert)
        queue.enqueue(alert, alert.createdAtMs)
      }
      if (due.seq === 724) {
        flagAtPostChequeredYellow = res.liveOverlayFlag
      }
    }

    // LIGHT never emits 'START'
    expect(lightValues.has('START')).toBe(false)

    // Race Lap 2 fastest lap (i=173, VER 2:03.197) must be ignored
    expect(allAlerts.some((a) => a.kind === 'FASTEST_LAP' && a.lap === 2)).toBe(false)
    // Fastest laps on Lap 5 (i=259, 261, 263 within 1135ms) must only emit once due to 5000ms cooldown
    const lap5Fastest = allAlerts.filter((a) => a.kind === 'FASTEST_LAP' && a.lap === 5)
    expect(lap5Fastest.length).toBe(1)

    // SAFETY CAR LIGHTS ON must NOT produce SAFETY_CAR alert
    expect(allAlerts.some((a) => a.kind === 'SAFETY_CAR')).toBe(false)

    // VSC, RED_FLAG, PENALTY (no PENALTY SERVED), INVESTIGATION (no NO FURTHER INVESTIGATION), RAIN must be present
    expect(allAlerts.some((a) => a.kind === 'VSC')).toBe(true)
    expect(allAlerts.some((a) => a.kind === 'RED_FLAG')).toBe(true)
    const penalties = allAlerts.filter((a) => a.kind === 'PENALTY')
    expect(penalties.length).toBe(5)
    expect(penalties.some((a) => a.body.includes('PENALTY SERVED'))).toBe(false)
    const investigations = allAlerts.filter((a) => a.kind === 'INVESTIGATION')
    expect(investigations.length).toBeGreaterThanOrEqual(8)
    expect(investigations.some((a) => a.body.includes('NO FURTHER INVESTIGATION'))).toBe(false)
    expect(allAlerts.some((a) => a.kind === 'RAIN')).toBe(true)

    // Post-chequered TrackStatus: "2" at i=723 keeps Chequered Flag latched
    expect(flagAtPostChequeredYellow).toBe('Chequered Flag')
    expect(lastDetection?.liveOverlayFlag).toBe('Chequered Flag')
  })

  test('replays interlagos-2026-quali.jsonl cleanly including mid-race Spoiler Shield delay adjustments without duplicate alerts', () => {
    const frames = loadJsonl('tests/fixtures/interlagos-2026-quali.jsonl')

    const runReplay = (withMidRaceDelayAdjustments, fastestLapCooldownMs = 5000) => {
      const buffer = new DelayBuffer({ delaySec: 25 })
      const detector = new EventDetector({ fastestLapCooldownMs, rainCooldownMs: 300_000 })
      const queue = new AlertQueue()

      let mergedState = {}
      const alerts = []
      const seenIds = new Set()
      const flagBySeq = new Map()
      const fastestBySeq = new Map()
      const lightValues = new Set()

      for (let i = 0; i < frames.length; i++) {
        const frame = frames[i]
        mergedState = applyReplayFrame(mergedState, frame)
        buffer.push(mergedState, frame.offsetMs)

        // Mid-race Spoiler Shield cursor adjustments: 25s -> 60s -> 15s -> 45s -> 25s
        if (withMidRaceDelayAdjustments) {
          if (i === 80) buffer.setDelaySec(60)
          if (i === 140) buffer.setDelaySec(15)
          if (i === 230) buffer.setDelaySec(45)
          if (i === 310) buffer.setDelaySec(25)
        }

        for (const due of buffer.drainDue(frame.offsetMs)) {
          const res = detector.process(due.state, due.receivedAtMs, DEFAULT_DIRECTOR_CONFIG)
          flagBySeq.set(due.seq, res.liveOverlayFlag)
          fastestBySeq.set(due.seq, res.fastestLap)
          lightValues.add(res.liveOverlayLight)
          for (const alert of res.alerts) {
            expect(seenIds.has(alert.id)).toBe(false)
            seenIds.add(alert.id)
            alerts.push(alert)
            queue.enqueue(alert, due.receivedAtMs)
          }
        }
      }

      const endMs = frames[frames.length - 1].offsetMs + 120_000
      for (const due of buffer.drainDue(endMs)) {
        const res = detector.process(due.state, due.receivedAtMs, DEFAULT_DIRECTOR_CONFIG)
        flagBySeq.set(due.seq, res.liveOverlayFlag)
        fastestBySeq.set(due.seq, res.fastestLap)
        lightValues.add(res.liveOverlayLight)
        for (const alert of res.alerts) {
          expect(seenIds.has(alert.id)).toBe(false)
          seenIds.add(alert.id)
          alerts.push(alert)
          queue.enqueue(alert, due.receivedAtMs)
        }
      }

      return { alerts, flagBySeq, fastestBySeq, lightValues }
    }

    const baseline = runReplay(false, 5000)
    const adjusted = runReplay(true, 5000)
    const qualiFastest = runReplay(false, 4000)

    expect(baseline.lightValues.has('START')).toBe(false)
    expect(adjusted.lightValues.has('START')).toBe(false)

    // Qualifying allows Lap 2 fastest lap (i=76 -> seq 77, VER 1:37.932)
    expect(baseline.fastestBySeq.get(77)).toEqual({
      driverTla: 'VER',
      driverNumber: '3',
      lapTime: '1:37.932',
      lap: 2,
    })
    // Note: i=76 occurs 4750ms after i=74, so 5000ms cooldown suppresses alert while 4000ms emits it
    expect(qualiFastest.alerts.some((a) => a.kind === 'FASTEST_LAP' && a.lap === 2 && a.driverTla === 'VER')).toBe(true)

    // Interlagos i=78 (seq 79): lap-deletion text mentioning DOUBLE YELLOW must NOT emit doubleYELLOW
    expect(baseline.flagBySeq.get(79)).toBe('YELLOW')

    // Q1 chequered (i=200 -> seq 201) -> Q2 GREEN LIGHT unlatch (i=228 -> seq 229) -> Q2 Red (i=316 -> seq 317) -> Q3 Chequered (i=371 -> seq 372) latched across i=372 (seq 373)
    expect(baseline.flagBySeq.get(201)).toBe('Chequered Flag')
    expect(baseline.flagBySeq.get(229)).toBe('NONE')
    expect(baseline.flagBySeq.get(317)).toBe('RED')
    expect(baseline.flagBySeq.get(372)).toBe('Chequered Flag')
    expect(baseline.flagBySeq.get(373)).toBe('Chequered Flag')

    // Mid-race delay shifts produce exact same unique RC/Fastest/Rain alert IDs (zero duplicates, zero dropped)
    expect(adjusted.alerts.map((a) => a.id)).toEqual(baseline.alerts.map((a) => a.id))
  })
})
