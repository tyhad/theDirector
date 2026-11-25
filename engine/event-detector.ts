/**
 * Pure Event Detector (`engine/event-detector.ts`).
 *
 * Pure, side-effect-free state diff engine producing `TrackFlagState`,
 * `LiveOverlayFlagValue`, `LiveOverlayLightValue`, `TopicHealthMap`,
 * `DirectorAlert[]`, and session/weather/fastest-lap snapshot fields.
 *
 * Forbidden in `engine/`: elysia, DOM globals, node:fs, fetch, setTimeout, Date.now().
 * All timing uses explicit `nowMs` passed into `process()` and `tick()`.
 */

import {
  DEFAULT_DIRECTOR_CONFIG,
  EXCLUDED_PAYWALLED_TOPICS,
  OPTIONAL_GUARDED_TOPICS,
  PUBLIC_CORE_TOPICS,
} from './types.ts'
import type {
  AlertFilterConfig,
  AlertKind,
  AlertPriority,
  DirectorAlert,
  F1DirectorConfig,
  LiveOverlayFlagValue,
  LiveOverlayLightValue,
  TopicHealthEntry,
  TopicHealthMap,
  TopicStatus,
  TrackFlagState,
} from './types.ts'

export const DEFAULT_FASTEST_LAP_COOLDOWN_MS = 5_000
export const DEFAULT_RAIN_COOLDOWN_MS = 300_000
export const DEFAULT_BLUE_LIGHT_DURATION_MS = 5_000

const HAZARD_FLAGS = new Set<TrackFlagState>([
  'yellow',
  'double_yellow',
  'vsc',
  'vsc_ending',
  'sc',
  'red',
])

export interface EventDetectorOptions {
  fastestLapCooldownMs?: number
  rainCooldownMs?: number
  blueLightDurationMs?: number
}

export interface ClassifiedRaceControlMessage {
  kind: AlertKind
  priority: AlertPriority
  isFormationLap?: boolean
  isBlueFlag?: boolean
  isGreenPitExit?: boolean
  isChequered?: boolean
}

export interface FastestLapInfo {
  driverTla: string
  driverNumber: string
  lapTime: string
  lap: number | null
}

export interface EventDetectionResult {
  trackFlag: TrackFlagState
  liveOverlayFlag: LiveOverlayFlagValue
  liveOverlayLight: LiveOverlayLightValue
  sessionName: string | null
  sessionType: string | null
  currentLap: number | null
  totalLaps: number | null
  clockRemaining: string | null
  rainfall: boolean
  trackTempC: string | null
  airTempC: string | null
  fastestLap: FastestLapInfo | null
  topicHealth: TopicHealthMap
  alerts: DirectorAlert[]
  updatedAtMs: number
}

interface RcMessageEntry {
  key: string
  msg: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function toStringOrNull(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function resolveNonNegativeMs(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.max(0, value)
}

function parseRainfall(weatherData: unknown): boolean {
  if (!isRecord(weatherData)) {
    return false
  }
  const raw = weatherData.Rainfall
  if (raw === true || raw === 1) {
    return true
  }
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase()
    return normalized === '1' || normalized === 'true'
  }
  return false
}

function extractRcEntries(raceControlMessages: unknown): RcMessageEntry[] {
  let rawMessages: unknown = raceControlMessages
  if (isRecord(raceControlMessages) && 'Messages' in raceControlMessages) {
    rawMessages = raceControlMessages.Messages
  }

  if (Array.isArray(rawMessages)) {
    const out: RcMessageEntry[] = []
    for (let i = 0; i < rawMessages.length; i++) {
      const item = rawMessages[i]
      if (isRecord(item)) {
        out.push({ key: String(i), msg: item })
      }
    }
    return out
  }

  if (isRecord(rawMessages)) {
    const entries: RcMessageEntry[] = []
    const keys = Object.keys(rawMessages).sort((a, b) => {
      const na = Number(a)
      const nb = Number(b)
      if (Number.isFinite(na) && Number.isFinite(nb)) {
        return na - nb
      }
      return a.localeCompare(b)
    })
    for (const key of keys) {
      const item = rawMessages[key]
      if (isRecord(item)) {
        entries.push({ key, msg: item })
      }
    }
    return entries
  }

  return []
}

function classifySingleTopic(
  topicName: string,
  value: unknown,
): { status: TopicStatus; summary: string } {
  if (value === undefined || value === null) {
    return { status: 'missing', summary: 'not present in state' }
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { status: 'empty', summary: 'empty array []' }
    }
    return { status: 'present', summary: `array(${value.length})` }
  }

  if (typeof value !== 'object') {
    return { status: 'present', summary: String(value) }
  }

  const obj = value as Record<string, unknown>
  if (obj.Withheld === true) {
    return { status: 'withheld', summary: 'Withheld: true' }
  }

  const keys = Object.keys(obj)
  if (keys.length === 0) {
    return { status: 'empty', summary: 'empty object {}' }
  }

