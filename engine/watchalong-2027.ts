/**
 * Pure Tyhad Watchalong 2027 (V2.4.1) data formatter (`engine/watchalong-2027.ts`).
 *
 * Strictly pure TypeScript: zero imports from elysia, DOM, fs, network, timers, or wall clocks.
 * All time-dependent helpers accept an explicit `nowMs` parameter.
 */

import { parseSessionStartEpochMs } from './podium-lifecycle.ts'
import type {
  ActiveEventBannerValue,
  AlertKind,
  LiveOverlayMappingConfig,
  RaceFlagValue,
  SessionPhaseValue,
  TrackFlagState,
  WatchalongOverlayTexts,
} from './types.ts'

export interface CircuitCatalogEntry {
  aliases: readonly string[]
  gpTitle: string
  gpShort: string
  circuitLabel: string
  drsZones: number | null
}

export const CIRCUIT_CATALOG: readonly CircuitCatalogEntry[] = [
  {
    aliases: ['melbourne', 'albert park', 'australia', 'australian'],
    gpTitle: 'AUSTRALIAN GRAND PRIX',
    gpShort: 'AUSTRALIAN GP',
    circuitLabel: 'ALBERT PARK · MELBOURNE',
    drsZones: 4,
  },
  {
    aliases: ['shanghai', 'china', 'chinese'],
    gpTitle: 'CHINESE GRAND PRIX',
    gpShort: 'CHINESE GP',
    circuitLabel: 'SHANGHAI INT. CIRCUIT',
    drsZones: 2,
  },
  {
    aliases: ['suzuka', 'japan', 'japanese'],
    gpTitle: 'JAPANESE GRAND PRIX',
    gpShort: 'JAPANESE GP',
    circuitLabel: 'SUZUKA CIRCUIT · MIE',
    drsZones: 1,
  },
  {
    aliases: ['sakhir', 'bahrain'],
    gpTitle: 'BAHRAIN GRAND PRIX',
    gpShort: 'BAHRAIN GP',
    circuitLabel: 'BAHRAIN INT. · SAKHIR',
    drsZones: 3,
  },
  {
    aliases: ['jeddah', 'saudi', 'saudi arabia', 'saudi arabian'],
    gpTitle: 'SAUDI ARABIAN GRAND PRIX',
    gpShort: 'SAUDI GP',
    circuitLabel: 'JEDDAH CORNICHE',
    drsZones: 3,
  },
  {
    aliases: ['miami'],
    gpTitle: 'MIAMI GRAND PRIX',
    gpShort: 'MIAMI GP',
    circuitLabel: 'MIAMI AUTODROME',
    drsZones: 3,
  },
  {
    aliases: ['montreal', 'canada', 'canadian', 'gilles villeneuve'],
    gpTitle: 'CANADIAN GRAND PRIX',
    gpShort: 'CANADIAN GP',
    circuitLabel: 'GILLES VILLENEUVE · MONTREAL',
    drsZones: 3,
  },
  {
    aliases: ['monaco', 'monte carlo', 'monte-carlo'],
    gpTitle: 'MONACO GRAND PRIX',
    gpShort: 'MONACO GP',
    circuitLabel: 'CIRCUIT DE MONACO',
    drsZones: 1,
  },
  {
    aliases: ['barcelona', 'catalunya', 'spain', 'spanish', 'montmelo'],
    gpTitle: 'SPANISH GRAND PRIX',
    gpShort: 'SPANISH GP',
    circuitLabel: 'CATALUNYA · BARCELONA',
    drsZones: 2,
  },
  {
    aliases: ['madrid', 'madring', 'ifema'],
    gpTitle: 'MADRID GRAND PRIX',
    gpShort: 'MADRID GP',
    circuitLabel: 'MADRING · MADRID',
    drsZones: null,
  },
  {
    aliases: ['spielberg', 'austria', 'austrian', 'red bull ring'],
    gpTitle: 'AUSTRIAN GRAND PRIX',
    gpShort: 'AUSTRIAN GP',
    circuitLabel: 'RED BULL RING · SPIELBERG',
    drsZones: 3,
  },
  {
    aliases: ['silverstone', 'great britain', 'british', 'uk'],
    gpTitle: 'BRITISH GRAND PRIX',
    gpShort: 'BRITISH GP',
    circuitLabel: 'SILVERSTONE CIRCUIT',
    drsZones: 2,
  },
  {
    aliases: ['spa', 'francorchamps', 'spa-francorchamps', 'belgium', 'belgian'],
    gpTitle: 'BELGIAN GRAND PRIX',
    gpShort: 'BELGIAN GP',
    circuitLabel: 'SPA-FRANCORCHAMPS',
    drsZones: 2,
  },
  {
    aliases: ['budapest', 'hungaroring', 'hungary', 'hungarian'],
    gpTitle: 'HUNGARIAN GRAND PRIX',
    gpShort: 'HUNGARIAN GP',
    circuitLabel: 'HUNGARORING · BUDAPEST',
    drsZones: 2,
  },
  {
    aliases: ['zandvoort', 'netherlands', 'dutch'],
    gpTitle: 'DUTCH GRAND PRIX',
    gpShort: 'DUTCH GP',
    circuitLabel: 'ZANDVOORT · NETHERLANDS',
    drsZones: 2,
  },
  {
    aliases: ['monza', 'italy', 'italian'],
    gpTitle: 'ITALIAN GRAND PRIX',
    gpShort: 'ITALIAN GP',
    circuitLabel: 'AUTODROMO DI MONZA',
    drsZones: 2,
  },
  {
    aliases: ['baku', 'azerbaijan'],
    gpTitle: 'AZERBAIJAN GRAND PRIX',
    gpShort: 'AZERBAIJAN GP',
    circuitLabel: 'BAKU CITY CIRCUIT',
    drsZones: 2,
  },
  {
    aliases: ['singapore', 'marina bay'],
    gpTitle: 'SINGAPORE GRAND PRIX',
    gpShort: 'SINGAPORE GP',
    circuitLabel: 'MARINA BAY · SINGAPORE',
    drsZones: 4,
  },
  {
    aliases: ['austin', 'cota', 'united states', 'americas', 'usa'],
    gpTitle: 'UNITED STATES GRAND PRIX',
    gpShort: 'US GP',
    circuitLabel: 'COTA · AUSTIN',
    drsZones: 2,
  },
  {
    aliases: ['mexico city', 'mexico', 'mexican', 'hermanos rodriguez'],
    gpTitle: 'MEXICO CITY GRAND PRIX',
    gpShort: 'MEXICO GP',
    circuitLabel: 'HERMANOS RODRIGUEZ · MEXICO',
    drsZones: 3,
  },
  {
    aliases: ['interlagos', 'sao paulo', 'são paulo', 'brazil', 'brazilian'],
    gpTitle: 'SAO PAULO GRAND PRIX',
    gpShort: 'SAO PAULO GP',
    circuitLabel: 'INTERLAGOS · SAO PAULO',
    drsZones: 2,
  },
  {
    aliases: ['las vegas', 'vegas'],
    gpTitle: 'LAS VEGAS GRAND PRIX',
    gpShort: 'LAS VEGAS GP',
    circuitLabel: 'LAS VEGAS STRIP',
    drsZones: 2,
  },
  {
    aliases: ['lusail', 'losail', 'qatar'],
    gpTitle: 'QATAR GRAND PRIX',
    gpShort: 'QATAR GP',
    circuitLabel: 'LUSAIL INT. · QATAR',
    drsZones: 1,
  },
  {
    aliases: ['yas marina', 'abu dhabi'],
    gpTitle: 'ABU DHABI GRAND PRIX',
    gpShort: 'ABU DHABI GP',
    circuitLabel: 'YAS MARINA · ABU DHABI',
    drsZones: 2,
  },
]

