import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_LIVEOVERLAY_MAPPING } from '../engine/types.ts'
import {
  buildWatchalongTexts,
  computeSuggestedSessionPhase,
  convertWindMsToKph,
  detectQualifyingPart,
  extrapolateRemainingClock,
  formatCompactClock,
  formatDrsZones,
  formatEventBannerDetail,
  formatLapCounter16x9,
  formatLapMeta9x16,
  formatPreraceCountdown,
  formatRainRisk,
  formatTempC,
  formatWindHumid,
  lookupCircuitMetadata,
  mapTrackFlagToRaceFlag,
  normalizeSessionCode,
} from '../engine/watchalong-2027.ts'

describe('engine/watchalong-2027 (pure Tyhad Watchalong 2027 formatters)', () => {
  test('maps TrackFlagState to 6 canonical RACE_FLAG values', () => {
    expect(mapTrackFlagToRaceFlag('clear')).toBe('CLEAR')
    expect(mapTrackFlagToRaceFlag('yellow')).toBe('YELLOW')
    expect(mapTrackFlagToRaceFlag('double_yellow')).toBe('YELLOW')
    expect(mapTrackFlagToRaceFlag('vsc')).toBe('VSC')
    expect(mapTrackFlagToRaceFlag('vsc_ending')).toBe('VSC')
    expect(mapTrackFlagToRaceFlag('sc')).toBe('SC')
    expect(mapTrackFlagToRaceFlag('red')).toBe('RED')
    expect(mapTrackFlagToRaceFlag('chequered')).toBe('CHEQUERED')
  })

  test('normalizes session codes and looks up circuit catalog with fallback', () => {
    expect(normalizeSessionCode({ Name: 'Practice 1', Type: 'Practice' })).toBe('FP1')
    expect(normalizeSessionCode({ Name: 'Practice 2', Type: 'Practice' })).toBe('FP2')
    expect(normalizeSessionCode({ Name: 'Practice 3', Type: 'Practice' })).toBe('FP3')
    expect(normalizeSessionCode({ Name: 'Sprint Qualifying', Type: 'Qualifying' })).toBe('SQ')
    expect(normalizeSessionCode({ Name: 'Sprint', Type: 'Race' })).toBe('SPRINT')
    expect(normalizeSessionCode({ Name: 'Qualifying', Type: 'Qualifying' })).toBe('QUALI')
    expect(normalizeSessionCode({ Name: 'Race', Type: 'Race' })).toBe('RACE')

    const melb = lookupCircuitMetadata({
      Meeting: { Name: 'Australian Grand Prix', Location: 'Melbourne', Circuit: { ShortName: 'Albert Park' } },
    })
    expect(melb?.gpTitle).toBe('AUSTRALIAN GRAND PRIX')
    expect(melb?.circuitLabel).toBe('ALBERT PARK · MELBOURNE')
    expect(melb?.drsZones).toBe(4)

    const fallbackTexts = buildWatchalongTexts({
      sessionInfo: {
        Name: 'Race',
        Type: 'Race',
        Meeting: { Name: 'Sepang', Location: 'Kuala Lumpur', Circuit: { ShortName: 'Sepang Int.' } },
      },
      currentLap: 34,
      totalLaps: 58,
      clockRemaining: null,
      trackTempC: '37.4',
      airTempC: '23.1',
      windKph: 11,
      humidityPct: 48,
      rainfall: false,
      drsActive: true,
      hasWeatherData: true,
      mapping: DEFAULT_LIVEOVERLAY_MAPPING,
      nowMs: 1_000_000,
    })
    expect(fallbackTexts.gpTitle).toBe('SEPANG GRAND PRIX')
    expect(fallbackTexts.circuit).toBe('SEPANG INT. · KUALA LUMPUR')
    expect(fallbackTexts.gpSession9x16).toBe('SEPANG GP · [#B8E62E]RACE[/]')
    expect(fallbackTexts.drsZones).toBe('ACTIVE')
  })

  test('formats laps, compact clock, weather (m/s -> KPH), RAIN_RISK, and DRS_ZONES', () => {
    expect(formatCompactClock('00:14:22')).toBe('14:22')
    expect(formatCompactClock('01:05:09')).toBe('1:05:09')
    expect(formatLapCounter16x9(34, 58, null)).toBe('LAP [#B8E62E]34[/] / 58')
    expect(formatLapCounter16x9(null, null, '00:14:22')).toBe('TIME [#B8E62E]14:22[/]')
    expect(formatLapMeta9x16(34, 58, null, 'SPEC 2027')).toBe('LAP 34 / 58 · SPEC 2027')
    expect(formatLapMeta9x16(null, null, '00:14:22', 'SPEC 2027')).toBe('14:22 · SPEC 2027')

    expect(formatTempC('37.44')).toBe('37.4°C')
    expect(convertWindMsToKph('3.1')).toBe(11)
    expect(formatWindHumid(11, 48)).toBe('11 KPH · 48%')
    expect(formatRainRisk(false)).toBe('DRY // CLEAR')
    expect(formatRainRisk(true)).toBe('WET // RAIN')

    expect(formatDrsZones(true, 4, '')).toBe('4 ACTIVE')
    expect(formatDrsZones(true, null, '')).toBe('ACTIVE')
    expect(formatDrsZones(false, 4, '')).toBe('DISABLED')
    expect(formatDrsZones(false, 4, '3 ZONES')).toBe('3 ZONES')
    expect(formatDrsZones(null, 4, '')).toBeNull()
    expect(formatDrsZones(null, 4, '', true)).toBe('DISABLED')

    // Session-start reset values so stale Q3/LAP text is immediately overwritten
    expect(formatLapCounter16x9(0, 72, null)).toBe('LAP [#B8E62E]0[/] / 72')
    expect(formatLapMeta9x16(0, 72, null, 'SPEC 2027')).toBe('LAP 0 / 72 · SPEC 2027')
    expect(formatLapCounter16x9(0, 0, null, { sessionCode: 'FP1' })).toBe('TIME [#B8E62E]--:--[/]')
    expect(formatLapMeta9x16(0, 0, null, 'SPEC 2027', { sessionCode: 'FP1' })).toBe('--:-- · SPEC 2027')
  })

  test('formats EVENT_BANNER details, PRERACE countdown, and phase suggestions', () => {
    expect(
      formatEventBannerDetail({
        kind: 'FASTEST_LAP',
        body: 'VER sets fastest lap 1:18.412',
        driverTla: 'VER',
        lapTime: '1:18.412',
      }),
    ).toEqual({ bannerType: 'FASTEST LAP', bannerDetail: 'VER · 1:18.412' })

    expect(
      formatEventBannerDetail({
        kind: 'PENALTY',
        body: 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 44 (HAM) - TRACK LIMITS',
        driverTla: 'HAM',
      }),
    ).toEqual({ bannerType: 'PENALTY', bannerDetail: 'HAM · +5S TRACK LIMITS' })

    const longPen1 = formatEventBannerDetail({
      kind: 'PENALTY',
      body: 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 44 (HAM) - LEAVING THE TRACK AND GAINING AN ADVANTAGE',
      driverTla: 'HAM',
    })
    expect(longPen1).toEqual({ bannerType: 'PENALTY', bannerDetail: 'HAM · +5S OFF TRACK GAIN' })
    expect(longPen1.bannerDetail.length).toBeLessThanOrEqual(28)

    const longPen2 = formatEventBannerDetail({
      kind: 'PENALTY',
      body: 'FIA STEWARDS: 10 SECOND TIME PENALTY FOR CAR 43 (COL) - CAUSING A COLLISION WITH CAR 10 (GAS)',
      driverTla: 'COL',
      driverTlas: ['COL'],
    })
    expect(longPen2).toEqual({ bannerType: 'PENALTY', bannerDetail: 'COL · +10S COLLISION' })
    expect(longPen2.bannerDetail.length).toBeLessThanOrEqual(28)

    const invMulti = formatEventBannerDetail({
      kind: 'INVESTIGATION',
      body: 'FIA STEWARDS: TURN 14 INCIDENT INVOLVING CAR 41 (LIN) AND CAR 23 (ALB) UNDER INVESTIGATION - FORCING ANOTHER DRIVER OFF THE TRACK',
      driverTla: 'LIN',
      driverTlas: ['LIN', 'ALB'],
    })
    expect(invMulti).toEqual({ bannerType: 'INVESTIGATION', bannerDetail: 'LIN/ALB · T14 FORCING OFF' })
    expect(invMulti.bannerDetail.length).toBeLessThanOrEqual(28)

    const invReverse = formatEventBannerDetail({
      kind: 'INVESTIGATION',
      body: 'INCIDENT INVOLVING CAR 87 (BEA) NOTED - REVERSING IN THE PIT LANE (14:59:59)',
      driverTla: 'BEA',
    })
    expect(invReverse).toEqual({ bannerType: 'INVESTIGATION', bannerDetail: 'BEA · PIT REVERSE' })
    expect(invReverse.bannerDetail.length).toBeLessThanOrEqual(28)

    expect(formatEventBannerDetail({ kind: 'RAIN', body: 'Rain' })).toEqual({
      bannerType: 'WEATHER',
      bannerDetail: 'WET TRACK · RAIN DETECTED',
    })

    expect(formatEventBannerDetail({ kind: 'PIT', body: 'PIT EXIT CLOSED' })).toEqual({
      bannerType: 'PIT WINDOW',
      bannerDetail: 'PIT EXIT CLOSED',
    })

    expect(formatEventBannerDetail({ kind: 'SAFETY_CAR', body: 'SC DEPLOYED' })).toEqual({})

    const startIso = '2027-03-14T04:00:00Z'
    const startMs = Date.parse(startIso)
    expect(formatPreraceCountdown(startIso, '+00:00', startMs - 750_000)).toBe('LIGHTS OUT IN 12:30')
    expect(formatPreraceCountdown(startIso, '+00:00', startMs + 1000)).toBeNull()

    expect(
      computeSuggestedSessionPhase({
        sessionStatus: 'Inactive',
        trackFlag: 'clear',
        redFlagSinceMs: null,
        nowMs: 1000,
        redFlagTalkDelaySec: 30,
      }),
    ).toBe('PRE-RACE')
    expect(
      computeSuggestedSessionPhase({
        sessionStatus: 'Started',
        trackFlag: 'red',
        redFlagSinceMs: 1000,
        nowMs: 25_000,
        redFlagTalkDelaySec: 30,
      }),
    ).toBe('LIVE')
    expect(
      computeSuggestedSessionPhase({
        sessionStatus: 'Started',
        trackFlag: 'red',
        redFlagSinceMs: 1000,
        nowMs: 31_000,
        redFlagTalkDelaySec: 30,
      }),
    ).toBe('RED FLAG TALK')
    expect(
      computeSuggestedSessionPhase({
        sessionStatus: 'Finished',
        trackFlag: 'chequered',
        redFlagSinceMs: null,
        nowMs: 50_000,
        redFlagTalkDelaySec: 30,
      }),
    ).toBe('POST-RACE')
  })

  test('formats QUALI/SQ Q1-Q3 and FP live timers, plus 3-layer detectQualifyingPart', () => {
    expect(formatLapCounter16x9(0, 0, '14:22', { sessionCode: 'QUALI', qualifyingPart: 'Q1' })).toBe(
      'Q1 · [#B8E62E]14:22[/]',
    )
    expect(
      formatLapMeta9x16(0, 0, '14:22', 'SPEC 2027', { sessionCode: 'QUALI', qualifyingPart: 'Q1' }),
    ).toBe('Q1 · 14:22 · SPEC 2027')
    expect(formatLapCounter16x9(0, 0, null, { sessionCode: 'QUALI', qualifyingPart: 'Q2' })).toBe('Q2')
    expect(formatLapCounter16x9(0, 0, '08:15', { sessionCode: 'SQ', qualifyingPart: 'SQ2' })).toBe(
      'SQ2 · [#B8E62E]08:15[/]',
    )
    expect(
      formatLapMeta9x16(0, 0, '08:15', 'SPEC 2027', { sessionCode: 'SQ', qualifyingPart: 'SQ2' }),
    ).toBe('SQ2 · 08:15 · SPEC 2027')
    expect(formatLapCounter16x9(0, 0, '42:15', { sessionCode: 'FP1' })).toBe('TIME [#B8E62E]42:15[/]')
    expect(formatLapMeta9x16(0, 0, '42:15', 'SPEC 2027', { sessionCode: 'FP1' })).toBe(
      '42:15 · SPEC 2027',
    )

    // Layer 1: TimingData.SessionPart (when not Withheld)
    expect(
      detectQualifyingPart({
        sessionCode: 'QUALI',
        timingData: { Withheld: false, SessionPart: 2 },
        sessionData: null,
        raceControlMessages: null,
      }),
    ).toBe('Q2')

    // Layer 2: SessionData.Series when TimingData is Withheld
    expect(
      detectQualifyingPart({
        sessionCode: 'SQ',
        timingData: { Withheld: true, SessionPart: 1 },
        sessionData: { Series: [{ QualifyingPart: 1 }, { QualifyingPart: 3 }] },
        raceControlMessages: null,
      }),
    ).toBe('SQ3')

    // Layer 3: RaceControlMessages fallback (explicit Q2 + chequered -> green restart without double-increment)
    expect(
      detectQualifyingPart({
        sessionCode: 'QUALI',
        timingData: null,
        sessionData: null,
        raceControlMessages: {
          Messages: [
            { Category: 'Flag', Flag: 'CHEQUERED', Message: 'CHEQUERED FLAG' },
            { Category: 'Other', Message: 'Q2 WILL START AT 16:49' },
            { Category: 'Flag', Flag: 'GREEN', Message: 'GREEN LIGHT - PIT EXIT OPEN' },
            { Category: 'SessionStatus', Message: 'SESSION STARTED' },
          ],
        },
      }),
    ).toBe('Q2')

    // Non-quali sessions return null
    expect(
      detectQualifyingPart({
        sessionCode: 'RACE',
        timingData: { SessionPart: 1 },
        sessionData: null,
        raceControlMessages: null,
      }),
    ).toBeNull()
  })

  test('extrapolates ExtrapolatedClock with Spoiler Shield delay, pause, and replay anchor', () => {
    const baseUtc = '2027-03-14T05:00:00Z'
    const baseMs = Date.parse(baseUtc)

    // Live countdown compensated by 25s Spoiler Shield (35s elapsed real - 25s delay = 10s elapsed on TV)
    expect(
      extrapolateRemainingClock({
        remaining: '00:15:00',
        utc: baseUtc,
        extrapolating: true,
        anchorNowMs: baseMs,
        nowMs: baseMs + 35_000,
        delaySec: 25,
      }),
    ).toBe('14:50')

    // Frozen when Extrapolating is false (Red Flag / break)
    expect(
      extrapolateRemainingClock({
        remaining: '00:12:34',
        utc: baseUtc,
        extrapolating: false,
        anchorNowMs: baseMs,
        nowMs: baseMs + 120_000,
        delaySec: 0,
      }),
    ).toBe('12:34')

    // Historical replay fallback uses anchorNowMs
    expect(
      extrapolateRemainingClock({
        remaining: '00:42:15',
        utc: '2020-01-01T00:00:00Z',
        extrapolating: true,
        anchorNowMs: baseMs,
        nowMs: baseMs + 15_000,
        delaySec: 25,
      }),
    ).toBe('42:00')
  })

  test('engine/watchalong-2027.ts preserves strict engine purity', () => {
    const src = readFileSync(resolve(process.cwd(), 'engine/watchalong-2027.ts'), 'utf-8')
    expect(src).not.toMatch(/from\s+['"](elysia|node:fs|fs)['"]/)
    expect(src).not.toMatch(/\b(fetch|setTimeout|setInterval|Date\.now|document|window)\b/)
  })
})
