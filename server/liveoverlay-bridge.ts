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
  fetchFn?: FetchLike
  now?: () => number
}

export class LiveOverlayBridge {
  private baseUrl: string
  private secret: string
  private readonly timeoutMs: number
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

  private dispatchQueue: Promise<void> = Promise.resolve()

  constructor(options: LiveOverlayBridgeOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.secret = (options.secret ?? '').trim()
    this.timeoutMs = Math.max(50, options.timeoutMs ?? 250)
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
  ): Promise<Record<string, unknown> | null> {
    const url = `${this.baseUrl}${path}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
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
        return null
      }
      this.reachable = true
      this.lastSuccessAtMs = this.now()
      this.lastError = null
      if (method === 'POST') {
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
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  private async postEventState(group: string, value: string): Promise<void> {
    const path = `/api/control-state/event-states/${encodeURIComponent(group)}/set`
    await this.requestJson(path, 'POST', { value })
  }

  private async postControlText(group: string, value: string): Promise<void> {
    const path = `/api/control-state/texts/${encodeURIComponent(group)}/set`
    await this.requestJson(path, 'POST', { value })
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

    const tasks: Array<() => Promise<void>> = []

    if (snapshot.liveOverlayFlag !== this.lastPushedFlag) {
      const nextFlag = snapshot.liveOverlayFlag
      this.lastPushedFlag = nextFlag
      tasks.push(() => this.postEventState(mapping.flagEventGroup, nextFlag))
    }

    if (snapshot.liveOverlayLight !== this.lastPushedLight) {
      const nextLight = snapshot.liveOverlayLight
      this.lastPushedLight = nextLight
      tasks.push(() => this.postEventState(mapping.lightEventGroup, nextLight))
    }

    if (
      snapshot.alert.state === 'showing' &&
      snapshot.alert.alert !== null &&
      snapshot.alert.seq !== this.lastPushedAlertSeq
    ) {
      const alertSeq = snapshot.alert.seq
      const marqueeText = snapshot.alert.alert.marqueeText
      const shouldSavePrevious = !this.marqueeOverridden && mapping.restoreMarqueeOnIdle
      this.lastPushedAlertSeq = alertSeq
      this.marqueeOverridden = true
      tasks.push(async () => {
        if (shouldSavePrevious) {
          const existing = await this.readControlText(mapping.marqueeTextGroup)
          this.savedMarqueeText = existing ?? ''
        }
        await this.postControlText(mapping.marqueeTextGroup, marqueeText)
      })
    } else if (snapshot.alert.state === 'idle' && this.marqueeOverridden) {
      const shouldRestore = mapping.restoreMarqueeOnIdle
      this.marqueeOverridden = false
      tasks.push(async () => {
        if (shouldRestore) {
          await this.postControlText(mapping.marqueeTextGroup, this.savedMarqueeText)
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
    this.lastPushedFlag = 'NONE'
    this.lastPushedLight = 'OFF'
    this.marqueeOverridden = false

    return this.enqueue(async () => {
      await this.postEventState(mapping.flagEventGroup, 'NONE')
      await this.postEventState(mapping.lightEventGroup, 'OFF')
      if (shouldRestore) {
        await this.postControlText(mapping.marqueeTextGroup, this.savedMarqueeText)
      }
    })
  }

  pushTexts(
    entries: Array<{ group: string; value: string }>,
    config: F1DirectorConfig,
  ): Promise<void> {
    const mapping = config.liveOverlay
    this.enabled = mapping.enabled
    if (!mapping.enabled || entries.length === 0) {
      return this.dispatchQueue
    }

    const tasks: Array<() => Promise<void>> = []
    for (const entry of entries) {
      const group = entry.group.trim()
      if (!group) continue
      const prev = this.lastPushedTexts.get(group)
      if (prev === entry.value) continue
      this.lastPushedTexts.set(group, entry.value)
      tasks.push(() => this.postControlText(group, entry.value))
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

  flush(): Promise<void> {
    return this.dispatchQueue
  }
}