const ACCENT_LIME = '#B8E62E'
const MAX_BANNER_DETAIL_LEN = 48
const MAX_COMPACT_FIA_LEN = 28
const MAX_PRERACE_COUNTDOWN_MS = 6 * 3_600_000
const MAX_LIVE_CLOCK_SKEW_MS = 6 * 3_600_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function normalizeLookupText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

function truncateClean(text: string, maxLen = MAX_BANNER_DETAIL_LEN): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxLen) return collapsed
  return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`
}

export function lookupCircuitMetadata(sessionInfo: unknown): CircuitCatalogEntry | null {
  if (!isRecord(sessionInfo)) return null
  const meeting = isRecord(sessionInfo.Meeting) ? sessionInfo.Meeting : null
  const circuit = meeting && isRecord(meeting.Circuit) ? meeting.Circuit : null
  const country = meeting && isRecord(meeting.Country) ? meeting.Country : null

  const rawCandidates = [
    nonEmptyString(circuit?.ShortName),
    nonEmptyString(meeting?.Location),
    nonEmptyString(meeting?.Name),
    nonEmptyString(meeting?.OfficialName),
    nonEmptyString(country?.Name),
  ].filter((v): v is string => v !== null)

  if (rawCandidates.length === 0) return null

  const normalizedCandidates = rawCandidates.map(normalizeLookupText)
  for (const entry of CIRCUIT_CATALOG) {
    for (const candidate of normalizedCandidates) {
      if (entry.aliases.some((alias) => candidate === alias || candidate.includes(alias))) {
        return entry
      }
    }
  }
  return null
}

export function mapTrackFlagToRaceFlag(trackFlag: TrackFlagState): RaceFlagValue {
  switch (trackFlag) {
    case 'clear':
      return 'CLEAR'
    case 'yellow':
    case 'double_yellow':
      return 'YELLOW'
    case 'vsc':
    case 'vsc_ending':
      return 'VSC'
    case 'sc':
      return 'SC'
    case 'red':
      return 'RED'
    case 'chequered':
      return 'CHEQUERED'
  }
}

export function normalizeSessionCode(sessionInfo: unknown): string | null {
  if (!isRecord(sessionInfo)) return null
  const name = (nonEmptyString(sessionInfo.Name) ?? '').toLowerCase()
  const type = (nonEmptyString(sessionInfo.Type) ?? '').toLowerCase()
  const combined = `${name} ${type}`.trim()
  if (!combined) return null

  if (/sprint\s*(quali|shootout)/.test(combined) || name === 'sq') return 'SQ'
  if (/\bsprint\b/.test(combined)) return 'SPRINT'
  if (/\bpractice\s*1\b|\bfp1\b/.test(combined)) return 'FP1'
  if (/\bpractice\s*2\b|\bfp2\b/.test(combined)) return 'FP2'
  if (/\bpractice\s*3\b|\bfp3\b/.test(combined)) return 'FP3'
  if (/\bquali/.test(combined)) return 'QUALI'
  if (/\brace\b/.test(combined)) return 'RACE'

  const fallback = nonEmptyString(sessionInfo.Name) ?? nonEmptyString(sessionInfo.Type)
  return fallback ? fallback.toUpperCase() : null
}

export function shortenGpTitle(gpTitle: string): string {
  return gpTitle.replace(/\bGRAND PRIX\b/i, 'GP').replace(/\s+/g, ' ').trim()
}

export function formatCompactClock(clockRemaining: string | null): string | null {
  const raw = nonEmptyString(clockRemaining)
  if (!raw) return null
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(raw)
  if (!m) return raw
  const hh = Number(m[1])
  if (hh === 0) return `${m[2]}:${m[3]}`
  return `${hh}:${m[2]}:${m[3]}`
}

function parseClockToSeconds(clockStr: string | null): number | null {
  const raw = nonEmptyString(clockStr)
  if (!raw) return null
  const hms = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(raw)
  if (hms) {
    return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3])
  }
  const ms = /^(\d{1,2}):(\d{2})$/.exec(raw)
  if (ms) {
    return Number(ms[1]) * 60 + Number(ms[2])
  }
  return null
}

function formatSecondsToCompactClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const hh = Math.floor(clamped / 3600)
  const mm = Math.floor((clamped % 3600) / 60)
  const ss = clamped % 60
  if (hh > 0) {
    return `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  }
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

