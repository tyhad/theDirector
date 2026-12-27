/**
 * Live "As It Stands" WDC/WCC Bridge (`server/as-it-stands-bridge.ts`).
 *
 * Bridges delayed F1 Dash state -> `to-the-flag` (`POST /api/live/state`) ->
 * formatted Top-10 WDC/WCC text pushed to LiveOverlay (`LIVE WDC`, `LIVE WCC`, optional `LIVE TITLE`).
 *
 * Guarantees:
 * - Zero writes to F1GStats or `to-the-flag` SQLite (in-memory live state only).
 * - Respects Spoiler Shield delay (fed from DelayBuffer output in DirectorHub).
 * - Honors `TimingData.Withheld === true` (freezes last values, never zeroes points).
 * - Throttled (`minIntervalMs`, default 5s) + deduplicated on `(orderHash, tier, maxRows)`.
 * - Fail-silent when `to-the-flag` is offline or returns 401/500.
 */

import {
  extractLiveOrder,
  formatLiveTitleText,
  formatLiveWccText,
  formatLiveWdcText,
  formatStandingsWccTitle,
  formatStandingsWdcTitle,
} from '../engine/live-order.ts'
import type {
  AsItStandsSnapshot,
  AsItStandsTitleSummary,
  AsItStandsWccRow,
  AsItStandsWdcRow,
  DistanceTier,
  F1DirectorConfig,
  ScoringSessionKind,
} from '../engine/types.ts'
import type { FetchLike } from './sse-client.ts'
import { logDirectorError, logDirectorInfo } from './error-log.ts'

export interface AsItStandsBridgeStatus {
  enabled: boolean
  reachable: boolean | null
  baseUrl: string
  lastSuccessAtMs: number | null
  lastError: string | null
  computeCount: number
  lastOrderHash: string | null
  withheld: boolean
}

export interface AsItStandsBridgeOptions {
  baseUrl: string
  writeToken?: string
  enabled?: boolean
  timeoutMs?: number
  fetchFn?: FetchLike
  now?: () => number
  onSnapshot?: (snapshot: AsItStandsSnapshot, config: F1DirectorConfig) => Promise<boolean | void> | boolean | void
}

export class AsItStandsBridge {
  private baseUrl: string
  private writeToken: string
  private readonly timeoutMs: number
  private readonly fetchFn: FetchLike
  private readonly now: () => number
  private readonly onSnapshot?: (
    snapshot: AsItStandsSnapshot,
    config: F1DirectorConfig,
  ) => Promise<boolean | void> | boolean | void

  private enabled = true
  private reachable: boolean | null = null
  private lastSuccessAtMs: number | null = null
  private lastError: string | null = null
  private computeCount = 0
  private lastOrderHash: string | null = null
  private lastKey: string | null = null
  private lastComputeAtMs: number | null = null
  private lastAttemptAtMs: number | null = null
  private withheld = false
  private snapshot: AsItStandsSnapshot | null = null
  private inFlight: Promise<AsItStandsSnapshot | null> | null = null

  constructor(options: AsItStandsBridgeOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.writeToken = (options.writeToken ?? '').trim()
    this.enabled = options.enabled ?? true
    this.timeoutMs = Math.max(50, options.timeoutMs ?? 2000)
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
    this.onSnapshot = options.onSnapshot
  }

  updateConnection(params: { baseUrl?: string; writeToken?: string; enabled?: boolean }): void {
    if (params.baseUrl !== undefined) {
      this.baseUrl = params.baseUrl.replace(/\/+$/, '')
    }
    if (params.writeToken !== undefined) {
      this.writeToken = params.writeToken.trim()
    }
    if (params.enabled !== undefined) {
      this.enabled = params.enabled
    }
  }

  resetTracking(): void {
    this.lastOrderHash = null
    this.lastKey = null
    this.lastComputeAtMs = null
    this.lastAttemptAtMs = null
    this.withheld = false
  }

  getStatus(): AsItStandsBridgeStatus {
    return {
      enabled: this.enabled,
      reachable: this.reachable,
      baseUrl: this.baseUrl,
      lastSuccessAtMs: this.lastSuccessAtMs,
      lastError: this.lastError,
      computeCount: this.computeCount,
      lastOrderHash: this.lastOrderHash,
      withheld: this.withheld,
    }
  }

