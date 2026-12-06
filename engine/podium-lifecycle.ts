/**
 * Pure Tebak Podium Lifecycle Detector (`engine/podium-lifecycle.ts`).
 *
 * Strictly pure TypeScript: zero imports from elysia, DOM, fs, fetch, timers, or wall clocks.
 * Uses ONLY unauthenticated F1 Dash topics (`SessionInfo`, `SessionStatus`, `LapCount`,
 * `TrackStatus`, `RaceControlMessages`, `DriverList`, and guarded `TimingData`).
 */

import { mapTrackStatusToFlag } from './event-detector.ts'
import { detectScoringSessionKind } from './live-order.ts'
import type { PodiumAutoConfig, ScoringSessionKind } from './types.ts'

export interface PodiumDriverPayload {
  tla: string
  firstName?: string
  lastName?: string
  fullName?: string
}

export interface PodiumOpenPayload {
  raceId: string
  season: number | null
  round: number | null
  sessionName: string | null
  kind: ScoringSessionKind
  drivers: PodiumDriverPayload[]
  source: 'auto'
}

export interface PodiumLockPayload {
  raceId: string
  kind: ScoringSessionKind
  sessionName: string | null
  source: 'auto'
}

export interface PodiumResolvePayload {
  raceId: string
  actual: [string, string, string]
  kind: ScoringSessionKind
  sessionName: string | null
  source: 'auto'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readOptionalInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim())
    if (Number.isFinite(n)) return Math.trunc(n)
  }
  return null
}