  if (topicName === 'RaceControlMessages') {
    if (Array.isArray(obj.Messages)) {
      if (obj.Messages.length === 0) {
        return { status: 'empty', summary: 'Messages: []' }
      }
      return { status: 'present', summary: `Messages: ${obj.Messages.length}` }
    }
    if (isRecord(obj.Messages)) {
      const count = Object.keys(obj.Messages).length
      if (count === 0) {
        return { status: 'empty', summary: 'Messages: {}' }
      }
      return { status: 'present', summary: `Messages: ${count}` }
    }
  }

  if (
    (topicName === 'TimingData' ||
      topicName === 'TimingAppData' ||
      topicName === 'TimingStats') &&
    isRecord(obj.Lines)
  ) {
    const lineCount = Object.keys(obj.Lines).length
    if (lineCount === 0) {
      return { status: 'empty', summary: 'Lines: {}' }
    }
    return { status: 'present', summary: `Lines: ${lineCount}` }
  }

  if (topicName === 'TopThree' && Array.isArray(obj.Lines)) {
    if (obj.Lines.length === 0) {
      return { status: 'empty', summary: 'Lines: []' }
    }
    return { status: 'present', summary: `Lines: ${obj.Lines.length}` }
  }

  if (topicName === 'TeamRadio' && Array.isArray(obj.Captures)) {
    if (obj.Captures.length === 0) {
      return { status: 'empty', summary: 'Captures: []' }
    }
    return { status: 'present', summary: `Captures: ${obj.Captures.length}` }
  }

  if (topicName === 'TrackStatus') {
    return {
      status: 'present',
      summary: `Status=${String(obj.Status ?? '?')} (${String(obj.Message ?? '')})`,
    }
  }

  if (topicName === 'SessionInfo') {
    const name = typeof obj.Name === 'string' ? obj.Name : 'unknown'
    const type = typeof obj.Type === 'string' ? obj.Type : '?'
    return { status: 'present', summary: `${name} (${type})` }
  }

  if (topicName === 'DriverList') {
    return { status: 'present', summary: `${keys.length} drivers` }
  }

  if (topicName === 'LapCount') {
    return {
      status: 'present',
      summary: `Lap ${String(obj.CurrentLap ?? '?')}/${String(obj.TotalLaps ?? '?')}`,
    }
  }

  return { status: 'present', summary: `${keys.length} keys` }
}

/**
 * Computes `TopicHealthMap` across core public, optional guarded, and excluded topics.
 */
export function computeTopicHealth(
  state: Record<string, unknown>,
  prevHealth?: TopicHealthMap,
  nowMs?: number,
): TopicHealthMap {
  const result: TopicHealthMap = {}
  const groups: Array<{
    topics: readonly string[]
    category: TopicHealthEntry['category']
  }> = [
    { topics: PUBLIC_CORE_TOPICS, category: 'core' },
    { topics: OPTIONAL_GUARDED_TOPICS, category: 'optional' },
    { topics: EXCLUDED_PAYWALLED_TOPICS, category: 'excluded' },
  ]

  for (const group of groups) {
    for (const topic of group.topics) {
      const value = isRecord(state) ? state[topic] : undefined
      const { status, summary } = classifySingleTopic(topic, value)
      const prev = prevHealth?.[topic]

      let lastUpdatedAtMs: number | null = prev?.lastUpdatedAtMs ?? null
      if (status !== 'missing') {
        if (
          nowMs !== undefined &&
          (prev === undefined ||
            prev.status !== status ||
            prev.summary !== summary ||
            prev.lastUpdatedAtMs === null)
        ) {
          lastUpdatedAtMs = nowMs
        }
      }

      result[topic] = {
        topic,
        category: group.category,
        status,
        summary,
        lastUpdatedAtMs,
      }
    }
  }

  return result
}

function isGreenPitExitRcMessage(msg: Record<string, unknown>): boolean {
  const category = String(msg.Category ?? '').trim().toUpperCase()
  const flag = String(msg.Flag ?? '').trim().toUpperCase()
  const scope = String(msg.Scope ?? '').trim().toUpperCase()
  const text = String(msg.Message ?? '').trim().toUpperCase()

  if (flag === 'GREEN' || (category === 'FLAG' && text.includes('GREEN LIGHT'))) {
    return (
      scope === 'TRACK' ||
      text.includes('GREEN LIGHT') ||
      text.includes('PIT EXIT OPEN')
    )
  }
  return false
}

function isChequeredRcMessage(msg: Record<string, unknown>): boolean {
  const flag = String(msg.Flag ?? '').trim().toUpperCase()
  const category = String(msg.Category ?? '').trim().toUpperCase()
  const text = String(msg.Message ?? '').trim().toUpperCase()

  if (flag === 'CHEQUERED') {
    return true
  }
  return category === 'FLAG' && text.includes('CHEQUERED')
}

function isFlagCategoryMessage(msg: Record<string, unknown>): boolean {
  const category = String(msg.Category ?? '').trim().toUpperCase()
  const flag = String(msg.Flag ?? '').trim()
  return category === 'FLAG' || flag.length > 0
}

function isDoubleYellowFlagMessage(msg: Record<string, unknown>): boolean {
  const flag = String(msg.Flag ?? '').trim().toUpperCase()
  if (flag === 'DOUBLE YELLOW') {
    return true
  }
  const category = String(msg.Category ?? '').trim().toUpperCase()
  const text = String(msg.Message ?? '').trim().toUpperCase()
  return category === 'FLAG' && text.includes('DOUBLE YELLOW')
}