  getSnapshot(): AsItStandsSnapshot | null {
    if (!this.snapshot) return null
    return {
      ...this.snapshot,
      titleSummary: this.snapshot.titleSummary ? { ...this.snapshot.titleSummary } : null,
      wdcTop: this.snapshot.wdcTop.map((r) => ({ ...r })),
      wccTop: this.snapshot.wccTop.map((r) => ({ ...r })),
    }
  }

  private buildHeaders(includeJson: boolean): Record<string, string> {
    const headers: Record<string, string> = {}
    if (includeJson) {
      headers['Content-Type'] = 'application/json'
    }
    if (this.writeToken) {
      headers['Authorization'] = `Bearer ${this.writeToken}`
    }
    return headers
  }

  processState(
    state: Record<string, unknown>,
    nowMs: number,
    config: F1DirectorConfig,
    options: { force?: boolean } = {},
  ): Promise<AsItStandsSnapshot | null> {
    const asCfg = config.asItStands
    this.enabled = asCfg.enabled
    this.baseUrl = asCfg.toTheFlagUrl.replace(/\/+$/, '')

    if (!asCfg.enabled) {
      return Promise.resolve(this.snapshot)
    }

    const order = extractLiveOrder(state)
    if (order.withheld) {
      this.withheld = true
      if (this.snapshot) {
        this.snapshot = { ...this.snapshot, withheld: true }
      }
      return Promise.resolve(this.snapshot)
    }
    this.withheld = false

    const key = `${order.orderHash}|${asCfg.tier}|${asCfg.maxRows}|${order.lap ?? ''}`
    const force = options.force === true

    if (!force) {
      if (this.inFlight) {
        return this.inFlight
      }
      if (key === this.lastKey && this.snapshot !== null) {
        return Promise.resolve(this.snapshot)
      }
      if (this.lastAttemptAtMs !== null && nowMs - this.lastAttemptAtMs < asCfg.minIntervalMs) {
        return Promise.resolve(this.snapshot)
      }
    }

    this.lastAttemptAtMs = nowMs
    const run = (async (): Promise<AsItStandsSnapshot | null> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), this.timeoutMs)
      const prevError = this.lastError
      const wasReachable = this.reachable
      try {
        const res = await this.fetchFn(`${this.baseUrl}/api/live/state`, {
          method: 'POST',
          headers: this.buildHeaders(true),
          body: JSON.stringify({
            ...(order.kind ? { kind: order.kind } : {}),
            tier: asCfg.tier,
            fixed: order.fixed,
            provisional: order.provisional,
            lap: order.lap,
            totalLaps: order.totalLaps,
            sessionName: order.sessionName,
          }),
          signal: controller.signal,
        })

        if (!res.ok) {
          this.reachable = res.status < 500 && res.status !== 401 && res.status !== 403 ? true : false
          this.lastError = `to-the-flag HTTP ${res.status} on POST /api/live/state`
          if (wasReachable !== this.reachable || prevError !== this.lastError) {
            logDirectorError('to-the-flag.http', this.lastError, { baseUrl: this.baseUrl })
          }
          return this.snapshot
        }

        const data = (await res.json()) as Record<string, unknown>
        const wdc = Array.isArray(data.wdc) ? (data.wdc as AsItStandsWdcRow[]) : []
        const wcc = Array.isArray(data.wcc) ? (data.wcc as AsItStandsWccRow[]) : []
        const titleSummary =
          data.titleSummary && typeof data.titleSummary === 'object'
            ? (data.titleSummary as AsItStandsTitleSummary)
            : null
        const liveApplied = Boolean(data.liveApplied)
        const provisional = Boolean(data.provisional)
        const maxRows = asCfg.maxRows

        const lap = typeof data.lap === 'number' ? data.lap : order.lap
        const totalLaps = typeof data.totalLaps === 'number' ? data.totalLaps : order.totalLaps
        const wdcText = formatLiveWdcText(wdc, { maxRows, liveApplied })
        const wccText = formatLiveWccText(wcc, { maxRows, liveApplied })
        const wdcTitleText = formatStandingsWdcTitle({ liveApplied, provisional, lap, totalLaps })
        const wccTitleText = formatStandingsWccTitle({ liveApplied, provisional, lap, totalLaps })
        const titleText = formatLiveTitleText(titleSummary, { liveApplied, provisional })

        const nextSnapshot: AsItStandsSnapshot = {
          season: typeof data.season === 'number' ? data.season : null,
          asOfRound: typeof data.asOfRound === 'number' ? data.asOfRound : null,
          round: typeof data.round === 'number' ? data.round : null,
          kind:
            data.kind === 'race' || data.kind === 'sprint'
              ? (data.kind as ScoringSessionKind)
              : null,
          tier: (typeof data.tier === 'string' ? data.tier : asCfg.tier) as DistanceTier,
          liveApplied,
          provisional,
          withheld: false,
          lap,
          totalLaps,
          sessionName:
            typeof data.sessionName === 'string' ? data.sessionName : order.sessionName,
          wdcText,
          wccText,
          wdcTitleText,
          wccTitleText,
          titleText,
          titleSummary,
          wdcTop: wdc.slice(0, maxRows),
          wccTop: wcc.slice(0, maxRows),
          updatedAtMs: nowMs,
        }

        this.snapshot = nextSnapshot
        this.reachable = true
        this.lastSuccessAtMs = nowMs
        this.lastError = null
        this.computeCount += 1
        this.lastOrderHash = order.orderHash
        this.lastComputeAtMs = nowMs

        const pushResult = this.onSnapshot ? await this.onSnapshot(nextSnapshot, config) : true
        if (pushResult === false) {
          this.lastKey = null
        } else {
          this.lastKey = key
        }
        return nextSnapshot
      } catch (err) {
        this.reachable = false
        this.lastError = err instanceof Error ? err.message : String(err)
        if (wasReachable !== false || prevError !== this.lastError) {
          logDirectorError('to-the-flag.network', this.lastError, { baseUrl: this.baseUrl })
        }
        return this.snapshot
      } finally {
        clearTimeout(timer)
      }
    })()

    const wrapped = run.finally(() => {
      if (this.inFlight === wrapped) {
        this.inFlight = null
      }
    })
    this.inFlight = wrapped

    return wrapped
  }

  async clearRemote(): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    this.resetTracking()
    this.snapshot = null
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/live/state`, {
        method: 'DELETE',
        headers: this.buildHeaders(false),
        signal: controller.signal,
      })
      if (!res.ok) {
        this.reachable = res.status < 500 && res.status !== 401 && res.status !== 403 ? true : false
        this.lastError = `to-the-flag HTTP ${res.status} on DELETE /api/live/state`
        return false
      }
      this.reachable = true
      this.lastSuccessAtMs = this.now()
      this.lastError = null
      return true
    } catch (err) {
      this.reachable = false
      this.lastError = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  async checkHealth(): Promise<{ reachable: boolean; recovered: boolean }> {
    const wasUnreachable = this.reachable === false
    const prevError = this.lastError
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/health`, {
        method: 'GET',
        headers: this.buildHeaders(false),
        signal: controller.signal,
      })
      if (!res.ok) {
        this.reachable = false
        this.lastError = `to-the-flag HTTP ${res.status} on GET /api/health`
        if (!wasUnreachable || prevError !== this.lastError) {
          logDirectorError('to-the-flag.health', this.lastError, { baseUrl: this.baseUrl })
        }
        return { reachable: false, recovered: false }
      }
      this.reachable = true
      this.lastSuccessAtMs = this.now()
      this.lastError = null
      if (wasUnreachable) {
        this.resetTracking()
        logDirectorInfo('to-the-flag', 'RECOVERED', { baseUrl: this.baseUrl })
        return { reachable: true, recovered: true }
      }
      return { reachable: true, recovered: false }
    } catch (err) {
      this.reachable = false
      this.lastError = err instanceof Error ? err.message : String(err)
      if (!wasUnreachable || prevError !== this.lastError) {
        logDirectorError('to-the-flag.health', this.lastError, { baseUrl: this.baseUrl })
      }
      return { reachable: false, recovered: false }
    } finally {
      clearTimeout(timer)
    }
  }

  async flush(): Promise<void> {
    if (this.inFlight) {
      await this.inFlight
    }
  }
}
