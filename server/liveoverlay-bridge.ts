/**
 * Edge-triggered HTTP driver for LiveOverlay (`server/liveoverlay-bridge.ts`).
 *
 * Drives Tyhad Watchalong 2027 (`tyhad-watchalong-2027`: `watchalong-16x9` & `watchalong-9x16`)
 * exclusively through LiveOverlay's `/api/control-state/*` endpoints.
 *
 * Guarantees:
 * - Strictly edge-triggered: only POSTs when target value changes.
 * - HTTP 2xx commit-only: failed pushes do not poison edge caches.
 * - Event Banner ordering: always POSTs `EVENT_DETAIL` BEFORE activating `EVENT_BANNER`.
 * - Weather throttling: pushes `TRACK_TEMP`, `AIR_TEMP`, `WIND_HUMID`, `RAIN_RISK`
 *   at most once per `weatherMinIntervalMs` (default 30s), except immediately on
 *   first push or when `rainfall` flips.
 * - Never touches the 14 editorial Phase Card slots (only opt-in `PRERACE_TITLE`).
 * - Non-blocking serialized dispatch queue with retry cooldown and health recovery.
 */

import type {
  AsItStandsViewValue,
  EventBannerValue,
  F1DirectorConfig,
  F1LiveSnapshot,
  RaceFlagValue,
  SessionPhaseValue,
  TrackMapValue,
} from '../engine/types.ts'
import type { FetchLike } from './sse-client.ts'
import { logDirectorError, logDirectorInfo } from './error-log.ts'

export interface LiveOverlayBridgeStatus {
  enabled: boolean
  reachable: boolean | null
  baseUrl: string
  lastSuccessAtMs: number | null
  lastError: string | null
  pushCount: number
  lastPushedPhase: SessionPhaseValue | null
  lastPushedFlag: RaceFlagValue | null
  lastPushedBanner: EventBannerValue | null
  lastPushedTrackMap: TrackMapValue | null
  lastPushedAsItStands: AsItStandsViewValue | null
}

export interface LiveOverlayBridgeOptions {
  baseUrl: string
  secret?: string
  timeoutMs?: number
  retryCooldownMs?: number
  fetchFn?: FetchLike
  now?: () => number
}

export class LiveOverlayBridge {
  private baseUrl: string
  private secret: string
  private readonly timeoutMs: number
  private readonly retryCooldownMs: number
  private readonly fetchFn: FetchLike
  private readonly now: () => number

  private enabled = true
  private reachable: boolean | null = null
  private lastSuccessAtMs: number | null = null
  private lastError: string | null = null
  private pushCount = 0

  private lastPushedPhase: SessionPhaseValue | null = null
  private lastPushedFlag: RaceFlagValue | null = null
  private lastPushedBanner: EventBannerValue | null = null
  private lastPushedTrackMap: TrackMapValue | null = null
  private lastPushedAsItStands: AsItStandsViewValue | null = null

  private lastPushedEventStates = new Map<string, string>()
  private queuedEventStates = new Map<string, string>()
  private lastPushedTexts = new Map<string, string>()
  private queuedTexts = new Map<string, string>()

  private lastWeatherPushAtMs: number | null = null
  private lastWeatherRainfall: boolean | null = null
  private weatherPushQueued = false

  private nextRetryAtMs = 0
  private dispatchQueue: Promise<void> = Promise.resolve()

  constructor(options: LiveOverlayBridgeOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.secret = (options.secret ?? '').trim()
    this.timeoutMs = Math.max(50, options.timeoutMs ?? 1500)
    this.retryCooldownMs = Math.max(0, options.retryCooldownMs ?? 3000)
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
  }

  updateConnection(params: { baseUrl?: string; secret?: string }): void {
    if (params.baseUrl !== undefined) {
      this.baseUrl = params.baseUrl.replace(/\/+$/, '')
    }
    if (params.secret !== undefined) {
      this.secret = params.secret.trim()
    }
  }