export interface ExtrapolateClockInput {
  remaining: string | null
  utc: string | null
  extrapolating: boolean
  anchorNowMs: number | null
  nowMs: number
  delaySec: number
}

export function extrapolateRemainingClock(input: ExtrapolateClockInput): string | null {
  const baseSec = parseClockToSeconds(input.remaining)
  if (baseSec === null) return formatCompactClock(input.remaining)
  if (!input.extrapolating) return formatSecondsToCompactClock(baseSec)

  let elapsedSec = 0
  const effectiveNowMs = input.nowMs - Math.max(0, input.delaySec) * 1000
  const utcMs = typeof input.utc === 'string' && input.utc.trim() ? Date.parse(input.utc.trim()) : Number.NaN

  if (Number.isFinite(utcMs) && Math.abs(effectiveNowMs - utcMs) <= MAX_LIVE_CLOCK_SKEW_MS) {
    elapsedSec = Math.max(0, Math.floor((effectiveNowMs - utcMs) / 1000))
  } else if (input.anchorNowMs !== null && Number.isFinite(input.anchorNowMs)) {
    elapsedSec = Math.max(0, Math.floor((input.nowMs - input.anchorNowMs) / 1000))
  }

  return formatSecondsToCompactClock(baseSec - elapsedSec)
}