/**
 * Pure mapper from `TrackStatus` + `RaceControlMessages` (+ optional `prevFlag`)
 * to canonical `TrackFlagState`.
 */
export function mapTrackStatusToFlag(
  trackStatus: unknown,
  raceControlMessages: unknown,
  prevFlag: TrackFlagState = 'clear',
): TrackFlagState {
  const entries = extractRcEntries(raceControlMessages)

  let lastCheqIdx = -1
  let lastGreenIdx = -1
  let lastFlagEntry: Record<string, unknown> | null = null

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (!entry) {
      continue
    }
    const msg = entry.msg
    if (isChequeredRcMessage(msg)) {
      lastCheqIdx = i
    }
    if (isGreenPitExitRcMessage(msg)) {
      lastGreenIdx = i
    }
    if (isFlagCategoryMessage(msg)) {
      lastFlagEntry = msg
    }
  }

  if (lastCheqIdx >= 0 && lastCheqIdx > lastGreenIdx) {
    return 'chequered'
  }
  if (prevFlag === 'chequered' && lastGreenIdx === -1) {
    return 'chequered'
  }

  const statusRaw = isRecord(trackStatus) ? toStringOrNull(trackStatus.Status) : null
  switch (statusRaw) {
    case '1':
      return 'clear'
    case '2':
    case '3':
      return lastFlagEntry !== null && isDoubleYellowFlagMessage(lastFlagEntry)
        ? 'double_yellow'
        : 'yellow'
    case '4':
      return 'sc'
    case '5':
      return 'red'
    case '6':
      return 'vsc'
    case '7':
      return 'vsc_ending'
    default:
      return prevFlag
  }
}

/**
 * Classifies a single `RaceControlMessages` item into an alert kind, priority,
 * and control metadata flags.
 */
export function classifyRaceControlMessage(
  msg: Record<string, unknown>,
): ClassifiedRaceControlMessage | null {
  if (!isRecord(msg)) {
    return null
  }

  const rawText = nonEmptyString(msg.Message)
  const rawCategory = nonEmptyString(msg.Category)
  const rawFlag = nonEmptyString(msg.Flag)
  if (rawText === null && rawCategory === null && rawFlag === null) {
    return null
  }

  const text = (rawText ?? '').toUpperCase()
  const category = (rawCategory ?? '').toUpperCase()
  const flag = (rawFlag ?? '').toUpperCase()

  // 1. P0: Red Flag
  if (flag === 'RED' || /\bRED FLAG\b/.test(text)) {
    return { kind: 'RED_FLAG', priority: 0 }
  }

  // 2. P1: VSC (check before Safety Car because "VIRTUAL SAFETY CAR" contains "SAFETY CAR")
  if (text.includes('VIRTUAL SAFETY CAR') || /\bVSC\b/.test(text)) {
    return { kind: 'VSC', priority: 1 }
  }

  // 3. P0: Safety Car deployment/in-lap (ignore "SAFETY CAR LIGHTS ON" in Category: 'Other')
  if (
    category === 'SAFETYCAR' ||
    (category !== 'OTHER' && /\bSAFETY CAR\b/.test(text) && !text.includes('LIGHTS ON'))
  ) {
    return { kind: 'SAFETY_CAR', priority: 0 }
  }
  if (
    category === 'OTHER' &&
    /\bSAFETY CAR\b/.test(text) &&
    !text.includes('LIGHTS ON') &&
    (text.includes('DEPLOYED') || text.includes('IN THIS LAP'))
  ) {
    return { kind: 'SAFETY_CAR', priority: 0 }
  }

  // 4. Special Flag/Light markers
  if (text.includes('FORMATION LAP')) {
    return { kind: 'FLAG', priority: 3, isFormationLap: true }
  }
  if (isChequeredRcMessage(msg)) {
    return { kind: 'FLAG', priority: 3, isChequered: true }
  }
  if (isGreenPitExitRcMessage(msg)) {
    return { kind: 'FLAG', priority: 3, isGreenPitExit: true }
  }
  if (flag === 'BLUE' || (category === 'FLAG' && text.includes('BLUE FLAG'))) {
    return { kind: 'FLAG', priority: 3, isBlueFlag: true }
  }

  // 5. P1: Penalties (distinguish "PENALTY SERVED" / "NO PENALTY" from fresh penalties)
  if (text.includes('PENALTY SERVED') || text.includes('NO PENALTY') || text.includes('NO FURTHER PENALTY')) {
    return { kind: 'OTHER', priority: 3 }
  }
  if (
    /\bPENALTY\b/.test(text) ||
    /\bDISQUALIFIED\b/.test(text) ||
    /\bREPRIMAND\b/.test(text)
  ) {
    return { kind: 'PENALTY', priority: 1 }
  }

  // 6. P2: Investigations (distinguish "NO FURTHER INVESTIGATION" from active investigation / noted)
  if (
    text.includes('NO FURTHER INVESTIGATION') ||
    text.includes('NO INVESTIGATION NECESSARY')
  ) {
    return { kind: 'OTHER', priority: 3 }
  }
  if (
    text.includes('UNDER INVESTIGATION') ||
    text.includes('WILL BE INVESTIGATED') ||
    /\bNOTED\b/.test(text)
  ) {
    return { kind: 'INVESTIGATION', priority: 2 }
  }

  // 7. P3: Track Limits (check before PIT because some end with "(PIT)")
  if (
    text.includes('TRACK LIMITS') ||
    (text.includes('DELETED') && (text.includes('LAP') || text.includes('TIME')))
  ) {
    return { kind: 'TRACK_LIMITS', priority: 3 }
  }

  // 8. P3: DRS
  if (/\bDRS\b/.test(text)) {
    return { kind: 'DRS', priority: 3 }
  }

  // 9. P2: Pit (checked after PENALTY, INVESTIGATION, TRACK_LIMITS, and GREEN LIGHT - PIT EXIT OPEN)
  if (
    /\bPIT\s+(LANE|EXIT|ENTRY|STOP|BOX)\b/.test(text) ||
    /\bPITTED\b/.test(text)
  ) {
    return { kind: 'PIT', priority: 2 }
  }

  // 10. P3: Flag messages
  if (category === 'FLAG' || flag.length > 0) {
    return { kind: 'FLAG', priority: 3 }
  }

  // 11. P3: Other RC messages
  return { kind: 'OTHER', priority: 3 }
}

