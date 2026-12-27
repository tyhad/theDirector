/**
 * Pure Live Running Order Extractor & LiveOverlay Standings Formatter (`engine/live-order.ts`).
 *
 * Strictly pure TypeScript: zero imports from Elysia, DOM, fs, network, timers, or wall clocks.
 * Uses ONLY unauthenticated F1 Dash topics (`TimingData`, `DriverList`, `SessionInfo`,
 * `SessionStatus`, `LapCount`) — zero F1TV auth required.
 */

import type {
  AsItStandsTitleSummary,
  AsItStandsWccRow,
  AsItStandsWdcRow,
  ScoringSessionKind,
} from './types.ts'

export interface LiveOrderExtraction {
  kind: ScoringSessionKind | null
  sessionName: string | null
  withheld: boolean
  provisional: boolean
  lap: number | null
  totalLaps: number | null
  fixed: Record<string, number | 'out'>
  orderHash: string
}

export interface FormatStandingsOptions {
  maxRows?: number
  liveApplied?: boolean
}

const TEAM_ABBR_MAP: Record<string, string> = {
  mercedes: 'MER',
  mclaren: 'MCL',
  ferrari: 'FER',
  red_bull: 'RBR',
  redbull: 'RBR',
  'red bull racing': 'RBR',
  'red bull': 'RBR',
  aston_martin: 'AST',
  'aston martin': 'AST',
  alpine: 'ALP',
  williams: 'WIL',
  rb: 'VCB',
  racing_bulls: 'VCB',
  'racing bulls': 'VCB',
  vcarb: 'VCB',
  haas: 'HAA',
  'haas f1 team': 'HAA',
  sauber: 'AUD',
  kick_sauber: 'AUD',
  'kick sauber': 'AUD',
  audi: 'AUD',
  cadillac: 'CAD',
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

/**
 * Determine whether the current F1 session awards championship points.
 *
 * Returns:
 * - `'race'` for Grand Prix Race
 * - `'sprint'` for Sprint Race (NOT Sprint Qualifying / Sprint Shootout!)
 * - `null` for Practice, Qualifying, Sprint Qualifying, or unknown sessions
 */
export function detectScoringSessionKind(sessionInfo: unknown): ScoringSessionKind | null {
  if (!isRecord(sessionInfo)) return null
  const rawType = typeof sessionInfo.Type === 'string' ? sessionInfo.Type.trim().toLowerCase() : ''
  const rawName = typeof sessionInfo.Name === 'string' ? sessionInfo.Name.trim().toLowerCase() : ''
  const combined = `${rawType} ${rawName}`.trim()
  if (!combined) return null

  if (
    combined.includes('practice') ||
    combined.includes('qualifying') ||
    combined.includes('shootout') ||
    combined.includes('test')
  ) {
    return null
  }

  if (rawType === 'sprint' || rawName === 'sprint' || combined.includes('sprint')) {
    return 'sprint'
  }
  if (rawType === 'race' || rawName === 'race' || combined.includes('grand prix')) {
    return 'race'
  }
  return null
}

function resolveSessionName(sessionInfo: unknown): string | null {
  if (!isRecord(sessionInfo)) return null
  const meeting = isRecord(sessionInfo.Meeting) ? sessionInfo.Meeting : null
  const meetingName =
    meeting && typeof meeting.Name === 'string' && meeting.Name.trim()
      ? meeting.Name.trim()
      : null
  const sessionName =
    typeof sessionInfo.Name === 'string' && sessionInfo.Name.trim()
      ? sessionInfo.Name.trim()
      : null

  if (meetingName && sessionName && !meetingName.toLowerCase().includes(sessionName.toLowerCase())) {
    return `${meetingName} — ${sessionName}`
  }
  return meetingName || sessionName || null
}

function isProvisionalSession(state: Record<string, unknown>): boolean {
  const sessionStatus = isRecord(state.SessionStatus) ? state.SessionStatus : null
  const statusStr =
    sessionStatus && typeof sessionStatus.Status === 'string'
      ? sessionStatus.Status.trim().toLowerCase()
      : ''
  return statusStr === 'finished' || statusStr === 'finalised' || statusStr === 'ends'
}

/**
 * Extract the live scoring-zone running order + retired drivers from merged F1 Dash state.
 */
export function extractLiveOrder(state: Record<string, unknown>): LiveOrderExtraction {
  const sessionInfo = state.SessionInfo
  const kind = detectScoringSessionKind(sessionInfo)
  const sessionName = resolveSessionName(sessionInfo)
  const lapCount = isRecord(state.LapCount) ? state.LapCount : null
  const lap = readOptionalInt(lapCount?.CurrentLap)
  const totalLaps = readOptionalInt(lapCount?.TotalLaps)
  const provisional = isProvisionalSession(state)

  const timingData = isRecord(state.TimingData) ? state.TimingData : null
  if (timingData && timingData.Withheld === true) {
    return {
      kind,
      sessionName,
      withheld: true,
      provisional,
      lap,
      totalLaps,
      fixed: {},
      orderHash: 'withheld',
    }
  }

  if (!kind) {
    return {
      kind: null,
      sessionName,
      withheld: false,
      provisional,
      lap,
      totalLaps,
      fixed: {},
      orderHash: 'baseline',
    }
  }

  const driverList = isRecord(state.DriverList) ? state.DriverList : {}
  const lines = timingData && isRecord(timingData.Lines) ? timingData.Lines : {}

  const numToTla = new Map<string, string>()
  for (const [num, entry] of Object.entries(driverList)) {
    if (!isRecord(entry)) continue
    const tla = typeof entry.Tla === 'string' ? entry.Tla.trim().toUpperCase() : ''
    if (tla.length >= 2) {
      numToTla.set(String(num), tla)
    }
  }

  const maxZone = kind === 'sprint' ? 8 : 10
  const candidates: Array<{ tla: string; pos: number }> = []
  const outs: string[] = []

  for (const [num, line] of Object.entries(lines)) {
    if (!isRecord(line)) continue
    const tla = numToTla.get(String(num))
    if (!tla) continue

    if (line.Retired === true || line.Stopped === true) {
      outs.push(tla)
      continue
    }

    const pos = readOptionalInt(line.Position) ?? readOptionalInt(line.Line)
    if (pos !== null && pos >= 1 && pos <= maxZone) {
      candidates.push({ tla, pos })
    }
  }

  candidates.sort((a, b) => a.pos - b.pos || a.tla.localeCompare(b.tla))
  outs.sort((a, b) => a.localeCompare(b))

  const fixed: Record<string, number | 'out'> = {}
  const usedPos = new Set<number>()
  for (const { tla, pos } of candidates) {
    if (usedPos.has(pos) || fixed[tla] !== undefined) continue
    usedPos.add(pos)
    fixed[tla] = pos
  }
  for (const tla of outs) {
    if (fixed[tla] === undefined) {
      fixed[tla] = 'out'
    }
  }

  const entries = Object.entries(fixed).sort(([a], [b]) => a.localeCompare(b))
  const orderHash =
    entries.length === 0
      ? `baseline:${kind}`
      : `${kind}:${provisional ? 'P' : 'L'}:${entries.map(([k, v]) => `${k}=${v}`).join(',')}`

  return {
    kind,
    sessionName,
    withheld: false,
    provisional,
    lap,
    totalLaps,
    fixed,
    orderHash,
  }
}

/**
 * Convert constructor ID / name into a neat 3-letter uppercase code for aligned WCC output.
 */
export function abbreviateTeam(teamId: string, teamName?: string): string {
  const idKey = (teamId || '').trim().toLowerCase()
  if (TEAM_ABBR_MAP[idKey]) return TEAM_ABBR_MAP[idKey]

  const nameKey = (teamName || '').trim().toLowerCase()
  if (TEAM_ABBR_MAP[nameKey]) return TEAM_ABBR_MAP[nameKey]

  for (const [key, abbr] of Object.entries(TEAM_ABBR_MAP)) {
    if (nameKey && nameKey.includes(key)) return abbr
  }

  const source = (teamName || teamId || 'UNK').replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
  return (source.slice(0, 3) || 'UNK').padEnd(3, ' ')
}

function formatPointsDelta(deltaPoints: number): string {
  const signed = deltaPoints >= 0 ? `+${deltaPoints}` : String(deltaPoints)
  return signed.padStart(3, ' ')
}

function formatAlignedRows(
  items: Array<{ rank: number; code: string; basePoints: number; points: number; deltaPoints: number }>,
  options: FormatStandingsOptions = {},
): string {
  const maxRows = Math.max(1, Math.min(24, Math.floor(options.maxRows ?? 10)))
  const slice = items.slice(0, maxRows)
  if (slice.length === 0) return ''

  const liveApplied = Boolean(options.liveApplied)
  const ptsWidth = Math.max(
    3,
    ...slice.map((r) => Math.max(String(r.basePoints).length, String(r.points).length)),
  )

  return slice
    .map((row) => {
      const rankCol = String(row.rank).padStart(2, ' ')
      const codeCol = row.code.slice(0, 3).toUpperCase().padEnd(3, ' ')
      const baseCol = String(row.basePoints).padStart(ptsWidth, ' ')
      const liveCol = String(liveApplied ? row.points : row.basePoints).padStart(ptsWidth, ' ')
      const deltaCol = formatPointsDelta(liveApplied ? row.deltaPoints : 0)
      return `${rankCol}  ${codeCol}  ${baseCol}  ${liveCol}  ${deltaCol}`
    })
    .join('\n')
}

/**
 * Format 5-column aligned Top-10 WDC standings for LiveOverlay (`STANDINGS_WDC_ROWS`).
 *
 * Example:
 * ```text
 *  1  ANT  442  467  +25
 * 10  GAS   54   55   +1
 * ```
 */
export function formatLiveWdcText(
  rows: readonly AsItStandsWdcRow[],
  options: FormatStandingsOptions = {},
): string {
  return formatAlignedRows(
    rows.map((r) => ({
      rank: r.rank,
      code: r.driver,
      basePoints: r.basePoints,
      points: r.points,
      deltaPoints: r.deltaPoints,
    })),
    options,
  )
}

/**
 * Format 5-column aligned Top-10 WCC standings for LiveOverlay (`STANDINGS_WCC_ROWS`).
 */
export function formatLiveWccText(
  rows: readonly AsItStandsWccRow[],
  options: FormatStandingsOptions = {},
): string {
  return formatAlignedRows(
    rows.map((r) => ({
      rank: r.rank,
      code: abbreviateTeam(r.team, r.name),
      basePoints: r.basePoints,
      points: r.points,
      deltaPoints: r.deltaPoints,
    })),
    options,
  )
}

/**
 * Format header title for `STANDINGS_WDC_TITLE`.
 */
export function formatStandingsWdcTitle(options: {
  liveApplied?: boolean
  provisional?: boolean
  lap?: number | null
  totalLaps?: number | null
} = {}): string {
  if (!options.liveApplied) {
    return 'DRIVERS CHAMPIONSHIP · BASELINE'
  }
  const hasLap = typeof options.lap === 'number' && options.lap > 0
  const hasTotal = typeof options.totalLaps === 'number' && options.totalLaps > 0
  const lapSuffix = hasLap
    ? hasTotal
      ? ` · LAP ${options.lap} / ${options.totalLaps}`
      : ` · LAP ${options.lap}`
    : ''
  if (options.provisional) {
    return hasLap ? `PROVISIONAL WDC${lapSuffix}` : 'PROVISIONAL AS IT STANDS'
  }
  return `LIVE AS IT STANDS${lapSuffix}`
}

/**
 * Format header title for `STANDINGS_WCC_TITLE`.
 */
export function formatStandingsWccTitle(options: {
  liveApplied?: boolean
  provisional?: boolean
  lap?: number | null
  totalLaps?: number | null
} = {}): string {
  if (!options.liveApplied) {
    return 'CONSTRUCTORS CHAMPIONSHIP · BASELINE'
  }
  if (options.provisional) {
    return 'CONSTRUCTORS CHAMPIONSHIP · PROVISIONAL'
  }
  return 'CONSTRUCTORS CHAMPIONSHIP · LIVE'
}

/**
 * Format a compact 1-line broadcast summary for LiveOverlay (`LIVE TITLE`).
 */
export function formatLiveTitleText(
  summary: AsItStandsTitleSummary | null,
  options: { liveApplied?: boolean; provisional?: boolean } = {},
): string {
  if (!summary || !summary.leader) return ''

  const prefix = options.provisional
    ? 'PROVISIONAL'
    : options.liveApplied
      ? 'AS IT STANDS'
      : 'WDC STANDINGS'

  if (summary.clinchedBy) {
    const leadPhrase = summary.second
      ? `${summary.clinchedBy} +${summary.gap} over ${summary.second}`
      : summary.clinchedBy
    return `★ CLINCH PACE · ${leadPhrase} · WDC CLINCHED`
  }

  const gapPhrase = summary.second
    ? `${summary.leader} +${summary.gap} over ${summary.second}`
    : `${summary.leader} (${summary.leaderPoints} pts)`

  if (summary.pointsToClinch !== null && summary.pointsToClinch > 0) {
    return `${prefix} · ${gapPhrase} · Needs ${summary.pointsToClinch} pts`
  }

  return `${prefix} · ${gapPhrase}`
}
