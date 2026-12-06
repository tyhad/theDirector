/**
 * Core data contracts for theDirector.
 *
 * Pure TypeScript definitions shared across engine/, server/, scripts/, and tests/.
 * Zero imports from Elysia, DOM, fs, or network APIs.
 */

export const PUBLIC_CORE_TOPICS = [
  'TrackStatus',
  'RaceControlMessages',
  'SessionStatus',
  'SessionInfo',
  'LapCount',
  'WeatherData',
  'ExtrapolatedClock',
  'DriverList',
] as const

export const OPTIONAL_GUARDED_TOPICS = [
  'TimingData',
  'TimingAppData',
  'TimingStats',
  'TopThree',
] as const

export const EXCLUDED_PAYWALLED_TOPICS = [
  'CarData.z',
  'Position.z',
  'TeamRadio',
  'ChampionshipPrediction',
] as const

export type PublicCoreTopic = (typeof PUBLIC_CORE_TOPICS)[number]
export type OptionalGuardedTopic = (typeof OPTIONAL_GUARDED_TOPICS)[number]
export type ExcludedPaywalledTopic = (typeof EXCLUDED_PAYWALLED_TOPICS)[number]

export type TopicStatus = 'present' | 'withheld' | 'empty' | 'missing'

export interface TopicHealthEntry {
  topic: string
  category: 'core' | 'optional' | 'excluded'
  status: TopicStatus
  summary: string
  lastUpdatedAtMs: number | null
}

export type TopicHealthMap = Record<string, TopicHealthEntry>

export interface ReplayFrameLine {
  offsetMs: number
  event: 'initial' | 'update'
  data: Record<string, unknown>
}

export type TrackFlagState =
  | 'clear'
  | 'yellow'
  | 'double_yellow'
  | 'vsc'
  | 'vsc_ending'
  | 'sc'
  | 'red'
  | 'chequered'

export type LiveOverlayFlagValue =
  | 'NONE'
  | 'GREEN'
  | 'YELLOW'
  | 'doubleYELLOW'
  | 'VSC'
  | 'SC'
  | 'RED'
  | 'Chequered Flag'

export type LiveOverlayLightValue =
  | 'OFF'
  | 'FORMATION LAP'
  | 'BLUE'
  | 'START'

export type AlertKind =
  | 'RED_FLAG'
  | 'SAFETY_CAR'
  | 'VSC'
  | 'PENALTY'
  | 'INVESTIGATION'
  | 'FASTEST_LAP'
  | 'RAIN'
  | 'DRS'
  | 'TRACK_LIMITS'
  | 'PIT'
  | 'FLAG'
  | 'OTHER'

export type AlertPriority = 0 | 1 | 2 | 3

export interface DirectorAlert {
  id: string
  kind: AlertKind
  priority: AlertPriority
  title: string
  body: string
  marqueeText: string
  driverNumber?: string
  driverTla?: string
  teamName?: string
  teamColor?: string
  lap?: number
  utc?: string
  createdAtMs: number
}

export interface DirectorAlertSnapshot {
  state: 'idle' | 'showing'
  seq: number
  alert: DirectorAlert | null
  showUntilMs: number
  queueLength: number
}

export type DirectorMode = 'auto' | 'paused' | 'manual'

export interface AlertFilterConfig {
  fastestLap: boolean
  rain: boolean
  drs: boolean
  penalties: boolean
  investigations: boolean
  trackLimits: boolean
  pitStops: boolean
  blueFlag: boolean
}

export const DEFAULT_ALERT_FILTER_CONFIG: AlertFilterConfig = {
  fastestLap: true,
  rain: true,
  drs: true,
  penalties: true,
  investigations: true,
  trackLimits: false,
  pitStops: false,
  blueFlag: false,
}

export interface LiveOverlayMappingConfig {
  enabled: boolean
  flagEventGroup: string
  lightEventGroup: string
  marqueeTextGroup: string
  greenClearMs: number
  restoreMarqueeOnIdle: boolean
}

export const DEFAULT_LIVEOVERLAY_MAPPING: LiveOverlayMappingConfig = {
  enabled: true,
  flagEventGroup: 'FLAG',
  lightEventGroup: 'LIGHT',
  marqueeTextGroup: 'MID MARQUEE',
  greenClearMs: 4000,
  restoreMarqueeOnIdle: true,
}

export type DistanceTier = 'full' | 'ge50' | 'ge25' | 'lt25'