function trackFlagToLiveOverlayFlag(trackFlag: TrackFlagState): LiveOverlayFlagValue {
  switch (trackFlag) {
    case 'clear':
      return 'NONE'
    case 'yellow':
      return 'YELLOW'
    case 'double_yellow':
      return 'doubleYELLOW'
    case 'vsc':
    case 'vsc_ending':
      return 'VSC'
    case 'sc':
      return 'SC'
    case 'red':
      return 'RED'
    case 'chequered':
      return 'Chequered Flag'
  }
}

function makeRcDedupKey(key: string, msg: Record<string, unknown>): string {
  const utc = nonEmptyString(msg.Utc)
  const message = nonEmptyString(msg.Message)
  if (utc !== null && message !== null) {
    return `${utc}|${message}`
  }
  if (message !== null) {
    const cat = nonEmptyString(msg.Category) ?? ''
    const flag = nonEmptyString(msg.Flag) ?? ''
    return `idx:${key}|${cat}|${flag}|${message}`
  }
  return `idx:${key}`
}

function isAlertAllowedByFilters(
  classified: ClassifiedRaceControlMessage,
  filters: AlertFilterConfig,
): boolean {
  if (classified.isBlueFlag) {
    return filters.blueFlag
  }
  switch (classified.kind) {
    case 'FASTEST_LAP':
      return filters.fastestLap
    case 'RAIN':
      return filters.rain
    case 'DRS':
      return filters.drs
    case 'PENALTY':
      return filters.penalties
    case 'INVESTIGATION':
      return filters.investigations
    case 'TRACK_LIMITS':
      return filters.trackLimits
    case 'PIT':
      return filters.pitStops
    case 'RED_FLAG':
    case 'SAFETY_CAR':
    case 'VSC':
    case 'FLAG':
    case 'OTHER':
      return true
  }
}

function isFormationClearRcMessage(msg: Record<string, unknown>): boolean {
  const category = String(msg.Category ?? '').trim().toUpperCase()
  const text = String(msg.Message ?? '').trim().toUpperCase()
  if (text.includes('FORMATION LAP')) {
    return false
  }
  if (isGreenPitExitRcMessage(msg) || isChequeredRcMessage(msg)) {
    return true
  }
  if (category === 'SESSIONSTATUS') {
    return true
  }
  return (
    text.includes('STANDING START') ||
    text.includes('ROLLING START') ||
    text.includes('RACE START') ||
    text.includes('SESSION STARTED') ||
    text.includes('SESSION ABORTED') ||
    text.includes('SESSION FINISHED') ||
    text.includes('RED FLAG')
  )
}

function isNoisySectorFlagAlert(msg: Record<string, unknown>, classified: ClassifiedRaceControlMessage): boolean {
  if (classified.kind !== 'FLAG') {
    return false
  }
  if (
    classified.isFormationLap ||
    classified.isBlueFlag ||
    classified.isGreenPitExit ||
    classified.isChequered
  ) {
    return false
  }
  const scope = String(msg.Scope ?? '').trim().toUpperCase()
  const flag = String(msg.Flag ?? '').trim().toUpperCase()
  return (
    scope === 'SECTOR' &&
    (flag === 'CLEAR' || flag === 'YELLOW' || flag === 'DOUBLE YELLOW')
  )
}