function slugPart(value: unknown, fallback: string): string {
  const s = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
  const slug = s
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

function formatGmtOffset(gmtOffset: unknown): string | null {
  if (typeof gmtOffset !== 'string') return null
  const trimmed = gmtOffset.trim()
  if (!trimmed) return null
  const m = /^([+-]?)(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed)
  if (!m) return null
  const sign = m[1] === '-' ? '-' : '+'
  const hh = String(m[2]).padStart(2, '0')
  const mm = String(m[3]).padStart(2, '0')
  return `${sign}${hh}:${mm}`
}

/**
 * Parse `SessionInfo.StartDate` (+ optional `SessionInfo.GmtOffset`) into UTC epoch ms.
 * If `StartDate` already carries `Z` or `±HH:MM` / `±HHMM`, parse directly.
 */
export function parseSessionStartEpochMs(startDate: unknown, gmtOffset?: unknown): number | null {
  if (typeof startDate !== 'string') return null
  const raw = startDate.trim()
  if (!raw) return null

  const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
  if (hasExplicitTz) {
    const parsed = Date.parse(raw)
    return Number.isFinite(parsed) ? parsed : null
  }

  const offset = formatGmtOffset(gmtOffset)
  if (offset) {
    const parsed = Date.parse(`${raw}${offset}`)
    return Number.isFinite(parsed) ? parsed : null
  }

  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : null
}

function resolveSessionName(sessionInfo: unknown): string | null {
  if (!isRecord(sessionInfo)) return null
  const meeting = isRecord(sessionInfo.Meeting) ? sessionInfo.Meeting : null
  const meetingName =
    meeting && typeof meeting.Name === 'string' && meeting.Name.trim() ? meeting.Name.trim() : null
  const sessionName =
    typeof sessionInfo.Name === 'string' && sessionInfo.Name.trim() ? sessionInfo.Name.trim() : null
  if (meetingName && sessionName && !meetingName.toLowerCase().includes(sessionName.toLowerCase())) {
    return `${meetingName} — ${sessionName}`
  }
  return meetingName || sessionName || null
}

export function buildDeterministicRaceId(
  sessionInfo: unknown,
  kind: ScoringSessionKind,
): string | null {
  if (!isRecord(sessionInfo)) return null
  const startDate = typeof sessionInfo.StartDate === 'string' ? sessionInfo.StartDate.trim() : ''
  const yearMatch = /^(\d{4})/.exec(startDate)
  const year = yearMatch ? yearMatch[1] : 'season'

  const meeting = isRecord(sessionInfo.Meeting) ? sessionInfo.Meeting : null
  const meetingPart = meeting
    ? slugPart(meeting.Key ?? meeting.Name ?? meeting.OfficialName, 'meeting')
    : 'meeting'
  const sessionPart = slugPart(sessionInfo.Key ?? sessionInfo.Name, kind)
  return `${year}-${meetingPart}-${sessionPart}-${kind}`
}

export function extractPodiumDrivers(driverList: unknown): PodiumDriverPayload[] {
  if (!isRecord(driverList)) return []
  const byTla = new Map<string, PodiumDriverPayload>()

  for (const entry of Object.values(driverList)) {
    if (!isRecord(entry)) continue
    const tla = typeof entry.Tla === 'string' ? entry.Tla.trim().toUpperCase() : ''
    if (tla.length < 2) continue
    if (byTla.has(tla)) continue

    const firstName = typeof entry.FirstName === 'string' && entry.FirstName.trim() ? entry.FirstName.trim() : undefined
    const lastName = typeof entry.LastName === 'string' && entry.LastName.trim() ? entry.LastName.trim() : undefined
    const fullName = typeof entry.FullName === 'string' && entry.FullName.trim()
      ? entry.FullName.trim()
      : (firstName && lastName ? `${firstName} ${lastName}` : undefined)

    byTla.set(tla, {
      tla,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(fullName ? { fullName } : {}),
    })
  }

  return [...byTla.values()].sort((a, b) => a.tla.localeCompare(b.tla))
}

function getTargetSession(
  state: Record<string, unknown>,
  config: PodiumAutoConfig,
): { kind: ScoringSessionKind; raceId: string; sessionInfo: Record<string, unknown>; sessionName: string | null } | null {
  if (!config.enabled) return null
  const sessionInfo = isRecord(state.SessionInfo) ? state.SessionInfo : null
  if (!sessionInfo) return null

  const kind = detectScoringSessionKind(sessionInfo)
  if (!kind) return null
  if (kind === 'sprint' && !config.includeSprint) return null

  const raceId = buildDeterministicRaceId(sessionInfo, kind)
  if (!raceId) return null

  return {
    kind,
    raceId,
    sessionInfo,
    sessionName: resolveSessionName(sessionInfo),
  }
}

function readSessionStatusLower(state: Record<string, unknown>): string {
  const sessionStatus = isRecord(state.SessionStatus) ? state.SessionStatus : null
  return sessionStatus && typeof sessionStatus.Status === 'string'
    ? sessionStatus.Status.trim().toLowerCase()
    : ''
}

/**
 * Evaluate OPEN trigger from raw F1 Dash state (NO Spoiler Shield delay).
 */
export function evaluatePodiumOpen(
  rawState: Record<string, unknown>,
  nowMs: number,
  config: PodiumAutoConfig,
): PodiumOpenPayload | null {
  const target = getTargetSession(rawState, config)
  if (!target) return null

  const statusLower = readSessionStatusLower(rawState)
  if (
    statusLower === 'started' ||
    statusLower === 'finished' ||
    statusLower === 'finalised' ||
    statusLower === 'ends'
  ) {
    return null
  }

  const startEpochMs = parseSessionStartEpochMs(
    target.sessionInfo.StartDate,
    target.sessionInfo.GmtOffset,
  )
  if (startEpochMs === null) return null

  const openBeforeMs = Math.max(1, config.openBeforeStartMin) * 60_000
  if (nowMs < startEpochMs - openBeforeMs) return null
  if (nowMs >= startEpochMs + 1_800_000) return null

  const startDate = typeof target.sessionInfo.StartDate === 'string' ? target.sessionInfo.StartDate.trim() : ''
  const yearMatch = /^(\d{4})/.exec(startDate)
  const season = yearMatch ? Number(yearMatch[1]) : null

  return {
    raceId: target.raceId,
    season: Number.isFinite(season) ? season : null,
    round: null,
    sessionName: target.sessionName,
    kind: target.kind,
    drivers: extractPodiumDrivers(rawState.DriverList),
    source: 'auto',
  }
}

/**
 * Evaluate LOCKED trigger from delayed F1 Dash state (respects Spoiler Shield).
 */
export function evaluatePodiumLock(
  delayedState: Record<string, unknown>,
  config: PodiumAutoConfig,
): PodiumLockPayload | null {
  const target = getTargetSession(delayedState, config)
  if (!target) return null

  if (readSessionStatusLower(delayedState) !== 'started') {
    return null
  }

  return {
    raceId: target.raceId,
    kind: target.kind,
    sessionName: target.sessionName,
    source: 'auto',
  }
}

/**
 * Evaluate RESOLVED trigger from delayed F1 Dash state (Chequered + Top-N finish,
 * or SessionStatus Finished/Finalised; strictly guarded by TimingData.Withheld).
 */
export function evaluatePodiumResolve(
  delayedState: Record<string, unknown>,
  config: PodiumAutoConfig,
): PodiumResolvePayload | null {
  const target = getTargetSession(delayedState, config)
  if (!target) return null

  const timingData = isRecord(delayedState.TimingData) ? delayedState.TimingData : null
  if (!timingData || timingData.Withheld === true) return null

  const lines = isRecord(timingData.Lines) ? timingData.Lines : null
  const driverList = isRecord(delayedState.DriverList) ? delayedState.DriverList : null
  if (!lines || !driverList) return null

  const numToTla = new Map<string, string>()
  for (const [num, entry] of Object.entries(driverList)) {
    if (!isRecord(entry)) continue
    const tla = typeof entry.Tla === 'string' ? entry.Tla.trim().toUpperCase() : ''
    if (tla.length >= 2) numToTla.set(String(num), tla)
  }

  const running: Array<{ tla: string; pos: number; laps: number | null; lapsDown: number }> = []
  const allPositioned: Array<{ tla: string; pos: number }> = []
  let maxCarLaps = 0

  for (const [num, line] of Object.entries(lines)) {
    if (!isRecord(line)) continue
    const tla = numToTla.get(String(num))
    if (!tla) continue

    const pos = readOptionalInt(line.Position) ?? readOptionalInt(line.Line)
    if (pos === null || pos < 1) continue

    allPositioned.push({ tla, pos })

    const laps = readOptionalInt(line.NumberOfLaps)
    if (laps !== null && laps > maxCarLaps) maxCarLaps = laps

    if (line.Retired === true || line.Stopped === true) continue
    const gapRaw = typeof line.GapToLeader === 'string' ? line.GapToLeader.trim() : ''
    const lapMatch = gapRaw.match(/^\+?(\d+)\s*L(?:APS?)?$/i)
    const lapsDown = lapMatch ? Number(lapMatch[1]) : 0
    running.push({ tla, pos, laps, lapsDown })
  }

  running.sort((a, b) => a.pos - b.pos || a.tla.localeCompare(b.tla))
  allPositioned.sort((a, b) => a.pos - b.pos || a.tla.localeCompare(b.tla))

  const statusLower = readSessionStatusLower(delayedState)
  const isHardFinished = statusLower === 'finished' || statusLower === 'finalised' || statusLower === 'ends'
  const trackStatus = isRecord(delayedState.TrackStatus) ? delayedState.TrackStatus : null
  const trackMsg = typeof trackStatus?.Message === 'string' ? trackStatus.Message.toLowerCase() : ''
  const flag = mapTrackStatusToFlag(delayedState.TrackStatus, delayedState.RaceControlMessages)
  const chequered =
    flag === 'chequered' ||
    isHardFinished ||
    trackMsg.includes('chequered')

  if (!chequered && !isHardFinished) return null

  const lapCount = isRecord(delayedState.LapCount) ? delayedState.LapCount : null
  const totalLaps = readOptionalInt(lapCount?.TotalLaps)
  const leaderLaps = Math.max(maxCarLaps, totalLaps ?? 0)

  const targetCount = Math.min(Math.max(3, config.topFinishCount), running.length)
  const topFinished =
    targetCount > 0 &&
    leaderLaps > 0 &&
    running
      .slice(0, targetCount)
      .every((car) => car.laps !== null && car.laps >= Math.max(1, leaderLaps - car.lapsDown))

  if (!((chequered && topFinished) || isHardFinished)) {
    return null
  }

  const top3: string[] = []
  const seenPos = new Set<number>()
  for (const entry of allPositioned) {
    if (entry.pos < 1 || entry.pos > 3 || seenPos.has(entry.pos)) continue
    if (top3.includes(entry.tla)) continue
    seenPos.add(entry.pos)
    top3.push(entry.tla)
  }

  if (top3.length !== 3) return null

  return {
    raceId: target.raceId,
    actual: [top3[0]!, top3[1]!, top3[2]!],
    kind: target.kind,
    sessionName: target.sessionName,
    source: 'auto',
  }
}