function readIndexedEntries(collection: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(collection)) {
    return collection.filter(isRecord)
  }
  if (isRecord(collection)) {
    const keys = Object.keys(collection).sort((a, b) => {
      const na = Number(a)
      const nb = Number(b)
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
      return a.localeCompare(b)
    })
    const out: Array<Record<string, unknown>> = []
    for (const k of keys) {
      const item = collection[k]
      if (isRecord(item)) out.push(item)
    }
    return out
  }
  return []
}

export interface DetectQualifyingPartInput {
  sessionCode: string | null
  timingData: unknown
  sessionData: unknown
  raceControlMessages: unknown
}

export function detectQualifyingPart(input: DetectQualifyingPartInput): string | null {
  if (input.sessionCode !== 'QUALI' && input.sessionCode !== 'SQ') {
    return null
  }
  const prefix = input.sessionCode === 'SQ' ? 'SQ' : 'Q'

  // Layer 1: TimingData.SessionPart (when not Withheld)
  if (isRecord(input.timingData) && input.timingData.Withheld !== true) {
    const rawPart = toFiniteNumber(input.timingData.SessionPart)
    if (rawPart !== null && rawPart >= 1 && rawPart <= 3) {
      return `${prefix}${Math.trunc(rawPart)}`
    }
  }

  // Layer 2: SessionData.Series[].QualifyingPart
  if (isRecord(input.sessionData) && 'Series' in input.sessionData) {
    const seriesEntries = readIndexedEntries(input.sessionData.Series)
    for (let i = seriesEntries.length - 1; i >= 0; i--) {
      const qp = toFiniteNumber(seriesEntries[i]?.QualifyingPart)
      if (qp !== null && qp >= 1 && qp <= 3) {
        return `${prefix}${Math.trunc(qp)}`
      }
    }
  }

  // Layer 3: RaceControlMessages fallback (explicit Q1/Q2/Q3 mentions + chequered -> green restart count)
  const rawMessages =
    isRecord(input.raceControlMessages) && 'Messages' in input.raceControlMessages
      ? input.raceControlMessages.Messages
      : input.raceControlMessages
  const rcEntries = readIndexedEntries(rawMessages)

  let explicitPart = 0
  let completedParts = 0
  let waitingForRestartAfterChequered = false

  for (const msg of rcEntries) {
    const category = (nonEmptyString(msg.Category) ?? '').toUpperCase()
    const flag = (nonEmptyString(msg.Flag) ?? '').toUpperCase()
    const text = (nonEmptyString(msg.Message) ?? '').toUpperCase()

    const partMatch = /\bS?Q([123])\b/.exec(text)
    if (partMatch && partMatch[1]) {
      const parsed = Number(partMatch[1])
      if (parsed > explicitPart) explicitPart = parsed
    }

    if (flag === 'CHEQUERED' || (category === 'FLAG' && text.includes('CHEQUERED'))) {
      waitingForRestartAfterChequered = true
      continue
    }

    const isRestart =
      (flag === 'GREEN' && (text.includes('PIT EXIT OPEN') || text.includes('GREEN LIGHT'))) ||
      text.includes('SESSION STARTED')
    if (waitingForRestartAfterChequered && isRestart) {
      completedParts += 1
      waitingForRestartAfterChequered = false
    }
  }

  const part = Math.min(3, Math.max(1, explicitPart, 1 + completedParts))
  return `${prefix}${part}`
}