function formatAlertTitle(kind: AlertKind, msg: Record<string, unknown>): string {
  switch (kind) {
    case 'RED_FLAG':
      return 'RED FLAG'
    case 'SAFETY_CAR':
      return 'SAFETY CAR'
    case 'VSC': {
      const text = String(msg.Message ?? '').toUpperCase()
      return text.includes('ENDING') ? 'VSC ENDING' : 'VIRTUAL SAFETY CAR'
    }
    case 'PENALTY':
      return 'STEWARDS PENALTY'
    case 'INVESTIGATION':
      return 'UNDER INVESTIGATION'
    case 'FASTEST_LAP':
      return 'FASTEST LAP'
    case 'RAIN':
      return 'RAIN DETECTED'
    case 'DRS':
      return 'DRS UPDATE'
    case 'TRACK_LIMITS':
      return 'TRACK LIMITS'
    case 'PIT':
      return 'PIT LANE'
    case 'FLAG': {
      const flag = nonEmptyString(msg.Flag)
      return flag ? `${flag.toUpperCase()} FLAG` : 'TRACK FLAG'
    }
    case 'OTHER':
      return 'RACE CONTROL'
  }
}

function extractDriverFromMessage(
  messageText: string,
  driverList: unknown,
): {
  driverNumber?: string
  driverTla?: string
  teamName?: string
  teamColor?: string
} {
  const numMatch = /\bCAR\s+(\d{1,3})\b/i.exec(messageText)
  if (!numMatch || numMatch[1] === undefined) {
    return {}
  }
  const driverNumber = numMatch[1]
  const tlaMatch = /\bCAR\s+\d{1,3}\s*\(([A-Z]{2,4})\)/i.exec(messageText)
  const fallbackTla = tlaMatch?.[1]

  if (isRecord(driverList) && isRecord(driverList[driverNumber])) {
    const entry = driverList[driverNumber] as Record<string, unknown>
    const tla = nonEmptyString(entry.Tla) ?? fallbackTla
    const teamName = nonEmptyString(entry.TeamName)
    const teamColor = nonEmptyString(entry.TeamColour)
    return {
      driverNumber,
      ...(tla ? { driverTla: tla } : {}),
      ...(teamName ? { teamName } : {}),
      ...(teamColor ? { teamColor } : {}),
    }
  }

  return {
    driverNumber,
    ...(fallbackTla ? { driverTla: fallbackTla } : {}),
  }
}

interface FastestLapCandidate {
  info: FastestLapInfo
  signature: string
  timeMs: number
}

function parseLapTimeMs(lapTime: string): number {
  const parts = lapTime.trim().split(':')
  if (parts.length < 1 || parts.length > 3) {
    return Number.POSITIVE_INFINITY
  }
  let totalSeconds = 0
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (part === undefined || part.length === 0) {
      return Number.POSITIVE_INFINITY
    }
    const num = Number(part)
    if (!Number.isFinite(num) || num < 0) {
      return Number.POSITIVE_INFINITY
    }
    totalSeconds = totalSeconds * 60 + num
  }
  return Math.round(totalSeconds * 1000)
}

function collectOverallFastestCandidates(
  timingData: unknown,
  driverList: unknown,
  fallbackLap: number | null,
): FastestLapCandidate[] {
  if (!isRecord(timingData) || timingData.Withheld === true) {
    return []
  }
  const lines = timingData.Lines
  if (!isRecord(lines)) {
    return []
  }
  const keys = Object.keys(lines)
  if (keys.length === 0) {
    return []
  }

  const candidates: FastestLapCandidate[] = []

  for (const key of keys) {
    const line = lines[key]
    if (!isRecord(line)) {
      continue
    }
    const lastLap = line.LastLapTime
    if (!isRecord(lastLap) || lastLap.OverallFastest !== true) {
      continue
    }
    const lapTime = nonEmptyString(lastLap.Value)
    if (lapTime === null) {
      continue
    }

    const driverNumber = toStringOrNull(line.RacingNumber) ?? key
    const bestLap = isRecord(line.BestLapTime) ? line.BestLapTime : null
    const lap =
      toFiniteNumber(line.NumberOfLaps) ??
      (bestLap ? toFiniteNumber(bestLap.Lap) : null) ??
      fallbackLap

    let driverTla = driverNumber
    if (isRecord(driverList) && isRecord(driverList[driverNumber])) {
      const drv = driverList[driverNumber] as Record<string, unknown>
      driverTla = nonEmptyString(drv.Tla) ?? driverNumber
    }

    candidates.push({
      info: { driverTla, driverNumber, lapTime, lap },
      signature: `${driverNumber}|${lapTime}`,
      timeMs: parseLapTimeMs(lapTime),
    })
  }

  return candidates
}

/**
 * Stateful pure event detector driven by `(state, nowMs, config)` and `tick(nowMs, config)`.
 */
export class EventDetector {
  private readonly fastestLapCooldownMs: number
  private readonly rainCooldownMs: number
  private readonly blueLightDurationMs: number

  private initialized = false
  private trackFlag: TrackFlagState = 'clear'
  private chequeredLatched = false
  private prevSessionStatus: string | null = null
  private greenUntilMs: number | null = null

  private liveOverlayLight: LiveOverlayLightValue = 'OFF'
  private blueLightUntilMs: number | null = null

  private seenRcKeys = new Set<string>()
  private seenFastestLapSignatures = new Set<string>()
  private lastFastestAlertAtMs: number | null = null
  private fastestLap: FastestLapInfo | null = null