export type ScoringSessionKind = 'race' | 'sprint'

export interface AsItStandsConfig {
  enabled: boolean
  toTheFlagUrl: string
  tier: DistanceTier
  maxRows: number
  minIntervalMs: number
  wdcTextGroup: string
  wccTextGroup: string
  titleTextGroup: string
  pushTitleText: boolean
}

export const DEFAULT_AS_IT_STANDS_CONFIG: AsItStandsConfig = {
  enabled: true,
  toTheFlagUrl: 'http://127.0.0.1:3100',
  tier: 'full',
  maxRows: 10,
  minIntervalMs: 5000,
  wdcTextGroup: 'LIVE WDC',
  wccTextGroup: 'LIVE WCC',
  titleTextGroup: 'LIVE TITLE',
  pushTitleText: false,
}

export interface AsItStandsWdcRow {
  rank: number
  baseRank: number
  deltaRank: number
  driver: string
  name: string
  team: string
  teamName: string
  points: number
  basePoints: number
  deltaPoints: number
  status: string
  gapToLeader: number
  pointsToClinch: number | null
}

export interface AsItStandsWccRow {
  rank: number
  baseRank: number
  deltaRank: number
  team: string
  name: string
  points: number
  basePoints: number
  deltaPoints: number
  status: string
  gapToLeader: number
  pointsToClinch: number | null
}

export interface AsItStandsTitleSummary {
  leader: string | null
  leaderPoints: number
  second: string | null
  secondPoints: number
  gap: number
  leaderStatus: string | null
  pointsToClinch: number | null
  clinchedBy: string | null
  wccLeader: string | null
  wccLeaderName: string | null
  wccGap: number
  wccClinchedBy: string | null
}

export interface AsItStandsSnapshot {
  season: number | null
  asOfRound: number | null
  round: number | null
  kind: ScoringSessionKind | null
  tier: DistanceTier
  liveApplied: boolean
  provisional: boolean
  withheld: boolean
  lap: number | null
  totalLaps: number | null
  sessionName: string | null
  wdcText: string
  wccText: string
  titleText: string
  titleSummary: AsItStandsTitleSummary | null
  wdcTop: AsItStandsWdcRow[]
  wccTop: AsItStandsWccRow[]
  updatedAtMs: number
}

export interface PodiumAutoConfig {
  enabled: boolean
  includeSprint: boolean
  openBeforeStartMin: number
  topFinishCount: number
}

export const DEFAULT_PODIUM_AUTO_CONFIG: PodiumAutoConfig = {
  enabled: true,
  includeSprint: true,
  openBeforeStartMin: 5,
  topFinishCount: 10,
}

export interface PodiumBridgeStatus {
  enabled: boolean
  reachable: boolean | null
  baseUrl: string
  lastSuccessAtMs: number | null
  lastError: string | null
  pushCount: number
  lastRaceId: string | null
  lastAction: 'open' | 'lock' | 'resolve' | null
  sentActions: string[]
}

export interface F1DirectorConfig {
  f1DashUrl: string
  liveOverlayUrl: string
  delaySec: number
  alertDisplayMs: number
  alertGapMs: number
  maxAlertQueue: number
  filters: AlertFilterConfig
  liveOverlay: LiveOverlayMappingConfig
  asItStands: AsItStandsConfig
  podium: PodiumAutoConfig
}

export const DEFAULT_DIRECTOR_CONFIG: F1DirectorConfig = {
  f1DashUrl: 'http://127.0.0.1:4000',
  liveOverlayUrl: 'http://127.0.0.1:3000',
  delaySec: 25,
  alertDisplayMs: 5000,
  alertGapMs: 400,
  maxAlertQueue: 12,
  filters: DEFAULT_ALERT_FILTER_CONFIG,
  liveOverlay: DEFAULT_LIVEOVERLAY_MAPPING,
  asItStands: DEFAULT_AS_IT_STANDS_CONFIG,
  podium: DEFAULT_PODIUM_AUTO_CONFIG,
}

export interface F1LiveSnapshot {
  mode: DirectorMode
  connected: boolean
  replayActive: boolean
  delaySec: number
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
  fastestLap: {
    driverTla: string
    driverNumber: string
    lapTime: string
    lap: number | null
  } | null
  alert: DirectorAlertSnapshot
  topicHealth: TopicHealthMap
  asItStands?: AsItStandsSnapshot | null
  podiumAuto?: PodiumBridgeStatus
  updatedAtMs: number
}