export interface SessionClockFormatContext {
  sessionCode?: string | null
  qualifyingPart?: string | null
}

function isFreePracticeCode(sessionCode: string | null | undefined): boolean {
  return sessionCode === 'FP1' || sessionCode === 'FP2' || sessionCode === 'FP3'
}

export function formatLapCounter16x9(
  currentLap: number | null,
  totalLaps: number | null,
  clockRemaining: string | null,
  ctx?: SessionClockFormatContext,
): string | null {
  const clock = formatCompactClock(clockRemaining)
  if (ctx?.qualifyingPart) {
    return clock ? `${ctx.qualifyingPart} · [${ACCENT_LIME}]${clock}[/]` : ctx.qualifyingPart
  }
  if (isFreePracticeCode(ctx?.sessionCode)) {
    return `TIME [${ACCENT_LIME}]${clock ?? '--:--'}[/]`
  }
  if (currentLap !== null && currentLap >= 0 && totalLaps !== null && totalLaps > 0) {
    return `LAP [${ACCENT_LIME}]${currentLap}[/] / ${totalLaps}`
  }
  if (currentLap !== null && currentLap > 0) {
    return `LAP [${ACCENT_LIME}]${currentLap}[/]`
  }
  if (clock) {
    return `TIME [${ACCENT_LIME}]${clock}[/]`
  }
  return null
}

export function formatLapMeta9x16(
  currentLap: number | null,
  totalLaps: number | null,
  clockRemaining: string | null,
  specLabel: string,
  ctx?: SessionClockFormatContext,
): string | null {
  const suffix = specLabel.trim() ? ` · ${specLabel.trim()}` : ''
  const clock = formatCompactClock(clockRemaining)
  if (ctx?.qualifyingPart) {
    return clock
      ? `${ctx.qualifyingPart} · ${clock}${suffix}`
      : `${ctx.qualifyingPart}${suffix}`
  }
  if (isFreePracticeCode(ctx?.sessionCode)) {
    return `${clock ?? '--:--'}${suffix}`
  }
  if (currentLap !== null && currentLap >= 0 && totalLaps !== null && totalLaps > 0) {
    return `LAP ${currentLap} / ${totalLaps}${suffix}`
  }
  if (currentLap !== null && currentLap > 0) {
    return `LAP ${currentLap}${suffix}`
  }
  if (clock) {
    return `${clock}${suffix}`
  }
  return null
}

export function formatTempC(raw: string | number | null | undefined): string | null {
  const num = toFiniteNumber(raw)
  if (num === null) return null
  return `${num.toFixed(1)}°C`
}

export function convertWindMsToKph(windSpeedMs: unknown): number | null {
  const num = toFiniteNumber(windSpeedMs)
  if (num === null || num < 0) return null
  return Math.round(num * 3.6)
}