  private prevRainfall = false
  private lastRainAlertAtMs: number | null = null
  private rainAlertSeq = 0

  private sessionName: string | null = null
  private sessionType: string | null = null
  private currentLap: number | null = null
  private totalLaps: number | null = null
  private clockRemaining: string | null = null
  private trackTempC: string | null = null
  private airTempC: string | null = null
  private topicHealth: TopicHealthMap = {}

  constructor(options?: EventDetectorOptions) {
    this.fastestLapCooldownMs = resolveNonNegativeMs(
      options?.fastestLapCooldownMs,
      DEFAULT_FASTEST_LAP_COOLDOWN_MS,
    )
    this.rainCooldownMs = resolveNonNegativeMs(
      options?.rainCooldownMs,
      DEFAULT_RAIN_COOLDOWN_MS,
    )
    this.blueLightDurationMs = resolveNonNegativeMs(
      options?.blueLightDurationMs,
      DEFAULT_BLUE_LIGHT_DURATION_MS,
    )
  }

  reset(): void {
    this.initialized = false
    this.trackFlag = 'clear'
    this.chequeredLatched = false
    this.prevSessionStatus = null
    this.greenUntilMs = null
    this.liveOverlayLight = 'OFF'
    this.blueLightUntilMs = null
    this.seenRcKeys.clear()
    this.seenFastestLapSignatures.clear()
    this.lastFastestAlertAtMs = null
    this.fastestLap = null
    this.prevRainfall = false
    this.lastRainAlertAtMs = null
    this.rainAlertSeq = 0
    this.sessionName = null
    this.sessionType = null
    this.currentLap = null
    this.totalLaps = null
    this.clockRemaining = null
    this.trackTempC = null
    this.airTempC = null
    this.topicHealth = {}
  }

  private resolveConfig(config?: F1DirectorConfig): F1DirectorConfig {
    return config ?? DEFAULT_DIRECTOR_CONFIG
  }

  private computeLiveOverlayFlag(nowMs: number): LiveOverlayFlagValue {
    if (this.trackFlag === 'clear' && this.greenUntilMs !== null) {
      if (nowMs >= this.greenUntilMs) {
        this.greenUntilMs = null
        return 'NONE'
      }
      return 'GREEN'
    }
    return trackFlagToLiveOverlayFlag(this.trackFlag)
  }

  private expireTimers(nowMs: number, filters: AlertFilterConfig): void {
    if (this.trackFlag === 'clear' && this.greenUntilMs !== null && nowMs >= this.greenUntilMs) {
      this.greenUntilMs = null
    }
    if (this.liveOverlayLight === 'BLUE') {
      if (!filters.blueFlag || (this.blueLightUntilMs !== null && nowMs >= this.blueLightUntilMs)) {
        this.blueLightUntilMs = null
        this.liveOverlayLight = 'OFF'
      }
    }
  }

  private buildResult(nowMs: number, alerts: DirectorAlert[]): EventDetectionResult {
    return {
      trackFlag: this.trackFlag,
      liveOverlayFlag: this.computeLiveOverlayFlag(nowMs),
      liveOverlayLight: this.liveOverlayLight,
      sessionName: this.sessionName,
      sessionType: this.sessionType,
      currentLap: this.currentLap,
      totalLaps: this.totalLaps,
      clockRemaining: this.clockRemaining,
      rainfall: this.prevRainfall,
      trackTempC: this.trackTempC,
      airTempC: this.airTempC,
      fastestLap: this.fastestLap ? { ...this.fastestLap } : null,
      topicHealth: { ...this.topicHealth },
      alerts,
      updatedAtMs: nowMs,
    }
  }

  /**
   * Advances time-dependent timers (`greenClearMs`, `blueLightDurationMs`) without new state.
   */
  tick(nowMs: number, config?: F1DirectorConfig): EventDetectionResult {
    const cfg = this.resolveConfig(config)
    const filters = cfg.filters ?? DEFAULT_DIRECTOR_CONFIG.filters
    this.expireTimers(nowMs, filters)
    return this.buildResult(nowMs, [])
  }