  resetTracking(): void {
    this.lastPushedPhase = null
    this.lastPushedFlag = null
    this.lastPushedBanner = null
    this.lastPushedTrackMap = null
    this.lastPushedAsItStands = null
    this.lastPushedEventStates.clear()
    this.queuedEventStates.clear()
    this.lastPushedTexts.clear()
    this.queuedTexts.clear()
    this.lastWeatherPushAtMs = null
    this.lastWeatherRainfall = null
    this.weatherPushQueued = false
    this.nextRetryAtMs = 0
  }

  getStatus(): LiveOverlayBridgeStatus {
    return {
      enabled: this.enabled,
      reachable: this.reachable,
      baseUrl: this.baseUrl,
      lastSuccessAtMs: this.lastSuccessAtMs,
      lastError: this.lastError,
      pushCount: this.pushCount,
      lastPushedPhase: this.lastPushedPhase,
      lastPushedFlag: this.lastPushedFlag,
      lastPushedBanner: this.lastPushedBanner,
      lastPushedTrackMap: this.lastPushedTrackMap,
      lastPushedAsItStands: this.lastPushedAsItStands,
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.dispatchQueue.then(task, task)
    this.dispatchQueue = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  private buildHeaders(includeJson: boolean): Record<string, string> {
    const headers: Record<string, string> = {}
    if (includeJson) {
      headers['Content-Type'] = 'application/json'
    }
    if (this.secret) {
      headers['X-Secret-Token'] = this.secret
    }
    return headers
  }

  private async requestJson(
    path: string,
    method: 'GET' | 'POST',
    body?: Record<string, unknown>,
    options: { countPush?: boolean } = {},
  ): Promise<Record<string, unknown> | null> {
    const url = `${this.baseUrl}${path}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const prevError = this.lastError
    const wasReachable = this.reachable
    try {
      const res = await this.fetchFn(url, {
        method,
        headers: this.buildHeaders(method === 'POST'),
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: controller.signal,
      })
      if (!res.ok) {
        this.reachable = res.status < 500 && res.status !== 401 && res.status !== 403 ? true : false
        this.lastError = `LiveOverlay HTTP ${res.status} on ${method} ${path}`
        if (wasReachable !== this.reachable || prevError !== this.lastError) {
          logDirectorError('liveoverlay.http', this.lastError, { url })
        }
        return null
      }
      this.reachable = true
      this.lastSuccessAtMs = this.now()
      this.lastError = null
      this.nextRetryAtMs = 0
      if (method === 'POST' && options.countPush !== false) {
        this.pushCount += 1
      }
      try {
        return (await res.json()) as Record<string, unknown>
      } catch {
        return {}
      }
    } catch (err) {
      this.reachable = false
      this.lastError = err instanceof Error ? err.message : String(err)
      if (wasReachable !== false || prevError !== this.lastError) {
        logDirectorError('liveoverlay.network', this.lastError, { url })
      }
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  async checkHealth(): Promise<{ reachable: boolean; recovered: boolean }> {
    const wasUnreachable = this.reachable === false
    const data = await this.requestJson('/api/health', 'GET', undefined, { countPush: false })
    if (data !== null) {
      if (wasUnreachable) {
        this.resetTracking()
        logDirectorInfo('liveoverlay', 'RECOVERED', { baseUrl: this.baseUrl })
        return { reachable: true, recovered: true }
      }
      return { reachable: true, recovered: false }
    }
    return { reachable: false, recovered: false }
  }

  private async postEventState(group: string, value: string): Promise<boolean> {
    const path = `/api/control-state/event-states/${encodeURIComponent(group)}/set`
    return (await this.requestJson(path, 'POST', { value })) !== null
  }

  private async postControlText(group: string, value: string): Promise<boolean> {
    const path = `/api/control-state/texts/${encodeURIComponent(group)}/set`
    return (await this.requestJson(path, 'POST', { value })) !== null
  }

  private queueEventState(
    tasks: Array<() => Promise<void>>,
    group: string,
    value: string,
    onSuccess?: () => void,
  ): void {
    const trimmed = group.trim()
    if (!trimmed) return
    if (this.lastPushedEventStates.get(trimmed) === value) return
    if (this.queuedEventStates.get(trimmed) === value) return
    this.queuedEventStates.set(trimmed, value)
    tasks.push(async () => {
      try {
        const ok = await this.postEventState(trimmed, value)
        if (ok) {
          this.lastPushedEventStates.set(trimmed, value)
          onSuccess?.()
        } else {
          this.nextRetryAtMs = this.now() + this.retryCooldownMs
        }
      } finally {
        if (this.queuedEventStates.get(trimmed) === value) {
          this.queuedEventStates.delete(trimmed)
        }
      }
    })
  }

  private queueText(
    tasks: Array<() => Promise<void>>,
    group: string,
    value: string | null | undefined,
  ): boolean {
    const trimmed = group.trim()
    if (!trimmed || value === null || value === undefined || value === '') return false
    if (this.lastPushedTexts.get(trimmed) === value) return false
    if (this.queuedTexts.get(trimmed) === value) return false
    this.queuedTexts.set(trimmed, value)
    tasks.push(async () => {
      try {
        const ok = await this.postControlText(trimmed, value)
        if (ok) {
          this.lastPushedTexts.set(trimmed, value)
        } else {
          this.nextRetryAtMs = this.now() + this.retryCooldownMs
        }
      } finally {
        if (this.queuedTexts.get(trimmed) === value) {
          this.queuedTexts.delete(trimmed)
        }
      }
    })
    return true
  }

  apply(snapshot: F1LiveSnapshot, config: F1DirectorConfig): Promise<void> {
    const mapping = config.liveOverlay
    this.enabled = mapping.enabled
    if (!mapping.enabled) {
      return this.dispatchQueue
    }
    if (this.reachable === false && this.now() < this.nextRetryAtMs) {
      return this.dispatchQueue
    }

    const tasks: Array<() => Promise<void>> = []

    // 1. Primary Event States: SESSION_PHASE, RACE_FLAG, TRACK_MAP
    this.queueEventState(tasks, mapping.sessionPhaseGroup, snapshot.sessionPhase, () => {
      this.lastPushedPhase = snapshot.sessionPhase
    })
    this.queueEventState(tasks, mapping.raceFlagGroup, snapshot.raceFlag, () => {
      this.lastPushedFlag = snapshot.raceFlag
    })
    this.queueEventState(tasks, mapping.trackMapGroup, snapshot.trackMap, () => {
      this.lastPushedTrackMap = snapshot.trackMap
    })
    this.queueEventState(tasks, mapping.asItStandsGroup, snapshot.asItStandsView, () => {
      this.lastPushedAsItStands = snapshot.asItStandsView
    })

    // 2. EVENT_BANNER + EVENT_DETAIL (always POST EVENT_DETAIL BEFORE activating EVENT_BANNER)
    if (snapshot.eventBanner !== 'OFF') {
      this.queueText(tasks, mapping.eventDetailTextGroup, snapshot.eventDetail)
      this.queueEventState(tasks, mapping.eventBannerGroup, snapshot.eventBanner, () => {
        this.lastPushedBanner = snapshot.eventBanner
      })
    } else {
      this.queueEventState(tasks, mapping.eventBannerGroup, 'OFF', () => {
        this.lastPushedBanner = 'OFF'
      })
    }

    // 3. Immediate Race Control Bar texts + DRS_ZONES
    const texts = snapshot.overlayTexts
    this.queueText(tasks, mapping.gpTitleTextGroup, texts.gpTitle)
    this.queueText(tasks, mapping.circuitTextGroup, texts.circuit)
    this.queueText(tasks, mapping.sessionNameTextGroup, texts.sessionName)
    this.queueText(tasks, mapping.lapCounterTextGroup, texts.lapCounter)
    this.queueText(tasks, mapping.gpSession9x16TextGroup, texts.gpSession9x16)
    this.queueText(tasks, mapping.lapMeta9x16TextGroup, texts.lapMeta9x16)
    this.queueText(tasks, mapping.drsZonesTextGroup, texts.drsZones)

    // 4. Throttled Track & Weather texts (immediate on first push or rainfall flip)
    const nowMs = this.now()
    const weatherEntries: Array<{ group: string; value: string | null }> = [
      { group: mapping.trackTempTextGroup, value: texts.trackTemp },
      { group: mapping.airTempTextGroup, value: texts.airTemp },
      { group: mapping.windHumidTextGroup, value: texts.windHumid },
      { group: mapping.rainRiskTextGroup, value: texts.rainRisk },
    ]
    const pendingWeather = weatherEntries.filter((entry) => {
      const group = entry.group.trim()
      if (!group || entry.value === null || entry.value === '') return false
      return this.lastPushedTexts.get(group) !== entry.value
    })
    const weatherDue =
      this.lastWeatherPushAtMs === null ||
      this.lastWeatherRainfall !== snapshot.rainfall ||
      nowMs - this.lastWeatherPushAtMs >= mapping.weatherMinIntervalMs

    if (pendingWeather.length > 0 && weatherDue && !this.weatherPushQueued) {
      const targetRainfall = snapshot.rainfall
      this.weatherPushQueued = true
      tasks.push(async () => {
        try {
          let allOk = true
          for (const item of pendingWeather) {
            const group = item.group.trim()
            const val = item.value!
            const ok = await this.postControlText(group, val)
            if (ok) {
              this.lastPushedTexts.set(group, val)
            } else {
              allOk = false
              this.nextRetryAtMs = this.now() + this.retryCooldownMs
            }
          }
          if (allOk) {
            this.lastWeatherPushAtMs = this.now()
            this.lastWeatherRainfall = targetRainfall
          }
        } finally {
          this.weatherPushQueued = false
        }
      })
    }

    // 5. Opt-in PRERACE_TITLE countdown (never touch other 14 Phase Card slots)
    if (
      mapping.autoPreraceCountdown &&
      snapshot.sessionPhase === 'PRE-RACE' &&
      texts.preraceTitle !== null
    ) {
      this.queueText(tasks, mapping.preraceTitleTextGroup, texts.preraceTitle)
    }

    if (tasks.length === 0) {
      return this.dispatchQueue
    }

    return this.enqueue(async () => {
      for (const task of tasks) {
        await task()
      }
    })
  }

  forceClear(config: F1DirectorConfig): Promise<void> {
    const mapping = config.liveOverlay
    this.enabled = mapping.enabled
    if (!mapping.enabled) {
      return this.dispatchQueue
    }

    return this.enqueue(async () => {
      const okFlag = await this.postEventState(mapping.raceFlagGroup, 'CLEAR')
      if (okFlag) {
        this.lastPushedEventStates.set(mapping.raceFlagGroup.trim(), 'CLEAR')
        this.lastPushedFlag = 'CLEAR'
      }
      const okBanner = await this.postEventState(mapping.eventBannerGroup, 'OFF')
      if (okBanner) {
        this.lastPushedEventStates.set(mapping.eventBannerGroup.trim(), 'OFF')
        this.lastPushedBanner = 'OFF'
      }
    })
  }

  pushTexts(
    entries: Array<{ group: string; value: string }>,
    config: F1DirectorConfig,
  ): Promise<boolean> {
    const mapping = config.liveOverlay
    this.enabled = mapping.enabled
    if (!mapping.enabled || entries.length === 0) {
      return this.dispatchQueue.then(() => true)
    }
    if (this.reachable === false && this.now() < this.nextRetryAtMs) {
      return this.dispatchQueue.then(() => false)
    }

    const pending: Array<{ group: string; value: string }> = []
    for (const entry of entries) {
      const group = entry.group.trim()
      if (!group) continue
      if (this.lastPushedTexts.get(group) === entry.value) continue
      if (this.queuedTexts.get(group) === entry.value) continue
      this.queuedTexts.set(group, entry.value)
      pending.push({ group, value: entry.value })
    }

    if (pending.length === 0) {
      return this.dispatchQueue.then(() => true)
    }

    let allOk = true
    const run = this.enqueue(async () => {
      for (const item of pending) {
        try {
          const ok = await this.postControlText(item.group, item.value)
          if (ok) {
            this.lastPushedTexts.set(item.group, item.value)
          } else {
            allOk = false
            this.nextRetryAtMs = this.now() + this.retryCooldownMs
          }
        } finally {
          if (this.queuedTexts.get(item.group) === item.value) {
            this.queuedTexts.delete(item.group)
          }
        }
      }
    })
    return run.then(() => allOk)
  }

  flush(): Promise<void> {
    return this.dispatchQueue
  }
}