export function formatWindHumid(
  windKph: number | null,
  humidityPct: number | null,
): string | null {
  const parts: string[] = []
  if (windKph !== null && Number.isFinite(windKph)) {
    parts.push(`${Math.round(windKph)} KPH`)
  }
  if (humidityPct !== null && Number.isFinite(humidityPct)) {
    parts.push(`${Math.round(humidityPct)}%`)
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

export function formatRainRisk(rainfall: boolean): string {
  return rainfall ? 'WET // RAIN' : 'DRY // CLEAR'
}

export function formatDrsZones(
  drsActive: boolean | null,
  zoneCount: number | null,
  override?: string,
  hasSession = false,
): string | null {
  const trimmedOverride = typeof override === 'string' ? override.trim() : ''
  if (trimmedOverride) return trimmedOverride
  if (drsActive === null) return hasSession ? 'DISABLED' : null
  if (!drsActive) return 'DISABLED'
  if (zoneCount !== null && Number.isFinite(zoneCount) && zoneCount > 0) {
    return `${zoneCount} ACTIVE`
  }
  return 'ACTIVE'
}

export function formatPreraceCountdown(
  startDate: unknown,
  gmtOffset: unknown,
  nowMs: number,
): string | null {
  const startEpochMs = parseSessionStartEpochMs(startDate, gmtOffset)
  if (startEpochMs === null) return null
  const remainingMs = startEpochMs - nowMs
  if (remainingMs <= 0 || remainingMs > MAX_PRERACE_COUNTDOWN_MS) return null
  const totalSec = Math.ceil(remainingMs / 1000)
  const hh = Math.floor(totalSec / 3600)
  const mm = Math.floor((totalSec % 3600) / 60)
  const ss = totalSec % 60
  if (hh > 0) {
    return `LIGHTS OUT IN ${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
  }
  return `LIGHTS OUT IN ${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

export interface EventBannerDetailInput {
  kind: AlertKind
  body: string
  driverTla?: string
  driverTlas?: string[]
  lapTime?: string
}

const FIA_OFFENSE_SHORTCODES: ReadonlyArray<readonly [RegExp, string]> = [
  [/LEAVING THE TRACK AND GAINING AN ADVANTAGE/, 'OFF TRACK GAIN'],
  [/FORCING ANOTHER DRIVER OFF THE TRACK/, 'FORCING OFF'],
  [/CAUSING A COLLISION/, 'COLLISION'],
  [/TRACK LIMITS/, 'TRACK LIMITS'],
  [/SPEEDING IN THE PIT LANE/, 'PIT SPEEDING'],
  [/REVERSING IN THE PIT LANE/, 'PIT REVERSE'],
  [/UNSAFE RELEASE/, 'UNSAFE RELEASE'],
  [/FALSE START|JUMP START/, 'FALSE START'],
  [/IMPEDING/, 'IMPEDING'],
  [/PIT\s+ENTRY.*LINE|CROSSING THE LINE AT PIT ENTRY/, 'PIT ENTRY LINE'],
  [/PIT EXIT/, 'PIT EXIT'],
  [/YELLOW FLAG|DOUBLE YELLOW/, 'YELLOW FLAG'],
  [/\bVSC\b|VIRTUAL SAFETY CAR/, 'VSC INFR.'],
  [/SAFETY CAR/, 'SC INFR.'],
  [/WEAVING|ERRATIC DRIVING|MOVING UNDER BRAKING/, 'WEAVING'],
  [/PIT LANE/, 'PIT LANE'],
]

function truncateAtWord(text: string, maxLen: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxLen) return collapsed
  const sliced = collapsed.slice(0, maxLen)
  const lastSpace = sliced.lastIndexOf(' ')
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    return sliced.slice(0, lastSpace).trimEnd()
  }
  return `${sliced.slice(0, maxLen - 1).trimEnd()}…`
}

function extractPenaltyToken(upperBody: string): string {
  const stopGoSec = /\b(\d+)\s*(?:SECOND|SEC|S)\s*STOP\s*\/?\s*GO\b/.exec(upperBody)
  if (stopGoSec && stopGoSec[1]) return `+${stopGoSec[1]}S STOP/GO`
  if (/\bSTOP\s*(?:AND|\/)\s*GO\b/.test(upperBody)) return 'STOP/GO'
  if (/\bDRIVE[\s-]+THROUGH\b/.test(upperBody)) return 'DT'
  const grid = /\b(\d+)\s*PLACE\s*GRID\b/.exec(upperBody)
  if (grid && grid[1]) return `+${grid[1]} GRID`
  const timeSec = /\b(\d+)\s*(?:SECOND|SEC|S)\s*(?:TIME\s*)?(?:PENALTY)?\b/.exec(upperBody)
  if (timeSec && timeSec[1]) return `+${timeSec[1]}S`
  if (/\bDISQUALIFIED|\bDSQ\b/.test(upperBody)) return 'DSQ'
  if (/\bREPRIMAND\b/.test(upperBody)) return 'REPRIMAND'
  return 'PENALTY'
}

function extractTurnToken(upperBody: string): string | null {
  const m = /\bTURN\s+(\d{1,2})\b/.exec(upperBody)
  return m && m[1] ? `T${m[1]}` : null
}

function extractOffenseShortcode(upperBody: string): string | null {
  for (const [pattern, label] of FIA_OFFENSE_SHORTCODES) {
    if (pattern.test(upperBody)) return label
  }
  return null
}

function stripFiaBoilerplate(upperBody: string): string {
  return upperBody
    .replace(/^FIA STEWARDS:\s*/, '')
    .replace(/\(\d{2}:\d{2}(?::\d{2})?\)/g, '')
    .replace(/\b(?:TURN\s+\d{1,2}\s+)?INCIDENT\s+INVOLVING\s+/g, '')
    .replace(/\b(?:FOR\s+|WITH\s+|AND\s+)?CAR\s+\d+\s*(?:\([A-Z0-9]+\))?\s*/g, '')
    .replace(/\bUNDER INVESTIGATION\b/g, '')
    .replace(/\bWILL BE INVESTIGATED\b/g, '')
    .replace(/\bNOTED\b/g, '')
    .replace(/\bSECOND\s+(?:TIME\s+)?PENALTY\b/g, '')
    .replace(/^[\s\-–—·:]+|[\s\-–—·:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function formatEventBannerDetail(input: EventBannerDetailInput): {
  bannerType?: ActiveEventBannerValue
  bannerDetail?: string
} {
  const primaryDriver = input.driverTla ? input.driverTla.trim().toUpperCase() : ''
  const uniqueDrivers = Array.from(
    new Set(
      (input.driverTlas ?? (primaryDriver ? [primaryDriver] : []))
        .map((d) => d.trim().toUpperCase())
        .filter(Boolean),
    ),
  )
  const upperBody = input.body.replace(/\s+/g, ' ').trim().toUpperCase()

  switch (input.kind) {
    case 'FASTEST_LAP': {
      const detail = primaryDriver && input.lapTime
        ? `${primaryDriver} · ${input.lapTime.trim()}`
        : truncateClean(upperBody)
      return { bannerType: 'FASTEST LAP', bannerDetail: truncateClean(detail) }
    }
    case 'PENALTY': {
      const driver = uniqueDrivers[0] ?? primaryDriver
      const penToken = extractPenaltyToken(upperBody)
      const offense = extractOffenseShortcode(upperBody)
      const reason = offense ?? (penToken === 'PENALTY' ? stripFiaBoilerplate(upperBody) : '')
      const core = [penToken, reason].filter(Boolean).join(' ')
      const full = driver ? `${driver} · ${core}` : core
      return { bannerType: 'PENALTY', bannerDetail: truncateAtWord(full, MAX_COMPACT_FIA_LEN) }
    }
    case 'INVESTIGATION': {
      const driversLabel = uniqueDrivers.slice(0, 2).join('/')
      const turn = extractTurnToken(upperBody)
      const offense = extractOffenseShortcode(upperBody)
      let core = [turn, offense].filter(Boolean).join(' ')
      if (!core) {
        const cleaned = stripFiaBoilerplate(upperBody)
        core = cleaned || 'INCIDENT'
      } else if (turn && !offense) {
        core = `${turn} INCIDENT`
      }
      const full = driversLabel ? `${driversLabel} · ${core}` : core
      return { bannerType: 'INVESTIGATION', bannerDetail: truncateAtWord(full, MAX_COMPACT_FIA_LEN) }
    }
    case 'RAIN':
      return { bannerType: 'WEATHER', bannerDetail: 'WET TRACK · RAIN DETECTED' }
    case 'PIT':
      return { bannerType: 'PIT WINDOW', bannerDetail: truncateClean(upperBody || 'PIT LANE UPDATE') }
    default:
      return {}
  }
}

export function computeSuggestedSessionPhase(params: {
  sessionStatus: string | null
  trackFlag: TrackFlagState
  redFlagSinceMs: number | null
  nowMs: number
  redFlagTalkDelaySec: number
}): SessionPhaseValue {
  const status = (params.sessionStatus ?? '').trim().toLowerCase()
  if (
    params.trackFlag === 'chequered' ||
    status === 'finished' ||
    status === 'finalised' ||
    status === 'ends'
  ) {
    return 'POST-RACE'
  }
  if (params.trackFlag === 'red') {
    const delayMs = Math.max(0, params.redFlagTalkDelaySec) * 1000
    if (params.redFlagSinceMs !== null && params.nowMs - params.redFlagSinceMs >= delayMs) {
      return 'RED FLAG TALK'
    }
    return 'LIVE'
  }
  if (status === 'started' || status === 'aborted') {
    return 'LIVE'
  }
  if (status === 'inactive' || status === '') {
    return 'PRE-RACE'
  }
  return 'LIVE'
}

export interface BuildWatchalongTextsInput {
  sessionInfo: unknown
  qualifyingPart?: string | null
  currentLap: number | null
  totalLaps: number | null
  clockRemaining: string | null
  trackTempC: string | null
  airTempC: string | null
  windKph: number | null
  humidityPct: number | null
  rainfall: boolean
  drsActive: boolean | null
  hasWeatherData: boolean
  mapping: Pick<
    LiveOverlayMappingConfig,
    'specLabel9x16' | 'gpTitleOverride' | 'circuitOverride' | 'drsZonesOverride'
  >
  nowMs: number
}

export function buildWatchalongTexts(input: BuildWatchalongTextsInput): WatchalongOverlayTexts {
  const catalog = lookupCircuitMetadata(input.sessionInfo)
  const sessionInfo = isRecord(input.sessionInfo) ? input.sessionInfo : null
  const meeting = sessionInfo && isRecord(sessionInfo.Meeting) ? sessionInfo.Meeting : null
  const circuit = meeting && isRecord(meeting.Circuit) ? meeting.Circuit : null

  const gpOverride = input.mapping.gpTitleOverride.trim()
  const circuitOverride = input.mapping.circuitOverride.trim()

  let gpTitle: string | null = gpOverride || catalog?.gpTitle || null
  if (!gpTitle && meeting) {
    const rawMeetingName = nonEmptyString(meeting.Name) ?? nonEmptyString(meeting.OfficialName)
    if (rawMeetingName) {
      const upper = rawMeetingName.toUpperCase()
      gpTitle = upper.includes('GRAND PRIX') ? upper : `${upper} GRAND PRIX`
    }
  }

  let circuitLabel: string | null = circuitOverride || catalog?.circuitLabel || null
  if (!circuitLabel && meeting) {
    const shortName = nonEmptyString(circuit?.ShortName)
    const location = nonEmptyString(meeting.Location)
    if (shortName && location && normalizeLookupText(shortName) !== normalizeLookupText(location)) {
      circuitLabel = `${shortName.toUpperCase()} · ${location.toUpperCase()}`
    } else if (shortName || location) {
      circuitLabel = (shortName ?? location)!.toUpperCase()
    }
  }

  const sessionCode = normalizeSessionCode(sessionInfo)
  const gpShort = gpTitle ? shortenGpTitle(gpTitle) : null
  const gpSession9x16 =
    gpShort && sessionCode
      ? `${gpShort} · [${ACCENT_LIME}]${sessionCode}[/]`
      : gpShort ?? sessionCode

  const clockCtx: SessionClockFormatContext = {
    sessionCode,
    qualifyingPart: input.qualifyingPart ?? null,
  }
  const lapCounter = formatLapCounter16x9(
    input.currentLap,
    input.totalLaps,
    input.clockRemaining,
    clockCtx,
  )
  const lapMeta9x16 = formatLapMeta9x16(
    input.currentLap,
    input.totalLaps,
    input.clockRemaining,
    input.mapping.specLabel9x16,
    clockCtx,
  )

  const trackTemp = formatTempC(input.trackTempC)
  const airTemp = formatTempC(input.airTempC)
  const windHumid = formatWindHumid(input.windKph, input.humidityPct)
  const rainRisk = input.hasWeatherData ? formatRainRisk(input.rainfall) : null
  const drsZones = formatDrsZones(
    input.drsActive,
    catalog?.drsZones ?? null,
    input.mapping.drsZonesOverride,
    sessionInfo !== null,
  )

  const preraceTitle = formatPreraceCountdown(
    sessionInfo?.StartDate,
    sessionInfo?.GmtOffset,
    input.nowMs,
  )

  return {
    gpTitle,
    circuit: circuitLabel,
    sessionName: sessionCode,
    lapCounter,
    gpSession9x16,
    lapMeta9x16,
    trackTemp,
    airTemp,
    windHumid,
    rainRisk,
    drsZones,
    preraceTitle,
  }
}
