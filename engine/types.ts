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

export type SessionPhaseValue =
  | 'LIVE'
  | 'PRE-RACE'
  | 'RED FLAG TALK'
  | 'POST-RACE'

export type RaceFlagValue =
  | 'CLEAR'
  | 'YELLOW'
  | 'VSC'
  | 'SC'
  | 'RED'
  | 'CHEQUERED'

export type EventBannerValue =
  | 'OFF'
  | 'FASTEST LAP'
  | 'PENALTY'
  | 'INVESTIGATION'
  | 'PIT WINDOW'
  | 'WEATHER'

export type ActiveEventBannerValue = Exclude<EventBannerValue, 'OFF'>

export type TrackMapValue = 'ON' | 'OFF'

export type AsItStandsViewValue = 'OFF' | 'WDC' | 'WCC'

export interface WatchalongOverlayTexts {
  gpTitle: string | null
  circuit: string | null
  sessionName: string | null
  lapCounter: string | null
  gpSession9x16: string | null
  lapMeta9x16: string | null
  trackTemp: string | null
  airTemp: string | null
  windHumid: string | null
  rainRisk: string | null
  drsZones: string | null
  preraceTitle: string | null
}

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
  bannerType?: ActiveEventBannerValue
  bannerDetail?: string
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
}

export const DEFAULT_ALERT_FILTER_CONFIG: AlertFilterConfig = {
  fastestLap: true,
  rain: true,
  drs: true,
  penalties: true,
  investigations: true,
  trackLimits: false,
  pitStops: false,
}

export interface LiveOverlayMappingConfig {
  enabled: boolean
  autoSessionPhase: boolean
  redFlagTalkDelaySec: number
  autoPreraceCountdown: boolean
  specLabel9x16: string
  weatherMinIntervalMs: number
  sessionPhaseGroup: string
  raceFlagGroup: string
  eventBannerGroup: string
  trackMapGroup: string
  asItStandsGroup: string
  eventDetailTextGroup: string
  gpTitleTextGroup: string
  circuitTextGroup: string
  sessionNameTextGroup: string
  lapCounterTextGroup: string
  gpSession9x16TextGroup: string
  lapMeta9x16TextGroup: string
  trackTempTextGroup: string
  airTempTextGroup: string
  windHumidTextGroup: string
  rainRiskTextGroup: string
  drsZonesTextGroup: string
  preraceTitleTextGroup: string
  gpTitleOverride: string
  circuitOverride: string
  drsZonesOverride: string
}

export const DEFAULT_LIVEOVERLAY_MAPPING: LiveOverlayMappingConfig = {
  enabled: true,
  autoSessionPhase: false,
  redFlagTalkDelaySec: 30,
  autoPreraceCountdown: false,
  specLabel9x16: 'SPEC 2027',
  weatherMinIntervalMs: 30_000,
  sessionPhaseGroup: 'SESSION_PHASE',
  raceFlagGroup: 'RACE_FLAG',
  eventBannerGroup: 'EVENT_BANNER',
  trackMapGroup: 'TRACK_MAP',
  asItStandsGroup: 'AS_IT_STANDS',
  eventDetailTextGroup: 'EVENT_DETAIL',
  gpTitleTextGroup: 'GP_TITLE',
  circuitTextGroup: 'CIRCUIT',
  sessionNameTextGroup: 'SESSION_NAME',
  lapCounterTextGroup: 'LAP_COUNTER',
  gpSession9x16TextGroup: 'GP_SESSION_9X16',
  lapMeta9x16TextGroup: 'LAP_META_9X16',
  trackTempTextGroup: 'TRACK_TEMP',
  airTempTextGroup: 'AIR_TEMP',
  windHumidTextGroup: 'WIND_HUMID',
  rainRiskTextGroup: 'RAIN_RISK',
  drsZonesTextGroup: 'DRS_ZONES',
  preraceTitleTextGroup: 'PRERACE_TITLE',
  gpTitleOverride: '',
  circuitOverride: '',
  drsZonesOverride: '',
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
  wdcTitleTextGroup: string
  wccTitleTextGroup: string
  pushTitleText: boolean
}

export const DEFAULT_AS_IT_STANDS_CONFIG: AsItStandsConfig = {
  enabled: true,
  toTheFlagUrl: 'http://127.0.0.1:3100',
  tier: 'full',
  maxRows: 10,
  minIntervalMs: 5000,
  wdcTextGroup: 'STANDINGS_WDC_ROWS',
  wccTextGroup: 'STANDINGS_WCC_ROWS',
  wdcTitleTextGroup: 'STANDINGS_WDC_TITLE',
  wccTitleTextGroup: 'STANDINGS_WCC_TITLE',
  pushTitleText: true,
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
  wdcTitleText: string
  wccTitleText: string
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
  alertDisplayMs: 8000,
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
  sessionPhase: SessionPhaseValue
  suggestedSessionPhase: SessionPhaseValue
  raceFlag: RaceFlagValue
  eventBanner: EventBannerValue
  eventDetail: string | null
  trackMap: TrackMapValue
  asItStandsView: AsItStandsViewValue
  sessionName: string | null
  sessionType: string | null
  qualifyingPart: string | null
  currentLap: number | null
  totalLaps: number | null
  clockRemaining: string | null
  rainfall: boolean
  trackTempC: string | null
  airTempC: string | null
  windKph: number | null
  humidityPct: number | null
  drsActive: boolean | null
  overlayTexts: WatchalongOverlayTexts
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
