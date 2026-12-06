/**
 * Edge-triggered HTTP bridge from theDirector -> LiveOverlay `/api/podium/*` (`server/podium-bridge.ts`).
 *
 * Guarantees:
 * - Strictly edge-triggered per `(raceId, action)` so each lifecycle event fires 1x.
 * - Timeout `300ms` default, sends `X-Secret-Token` when configured.
 * - Fail-silent when LiveOverlay is offline or returns 401/5xx.
 */

import type {
  PodiumLockPayload,
  PodiumOpenPayload,
  PodiumResolvePayload,
} from '../engine/podium-lifecycle.ts'
import type { F1DirectorConfig, PodiumBridgeStatus } from '../engine/types.ts'
import type { FetchLike } from './sse-client.ts'
import { logDirectorError, logDirectorInfo } from './error-log.ts'

export interface PodiumBridgeOptions {
  baseUrl: string
  secret?: string
  timeoutMs?: number
  retryCooldownMs?: number
  fetchFn?: FetchLike
  now?: () => number
}

type PodiumAction = 'open' | 'lock' | 'resolve'

export class PodiumBridge {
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
  private lastRaceId: string | null = null
  private lastAction: PodiumAction | null = null

  private sentKeys = new Set<string>()
  private inFlightKeys = new Set<string>()
  private nextRetryAtByKey = new Map<string, number>()
  private dispatchQueue: Promise<void> = Promise.resolve()

  constructor(options: PodiumBridgeOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.secret = (options.secret ?? '').trim()
    this.timeoutMs = Math.max(50, options.timeoutMs ?? 1500)
    this.retryCooldownMs = Math.max(0, options.retryCooldownMs ?? 5000)
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
  }

  updateConnection(params: { baseUrl?: string; secret?: string; enabled?: boolean }): void {
    if (params.baseUrl !== undefined) {
      this.baseUrl = params.baseUrl.replace(/\/+$/, '')
    }
    if (params.secret !== undefined) {
      this.secret = params.secret.trim()
    }
    if (params.enabled !== undefined) {
      this.enabled = params.enabled
    }
  }

  resetTracking(): void {
    this.sentKeys.clear()
    this.inFlightKeys.clear()
    this.nextRetryAtByKey.clear()
    this.lastRaceId = null
    this.lastAction = null
  }

  getStatus(): PodiumBridgeStatus {
    return {
      enabled: this.enabled,
      reachable: this.reachable,
      baseUrl: this.baseUrl,
      lastSuccessAtMs: this.lastSuccessAtMs,
      lastError: this.lastError,
      pushCount: this.pushCount,
      lastRaceId: this.lastRaceId,
      lastAction: this.lastAction,
      sentActions: [...this.sentKeys],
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

  private async postAction(
    raceId: string,
    action: PodiumAction,
    body: Record<string, unknown>,
  ): Promise<boolean> {
    const url = `${this.baseUrl}/api/podium/${action}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.secret) {
      headers['X-Secret-Token'] = this.secret
    }

    try {
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!res.ok) {
        this.reachable = res.status < 500 && res.status !== 401 && res.status !== 403 ? true : false
        this.lastError = `LiveOverlay HTTP ${res.status} on POST /api/podium/${action}`
        return false
      }
      this.reachable = true
      this.lastSuccessAtMs = this.now()
      this.lastError = null
      this.pushCount += 1
      this.lastRaceId = raceId
      this.lastAction = action
      return true
    } catch (err) {
      this.reachable = false
      this.lastError = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  private trigger(
    raceId: string,
    action: PodiumAction,
    body: Record<string, unknown>,
    config: F1DirectorConfig,
  ): Promise<void> {
    this.enabled = config.podium.enabled
    if (!config.podium.enabled) return this.dispatchQueue

    const key = `${raceId}:${action}`
    if (this.sentKeys.has(key) || this.inFlightKeys.has(key)) return this.dispatchQueue
    const nextRetryAt = this.nextRetryAtByKey.get(key) ?? 0
    if (this.now() < nextRetryAt) return this.dispatchQueue

    this.inFlightKeys.add(key)

    return this.enqueue(async () => {
      try {
        const ok = await this.postAction(raceId, action, body)
        if (ok) {
          this.sentKeys.add(key)
          this.nextRetryAtByKey.delete(key)
          logDirectorInfo('podium-bridge', 'TRIGGER_OK', { raceId, action })
        } else {
          this.nextRetryAtByKey.set(key, this.now() + this.retryCooldownMs)
          logDirectorError('podium-bridge', this.lastError || 'Trigger failed', { raceId, action })
        }
      } finally {
        this.inFlightKeys.delete(key)
      }
    })
  }

  triggerOpen(payload: PodiumOpenPayload, config: F1DirectorConfig): Promise<void> {
    return this.trigger(payload.raceId, 'open', payload as unknown as Record<string, unknown>, config)
  }

  triggerLock(payload: PodiumLockPayload, config: F1DirectorConfig): Promise<void> {
    return this.trigger(payload.raceId, 'lock', payload as unknown as Record<string, unknown>, config)
  }

  triggerResolve(payload: PodiumResolvePayload, config: F1DirectorConfig): Promise<void> {
    return this.trigger(payload.raceId, 'resolve', payload as unknown as Record<string, unknown>, config)
  }

  flush(): Promise<void> {
    return this.dispatchQueue
  }
}
