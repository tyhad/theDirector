/**
 * Atomic JSON configuration store (`server/config-store.ts`).
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { MIN_ALERT_GAP_MS } from '../engine/alert-queue.ts'
import { MAX_DELAY_SEC, MIN_DELAY_SEC } from '../engine/delay-buffer.ts'
import {
  DEFAULT_ALERT_FILTER_CONFIG,
  DEFAULT_AS_IT_STANDS_CONFIG,
  DEFAULT_DIRECTOR_CONFIG,
  DEFAULT_LIVEOVERLAY_MAPPING,
  DEFAULT_PODIUM_AUTO_CONFIG,
} from '../engine/types.ts'
import type {
  AlertFilterConfig,
  AsItStandsConfig,
  DistanceTier,
  F1DirectorConfig,
  LiveOverlayMappingConfig,
  PodiumAutoConfig,
} from '../engine/types.ts'

const VALID_TIERS = new Set<DistanceTier>(['full', 'ge50', 'ge25', 'lt25'])

const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function cleanUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) return fallback
  return trimmed
}

function cleanGroupName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 64 || RESERVED_NAMES.has(trimmed)) return fallback
  return trimmed
}

function cleanOverrideText(value: unknown, fallback: string, maxLen = 80): string {
  if (typeof value !== 'string') return fallback
  return value.trim().slice(0, maxLen)
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function normalizeDirectorConfig(
  raw: unknown,
  base: F1DirectorConfig = DEFAULT_DIRECTOR_CONFIG,
): F1DirectorConfig {
  const input = isRecord(raw) ? raw : {}
  const rawFilters = isRecord(input.filters) ? input.filters : {}
  const rawOverlay = isRecord(input.liveOverlay) ? input.liveOverlay : {}
  const rawAsItStands = isRecord(input.asItStands) ? input.asItStands : {}
  const rawPodium = isRecord(input.podium) ? input.podium : {}

  const filters: AlertFilterConfig = {
    fastestLap: boolOr(rawFilters.fastestLap, base.filters.fastestLap ?? DEFAULT_ALERT_FILTER_CONFIG.fastestLap),
    rain: boolOr(rawFilters.rain, base.filters.rain ?? DEFAULT_ALERT_FILTER_CONFIG.rain),
    drs: boolOr(rawFilters.drs, base.filters.drs ?? DEFAULT_ALERT_FILTER_CONFIG.drs),
    penalties: boolOr(rawFilters.penalties, base.filters.penalties ?? DEFAULT_ALERT_FILTER_CONFIG.penalties),
    investigations: boolOr(rawFilters.investigations, base.filters.investigations ?? DEFAULT_ALERT_FILTER_CONFIG.investigations),
    trackLimits: boolOr(rawFilters.trackLimits, base.filters.trackLimits ?? DEFAULT_ALERT_FILTER_CONFIG.trackLimits),
    pitStops: boolOr(rawFilters.pitStops, base.filters.pitStops ?? DEFAULT_ALERT_FILTER_CONFIG.pitStops),
  }

  const baseOverlay = { ...DEFAULT_LIVEOVERLAY_MAPPING, ...base.liveOverlay }
  const liveOverlay: LiveOverlayMappingConfig = {
    enabled: boolOr(rawOverlay.enabled, baseOverlay.enabled),
    autoSessionPhase: boolOr(rawOverlay.autoSessionPhase, baseOverlay.autoSessionPhase),
    redFlagTalkDelaySec: Math.round(clampNumber(rawOverlay.redFlagTalkDelaySec, baseOverlay.redFlagTalkDelaySec, 0, 300)),
    autoPreraceCountdown: boolOr(rawOverlay.autoPreraceCountdown, baseOverlay.autoPreraceCountdown),
    specLabel9x16: cleanOverrideText(rawOverlay.specLabel9x16, baseOverlay.specLabel9x16, 32),
    weatherMinIntervalMs: Math.round(clampNumber(rawOverlay.weatherMinIntervalMs, baseOverlay.weatherMinIntervalMs, 1000, 120_000)),
    sessionPhaseGroup: cleanGroupName(rawOverlay.sessionPhaseGroup, baseOverlay.sessionPhaseGroup),
    raceFlagGroup: cleanGroupName(rawOverlay.raceFlagGroup, baseOverlay.raceFlagGroup),
    eventBannerGroup: cleanGroupName(rawOverlay.eventBannerGroup, baseOverlay.eventBannerGroup),
    trackMapGroup: cleanGroupName(rawOverlay.trackMapGroup, baseOverlay.trackMapGroup),
    asItStandsGroup: cleanGroupName(rawOverlay.asItStandsGroup, baseOverlay.asItStandsGroup),
    eventDetailTextGroup: cleanGroupName(rawOverlay.eventDetailTextGroup, baseOverlay.eventDetailTextGroup),
    gpTitleTextGroup: cleanGroupName(rawOverlay.gpTitleTextGroup, baseOverlay.gpTitleTextGroup),
    circuitTextGroup: cleanGroupName(rawOverlay.circuitTextGroup, baseOverlay.circuitTextGroup),
    sessionNameTextGroup: cleanGroupName(rawOverlay.sessionNameTextGroup, baseOverlay.sessionNameTextGroup),
    lapCounterTextGroup: cleanGroupName(rawOverlay.lapCounterTextGroup, baseOverlay.lapCounterTextGroup),
    gpSession9x16TextGroup: cleanGroupName(rawOverlay.gpSession9x16TextGroup, baseOverlay.gpSession9x16TextGroup),
    lapMeta9x16TextGroup: cleanGroupName(rawOverlay.lapMeta9x16TextGroup, baseOverlay.lapMeta9x16TextGroup),
    trackTempTextGroup: cleanGroupName(rawOverlay.trackTempTextGroup, baseOverlay.trackTempTextGroup),
    airTempTextGroup: cleanGroupName(rawOverlay.airTempTextGroup, baseOverlay.airTempTextGroup),
    windHumidTextGroup: cleanGroupName(rawOverlay.windHumidTextGroup, baseOverlay.windHumidTextGroup),
    rainRiskTextGroup: cleanGroupName(rawOverlay.rainRiskTextGroup, baseOverlay.rainRiskTextGroup),
    drsZonesTextGroup: cleanGroupName(rawOverlay.drsZonesTextGroup, baseOverlay.drsZonesTextGroup),
    preraceTitleTextGroup: cleanGroupName(rawOverlay.preraceTitleTextGroup, baseOverlay.preraceTitleTextGroup),
    gpTitleOverride: cleanOverrideText(rawOverlay.gpTitleOverride, baseOverlay.gpTitleOverride),
    circuitOverride: cleanOverrideText(rawOverlay.circuitOverride, baseOverlay.circuitOverride),
    drsZonesOverride: cleanOverrideText(rawOverlay.drsZonesOverride, baseOverlay.drsZonesOverride, 40),
  }

  const baseAs = base.asItStands ?? DEFAULT_AS_IT_STANDS_CONFIG
  const rawTier = typeof rawAsItStands.tier === 'string' ? rawAsItStands.tier.trim() : ''
  const tier: DistanceTier = VALID_TIERS.has(rawTier as DistanceTier)
    ? (rawTier as DistanceTier)
    : baseAs.tier

  const asItStands: AsItStandsConfig = {
    enabled: boolOr(rawAsItStands.enabled, baseAs.enabled ?? DEFAULT_AS_IT_STANDS_CONFIG.enabled),
    toTheFlagUrl: cleanUrl(rawAsItStands.toTheFlagUrl, baseAs.toTheFlagUrl),
    tier,
    maxRows: Math.floor(clampNumber(rawAsItStands.maxRows, baseAs.maxRows, 1, 22)),
    minIntervalMs: Math.round(clampNumber(rawAsItStands.minIntervalMs, baseAs.minIntervalMs, 1000, 60_000)),
    wdcTextGroup: cleanGroupName(rawAsItStands.wdcTextGroup, baseAs.wdcTextGroup),
    wccTextGroup: cleanGroupName(rawAsItStands.wccTextGroup, baseAs.wccTextGroup),
    wdcTitleTextGroup: cleanGroupName(rawAsItStands.wdcTitleTextGroup, baseAs.wdcTitleTextGroup),
    wccTitleTextGroup: cleanGroupName(rawAsItStands.wccTitleTextGroup, baseAs.wccTitleTextGroup),
    pushTitleText: boolOr(rawAsItStands.pushTitleText, baseAs.pushTitleText ?? DEFAULT_AS_IT_STANDS_CONFIG.pushTitleText),
  }

  const basePodium = base.podium ?? DEFAULT_PODIUM_AUTO_CONFIG
  const podium: PodiumAutoConfig = {
    enabled: boolOr(rawPodium.enabled, basePodium.enabled ?? DEFAULT_PODIUM_AUTO_CONFIG.enabled),
    includeSprint: boolOr(rawPodium.includeSprint, basePodium.includeSprint ?? DEFAULT_PODIUM_AUTO_CONFIG.includeSprint),
    openBeforeStartMin: Math.floor(clampNumber(rawPodium.openBeforeStartMin, basePodium.openBeforeStartMin, 1, 60)),
    topFinishCount: Math.floor(clampNumber(rawPodium.topFinishCount, basePodium.topFinishCount, 3, 20)),
  }

  return {
    f1DashUrl: cleanUrl(input.f1DashUrl, base.f1DashUrl),
    liveOverlayUrl: cleanUrl(input.liveOverlayUrl, base.liveOverlayUrl),
    delaySec: Math.round(clampNumber(input.delaySec, base.delaySec, MIN_DELAY_SEC, MAX_DELAY_SEC) * 10) / 10,
    alertDisplayMs: Math.round(clampNumber(input.alertDisplayMs, base.alertDisplayMs, 500, 60_000)),
    alertGapMs: Math.round(clampNumber(input.alertGapMs, base.alertGapMs, MIN_ALERT_GAP_MS, 10_000)),
    maxAlertQueue: Math.floor(clampNumber(input.maxAlertQueue, base.maxAlertQueue, 1, 50)),
    filters,
    liveOverlay,
    asItStands,
    podium,
  }
}

export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomUUID()}`
  try {
    await writeFile(tmpPath, content, 'utf-8')
    await rename(tmpPath, filePath)
  } catch (err) {
    try {
      await unlink(tmpPath)
    } catch {
      // ignore cleanup failure
    }
    throw err
  }
}

export interface ConfigStoreOptions {
  filePath: string
  envDefaults?: Partial<Pick<F1DirectorConfig, 'f1DashUrl' | 'liveOverlayUrl'>> & {
    toTheFlagUrl?: string
  }
}

export class ConfigStore {
  private readonly filePath: string
  private readonly defaults: F1DirectorConfig
  private current: F1DirectorConfig
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(options: ConfigStoreOptions) {
    this.filePath = options.filePath
    const envRaw: Record<string, unknown> = { ...(options.envDefaults ?? {}) }
    if (options.envDefaults?.toTheFlagUrl) {
      envRaw.asItStands = { toTheFlagUrl: options.envDefaults.toTheFlagUrl }
    }
    this.defaults = normalizeDirectorConfig(envRaw, DEFAULT_DIRECTOR_CONFIG)
    this.current = this.cloneConfig(this.defaults)
  }

  private cloneConfig(cfg: F1DirectorConfig): F1DirectorConfig {
    return {
      ...cfg,
      filters: { ...cfg.filters },
      liveOverlay: { ...cfg.liveOverlay },
      asItStands: { ...cfg.asItStands },
      podium: { ...cfg.podium },
    }
  }

  async load(): Promise<F1DirectorConfig> {
    try {
      const raw = await readFile(this.filePath, 'utf-8')
      this.current = normalizeDirectorConfig(JSON.parse(raw), this.defaults)
    } catch {
      this.current = this.cloneConfig(this.defaults)
    }
    return this.get()
  }

  get(): F1DirectorConfig {
    return this.cloneConfig(this.current)
  }

  async update(patch: Record<string, unknown>): Promise<F1DirectorConfig> {
    const run = this.writeQueue.then(async () => {
      const merged = normalizeDirectorConfig(patch, this.current)
      this.current = merged
      await writeFileAtomic(this.filePath, `${JSON.stringify(merged, null, 2)}\n`)
      return this.get()
    })
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}