  /**
   * Processes a merged F1 state snapshot at `nowMs` and emits newly detected alerts.
   */
  process(
    state: Record<string, unknown>,
    nowMs: number,
    config?: F1DirectorConfig,
  ): EventDetectionResult {
    const cfg = this.resolveConfig(config)
    const filters = cfg.filters ?? DEFAULT_DIRECTOR_CONFIG.filters
    const liveOverlayCfg = cfg.liveOverlay ?? DEFAULT_DIRECTOR_CONFIG.liveOverlay
    const greenClearMs = resolveNonNegativeMs(
      liveOverlayCfg.greenClearMs,
      DEFAULT_DIRECTOR_CONFIG.liveOverlay.greenClearMs,
    )

    const isFirstFrame = !this.initialized
    const alerts: DirectorAlert[] = []

    // 1. Update core metadata (all optional-safe)
    const sessionInfo = isRecord(state.SessionInfo) ? state.SessionInfo : null
    const meeting = sessionInfo && isRecord(sessionInfo.Meeting) ? sessionInfo.Meeting : null
    this.sessionName =
      nonEmptyString(sessionInfo?.Name) ??
      nonEmptyString(meeting?.Name) ??
      null
    this.sessionType = nonEmptyString(sessionInfo?.Type) ?? null

    const lapCount = isRecord(state.LapCount) ? state.LapCount : null
    const prevLap = this.currentLap
    this.currentLap = toFiniteNumber(lapCount?.CurrentLap)
    this.totalLaps = toFiniteNumber(lapCount?.TotalLaps)

    const extClock = isRecord(state.ExtrapolatedClock) ? state.ExtrapolatedClock : null
    this.clockRemaining = nonEmptyString(extClock?.Remaining)

    const weatherData = isRecord(state.WeatherData) ? state.WeatherData : null
    this.trackTempC = toStringOrNull(weatherData?.TrackTemp)
    this.airTempC = toStringOrNull(weatherData?.AirTemp)
    const rainfall = parseRainfall(weatherData)

    const sessionStatusObj = isRecord(state.SessionStatus) ? state.SessionStatus : null
    const sessionStatus = nonEmptyString(sessionStatusObj?.Status)

    // 2. Topic health
    this.topicHealth = computeTopicHealth(state, this.topicHealth, nowMs)

    // 3. Process RaceControlMessages (seed on first frame, deduplicate thereafter)
    const rcEntries = extractRcEntries(state.RaceControlMessages)
    const newRcEntries: Array<{ entry: RcMessageEntry; dedupKey: string }> = []
    for (const entry of rcEntries) {
      const dedupKey = makeRcDedupKey(entry.key, entry.msg)
      if (!this.seenRcKeys.has(dedupKey)) {
        this.seenRcKeys.add(dedupKey)
        newRcEntries.push({ entry, dedupKey })
      }
    }

    // Track chequered latch/unlatch from SessionStatus transitions and new RC messages
    if (isFirstFrame) {
      if (sessionStatus === 'Finished') {
        this.chequeredLatched = true
      }
    } else {
      if (sessionStatus === 'Finished' && this.prevSessionStatus !== 'Finished') {
        this.chequeredLatched = true
      } else if (sessionStatus === 'Started' && this.prevSessionStatus !== 'Started') {
        this.chequeredLatched = false
      }
    }

    for (const { entry, dedupKey } of newRcEntries) {
      const msg = entry.msg
      const classified = classifyRaceControlMessage(msg)

      if (classified?.isChequered) {
        this.chequeredLatched = true
      }
      if (classified?.isGreenPitExit) {
        this.chequeredLatched = false
      }

      if (isFirstFrame) {
        continue
      }

      // LIGHT state transitions (never emit 'START')
      if (classified?.isFormationLap) {
        this.liveOverlayLight = 'FORMATION LAP'
        this.blueLightUntilMs = null
      } else if (classified?.isBlueFlag && filters.blueFlag) {
        this.liveOverlayLight = 'BLUE'
        this.blueLightUntilMs = nowMs + this.blueLightDurationMs
      } else if (this.liveOverlayLight === 'FORMATION LAP' && isFormationClearRcMessage(msg)) {
        this.liveOverlayLight = 'OFF'
      }

      if (classified === null) {
        continue
      }
      if (!isAlertAllowedByFilters(classified, filters)) {
        continue
      }
      if (isNoisySectorFlagAlert(msg, classified)) {
        continue
      }

      const messageText = nonEmptyString(msg.Message) ?? formatAlertTitle(classified.kind, msg)
      const title = formatAlertTitle(classified.kind, msg)
      const driverMeta = extractDriverFromMessage(messageText, state.DriverList)
      const lap = toFiniteNumber(msg.Lap) ?? undefined
      const utc = nonEmptyString(msg.Utc) ?? undefined

      alerts.push({
        id: `rc:${dedupKey}`,
        kind: classified.kind,
        priority: classified.priority,
        title,
        body: messageText,
        marqueeText: `${title}: ${messageText}`,
        ...driverMeta,
        ...(lap !== undefined ? { lap } : {}),
        ...(utc !== undefined ? { utc } : {}),
        createdAtMs: nowMs,
      })
    }

    // 4. LIGHT clearing on SessionStatus transitions or lap advancement
    if (!isFirstFrame && this.liveOverlayLight === 'FORMATION LAP') {
      if (
        (sessionStatus === 'Started' && this.prevSessionStatus !== 'Started') ||
        (sessionStatus === 'Finished' && this.prevSessionStatus !== 'Finished') ||
        (prevLap !== null && this.currentLap !== null && this.currentLap > prevLap)
      ) {
        this.liveOverlayLight = 'OFF'
      }
    }

    // 5. TrackFlag state machine + GREEN clear timer
    const prevTrackFlag = this.trackFlag
    const mappedFlag = mapTrackStatusToFlag(
      state.TrackStatus,
      state.RaceControlMessages,
      prevTrackFlag,
    )

    let nextTrackFlag: TrackFlagState
    if (this.chequeredLatched) {
      nextTrackFlag = 'chequered'
    } else if (mappedFlag === 'chequered') {
      // mapTrackStatusToFlag saw an un-cleared CHEQUERED in RC history, but our
      // state machine already unlatched chequered (e.g. SessionStatus restarted).
      const statusRaw = isRecord(state.TrackStatus)
        ? toStringOrNull(state.TrackStatus.Status)
        : null
      if (statusRaw === '1' || statusRaw === null) {
        nextTrackFlag = 'clear'
      } else {
        nextTrackFlag = mapTrackStatusToFlag(state.TrackStatus, undefined, 'clear')
      }
    } else {
      nextTrackFlag = mappedFlag
    }

    if (isFirstFrame) {
      this.trackFlag = nextTrackFlag
      this.greenUntilMs = null
    } else {
      if (HAZARD_FLAGS.has(nextTrackFlag) || nextTrackFlag === 'chequered') {
        this.greenUntilMs = null
      } else if (HAZARD_FLAGS.has(prevTrackFlag) && nextTrackFlag === 'clear') {
        this.greenUntilMs = greenClearMs > 0 ? nowMs + greenClearMs : null
        if (this.liveOverlayLight === 'FORMATION LAP') {
          this.liveOverlayLight = 'OFF'
        }
      }
      this.trackFlag = nextTrackFlag
    }

    // 6. WeatherData Rain hysteresis (emit RAIN P2 only on 0 -> 1 transition with cooldown)
    if (isFirstFrame) {
      this.prevRainfall = rainfall
    } else {
      if (!this.prevRainfall && rainfall) {
        const cooldownOk =
          this.lastRainAlertAtMs === null ||
          nowMs - this.lastRainAlertAtMs >= this.rainCooldownMs
        if (filters.rain && cooldownOk) {
          this.lastRainAlertAtMs = nowMs
          this.rainAlertSeq += 1
          alerts.push({
            id: `rain:${this.rainAlertSeq}`,
            kind: 'RAIN',
            priority: 2,
            title: 'RAIN DETECTED',
            body: 'Rainfall detected on track',
            marqueeText: 'RAIN DETECTED ON TRACK',
            createdAtMs: nowMs,
          })
        }
      }
      this.prevRainfall = rainfall
    }

    // 7. Fastest Lap Guard (optional TimingData; ignore Race Lap < 3; cooldown; Withheld safe)
    const fastestCandidates = collectOverallFastestCandidates(
      state.TimingData,
      state.DriverList,
      this.currentLap,
    )
    if (fastestCandidates.length > 0) {
      const isRace =
        this.sessionType !== null && this.sessionType.toLowerCase().includes('race')
      const eligibleCandidates = fastestCandidates.filter((c) => {
        const lapForGuard = c.info.lap ?? this.currentLap
        return !(isRace && lapForGuard !== null && lapForGuard < 3)
      })

      if (eligibleCandidates.length > 0) {
        const unseenCandidates = eligibleCandidates.filter(
          (c) => !this.seenFastestLapSignatures.has(c.signature),
        )

        if (unseenCandidates.length > 0) {
          unseenCandidates.sort((a, b) => {
            if (a.timeMs !== b.timeMs) {
              return a.timeMs - b.timeMs
            }
            const numA = Number(a.info.driverNumber)
            const numB = Number(b.info.driverNumber)
            if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
              return numA - numB
            }
            return a.signature.localeCompare(b.signature)
          })

          const selected = unseenCandidates[0]
          for (const c of eligibleCandidates) {
            this.seenFastestLapSignatures.add(c.signature)
          }

          if (selected !== undefined) {
            this.fastestLap = selected.info

            if (!isFirstFrame && filters.fastestLap) {
              const cooldownOk =
                this.lastFastestAlertAtMs === null ||
                nowMs - this.lastFastestAlertAtMs >= this.fastestLapCooldownMs
              if (cooldownOk) {
                this.lastFastestAlertAtMs = nowMs
                const { driverNumber, driverTla, lapTime, lap } = selected.info
                let teamName: string | undefined
                let teamColor: string | undefined
                if (isRecord(state.DriverList) && isRecord(state.DriverList[driverNumber])) {
                  const drv = state.DriverList[driverNumber] as Record<string, unknown>
                  teamName = nonEmptyString(drv.TeamName) ?? undefined
                  teamColor = nonEmptyString(drv.TeamColour) ?? undefined
                }
                const lapLabel = lap !== null ? ` (Lap ${lap})` : ''
                alerts.push({
                  id: `fastest:${driverNumber}:${lapTime}`,
                  kind: 'FASTEST_LAP',
                  priority: 1,
                  title: 'FASTEST LAP',
                  body: `${driverTla} sets fastest lap ${lapTime}${lapLabel}`,
                  marqueeText: `FASTEST LAP: ${driverTla} ${lapTime}${lapLabel}`,
                  driverNumber,
                  driverTla,
                  ...(teamName ? { teamName } : {}),
                  ...(teamColor ? { teamColor } : {}),
                  ...(lap !== null ? { lap } : {}),
                  createdAtMs: nowMs,
                })
              }
            }
          }
        }
      }
    }

    // 8. Expire timers and finalize
    this.expireTimers(nowMs, filters)
    this.prevSessionStatus = sessionStatus
    this.initialized = true

    return this.buildResult(nowMs, alerts)
  }
}
