/**
 * Edge-triggered HTTP driver for LiveOverlay (`server/liveoverlay-bridge.ts`).
 *
 * Drives `F1_Portrait_2` (`FLAG`, `LIGHT`, `MID MARQUEE`) exclusively through
 * LiveOverlay's existing `/api/control-state/*` endpoints (zero edits to LiveOverlay).
 *
 * Guarantees:
 * - Strictly edge-triggered: only POSTs when target value changes.
 * - Save-and-restore for `MID MARQUEE` across alert `showing -> idle`.
 * - Non-blocking serialized dispatch queue with strict timeout (`250ms` default).
 * - Fail-silent when LiveOverlay is unreachable.
 */

import type {
  F1DirectorConfig,
  F1LiveSnapshot,
  LiveOverlayFlagValue,
  LiveOverlayLightValue,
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
  lastPushedFlag: LiveOverlayFlagValue | null
  lastPushedLight: LiveOverlayLightValue | null
  marqueeOverridden: boolean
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

  private lastPushedFlag: LiveOverlayFlagValue | null = null
  private lastPushedLight: LiveOverlayLightValue | null = null
  private lastPushedAlertSeq = 0
  private lastPushedTexts = new Map<string, string>()
  private marqueeOverridden = false
  private savedMarqueeText = ''

  private nextRetryAtMs = 0
  private queuedFlag: LiveOverlayFlagValue | null = null
  private queuedLight: LiveOverlayLightValue | null = null
  private queuedAlertSeq = 0
  private queuedAlertIdle = false
  private queuedTexts = new Map<string, string>()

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
    this.lastPushedFlag = null
    this.lastPushedLight = null
    this.lastPushedAlertSeq = 0
    this.lastPushedTexts.clear()
    this.marqueeOverridden = false
    this.savedMarqueeText = ''
    this.nextRetryAtMs = 0
    this.queuedFlag = null
    this.queuedLight = null
    this.queuedAlertSeq = 0
    this.queuedAlertIdle = false
    this.queuedTexts.clear()
  }

  getStatus(): LiveOverlayBridgeStatus {
    return {
      enabled: this.enabled,
      reachable: this.reachable,
      baseUrl: this.baseUrl,
      lastSuccessAtMs: this.lastSuccessAtMs,
      lastError: this.lastError,
      pushCount: this.pushCount,
      lastPushedFlag: this.lastPushedFlag,
      lastPushedLight: this.lastPushedLight,
      marqueeOverridden: this.marqueeOverridden,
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

  private async readControlText(group: string): Promise<string | null> {
    const data = await this.requestJson('/api/control-state', 'GET')
    if (!data || typeof data !== 'object') return null
    const texts = data.texts
    if (!texts || typeof texts !== 'object') return null
    const entry = (texts as Record<string, unknown>)[group]
    if (!entry || typeof entry !== 'object') return null
    const value = (entry as Record<string, unknown>).value
    return typeof value === 'string' ? value : ''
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

    if (snapshot.liveOverlayFlag !== this.lastPushedFlag && snapshot.liveOverlayFlag !== this.queuedFlag) {
      const nextFlag = snapshot.liveOverlayFlag
      this.queuedFlag = nextFlag
      tasks.push(async () => {
        try {
          const ok = await this.postEventState(mapping.flagEventGroup, nextFlag)
          if (ok) {
            this.lastPushedFlag = nextFlag
          } else {
            this.nextRetryAtMs = this.now() + this.retryCooldownMs
          }
        } finally {
          if (this.queuedFlag === nextFlag) this.queuedFlag = null
        }
      })
    }

    if (snapshot.liveOverlayLight !== this.lastPushedLight && snapshot.liveOverlayLight !== this.queuedLight) {
      const nextLight = snapshot.liveOverlayLight
      this.queuedLight = nextLight
      tasks.push(async () => {
        try {
          const ok = await this.postEventState(mapping.lightEventGroup, nextLight)
          if (ok) {
            this.lastPushedLight = nextLight
          } else {
            this.nextRetryAtMs = this.now() + this.retryCooldownMs
          }
        } finally {
          if (this.queuedLight === nextLight) this.queuedLight = null
        }
      })
    }

    if (
      snapshot.alert.state === 'showing' &&
      snapshot.alert.alert !== null &&
      snapshot.alert.seq !== this.lastPushedAlertSeq &&
      snapshot.alert.seq !== this.queuedAlertSeq
    ) {
      const alertSeq = snapshot.alert.seq
      const marqueeText = snapshot.alert.alert.marqueeText
      const shouldSavePrevious = !this.marqueeOverridden && mapping.restoreMarqueeOnIdle
      this.queuedAlertSeq = alertSeq
      tasks.push(async () => {
        try {
          if (shouldSavePrevious) {
            const existing = await this.readControlText(mapping.marqueeTextGroup)
            this.savedMarqueeText = existing ?? ''
          }
          const ok = await this.postControlText(mapping.marqueeTextGroup, marqueeText)
          if (ok) {
            this.lastPushedAlertSeq = alertSeq
            this.marqueeOverridden = true
          } else {
            this.nextRetryAtMs = this.now() + this.retryCooldownMs
          }
        } finally {
          if (this.queuedAlertSeq === alertSeq) this.queuedAlertSeq = 0
        }
      })
    } else if (snapshot.alert.state === 'idle' && this.marqueeOverridden && !this.queuedAlertIdle) {
      const shouldRestore = mapping.restoreMarqueeOnIdle
      this.queuedAlertIdle = true
      tasks.push(async () => {
        try {
          if (!shouldRestore) {
            this.marqueeOverridden = false
            return
          }
          const ok = await this.postControlText(mapping.marqueeTextGroup, this.savedMarqueeText)
          if (ok) {
            this.marqueeOverridden = false
          } else {
            this.nextRetryAtMs = this.now() + this.retryCooldownMs
          }
        } finally {
          this.queuedAlertIdle = false
        }
      })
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

    const shouldRestore = this.marqueeOverridden && mapping.restoreMarqueeOnIdle

    return this.enqueue(async () => {
      const okFlag = await this.postEventState(mapping.flagEventGroup, 'NONE')
      if (okFlag) this.lastPushedFlag = 'NONE'
      const okLight = await this.postEventState(mapping.lightEventGroup, 'OFF')
      if (okLight) this.lastPushedLight = 'OFF'
      if (shouldRestore) {
        const okRestore = await this.postControlText(mapping.marqueeTextGroup, this.savedMarqueeText)
        if (okRestore) this.marqueeOverridden = false
      } else {
        this.marqueeOverridden = false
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
