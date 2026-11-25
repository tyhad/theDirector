import { DEFAULT_DIRECTOR_CONFIG } from './types.ts'
import type { AlertPriority, DirectorAlert, DirectorAlertSnapshot } from './types.ts'

export const MIN_ALERT_GAP_MS = 300

export interface AlertQueueOptions {
  alertDisplayMs?: number
  alertGapMs?: number
  maxAlertQueue?: number
}

interface ResolvedQueueOptions {
  alertDisplayMs: number
  effectiveGapMs: number
  maxAlertQueue: number
}

interface QueuedEntry {
  alert: DirectorAlert
  arrivalSeq: number
}

function cloneAlert(alert: DirectorAlert): DirectorAlert {
  return { ...alert }
}

function resolveNumber(value: number | undefined, fallback: number, min: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return Math.max(min, fallback)
  }
  return Math.max(min, value)
}

export class AlertQueue {
  private readonly baseOptions: AlertQueueOptions
  private state: 'idle' | 'showing' = 'idle'
  private seq = 0
  private currentAlert: DirectorAlert | null = null
  private showUntilMs = 0
  private cooldownUntilMs = Number.NEGATIVE_INFINITY
  private nextArrivalSeq = 0
  private queue: QueuedEntry[] = []

  constructor(options?: AlertQueueOptions) {
    this.baseOptions = options ? { ...options } : {}
  }

  private resolveOptions(overrides?: Partial<AlertQueueOptions>): ResolvedQueueOptions {
    const alertDisplayMs = resolveNumber(
      overrides?.alertDisplayMs ?? this.baseOptions.alertDisplayMs,
      DEFAULT_DIRECTOR_CONFIG.alertDisplayMs,
      0,
    )
    const effectiveGapMs = resolveNumber(
      overrides?.alertGapMs ?? this.baseOptions.alertGapMs,
      DEFAULT_DIRECTOR_CONFIG.alertGapMs,
      MIN_ALERT_GAP_MS,
    )
    const maxAlertQueue = Math.floor(
      resolveNumber(
        overrides?.maxAlertQueue ?? this.baseOptions.maxAlertQueue,
        DEFAULT_DIRECTOR_CONFIG.maxAlertQueue,
        0,
      ),
    )

    return { alertDisplayMs, effectiveGapMs, maxAlertQueue }
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => {
      if (a.alert.priority !== b.alert.priority) {
        return a.alert.priority - b.alert.priority
      }
      return a.arrivalSeq - b.arrivalSeq
    })
  }

  private insertWithEviction(alert: DirectorAlert, maxAlertQueue: number): void {
    const entry: QueuedEntry = {
      alert: cloneAlert(alert),
      arrivalSeq: this.nextArrivalSeq++,
    }

    if (maxAlertQueue <= 0) {
      this.queue = []
      return
    }

    const candidates = [...this.queue, entry]
    while (candidates.length > maxAlertQueue) {
      let evictIndex = 0
      let worstPriority: AlertPriority = candidates[0]!.alert.priority
      let earliestArrival = candidates[0]!.arrivalSeq

      for (let i = 1; i < candidates.length; i++) {
        const candidate = candidates[i]!
        const prio = candidate.alert.priority
        if (
          prio > worstPriority ||
          (prio === worstPriority && candidate.arrivalSeq < earliestArrival)
        ) {
          evictIndex = i
          worstPriority = prio
          earliestArrival = candidate.arrivalSeq
        }
      }
      candidates.splice(evictIndex, 1)
    }

    this.queue = candidates
    this.sortQueue()
  }

  private showAlert(alert: DirectorAlert, nowMs: number, alertDisplayMs: number): void {
    this.seq += 1
    this.state = 'showing'
    this.currentAlert = cloneAlert(alert)
    this.showUntilMs = nowMs + alertDisplayMs
    this.cooldownUntilMs = Number.NEGATIVE_INFINITY
  }

  private advanceState(nowMs: number, opts: ResolvedQueueOptions): void {
    if (this.state === 'showing' && nowMs >= this.showUntilMs) {
      this.state = 'idle'
      this.currentAlert = null
      this.showUntilMs = 0
      this.cooldownUntilMs = nowMs + opts.effectiveGapMs
    }

    if (this.state === 'idle' && this.queue.length > 0 && nowMs >= this.cooldownUntilMs) {
      const next = this.queue.shift()
      if (next) {
        this.showAlert(next.alert, nowMs, opts.alertDisplayMs)
      }
    }
  }

  enqueue(
    alert: DirectorAlert,
    nowMs: number,
    overrides?: Partial<AlertQueueOptions>,
  ): DirectorAlertSnapshot {
    const opts = this.resolveOptions(overrides)

    // Expire active alert if its display window elapsed by nowMs.
    if (this.state === 'showing' && nowMs >= this.showUntilMs) {
      this.state = 'idle'
      this.currentAlert = null
      this.showUntilMs = 0
      this.cooldownUntilMs = nowMs + opts.effectiveGapMs
    }

    // Preemption: P0 immediately preempts an active lower-priority alert (P1..P3), never another P0.
    if (
      this.state === 'showing' &&
      this.currentAlert !== null &&
      alert.priority === 0 &&
      this.currentAlert.priority > 0
    ) {
      this.showAlert(alert, nowMs, opts.alertDisplayMs)
      return this.snapshot()
    }

    if (this.state === 'idle' && nowMs >= this.cooldownUntilMs) {
      if (this.queue.length === 0) {
        this.showAlert(alert, nowMs, opts.alertDisplayMs)
        return this.snapshot()
      }

      // Queue already has pending items and cooldown elapsed: pick highest-priority / FIFO.
      this.insertWithEviction(alert, opts.maxAlertQueue + 1)
      const next = this.queue.shift()
      if (next) {
        this.showAlert(next.alert, nowMs, opts.alertDisplayMs)
      }
      // Ensure queue remains bounded by maxAlertQueue even if maxAlertQueue was 0.
      while (this.queue.length > opts.maxAlertQueue) {
        this.queue.pop()
      }
      return this.snapshot()
    }

    this.insertWithEviction(alert, opts.maxAlertQueue)
    return this.snapshot()
  }

  tick(nowMs: number, overrides?: Partial<AlertQueueOptions>): DirectorAlertSnapshot {
    const opts = this.resolveOptions(overrides)
    this.advanceState(nowMs, opts)
    return this.snapshot()
  }

  dismiss(nowMs: number, overrides?: Partial<AlertQueueOptions>): DirectorAlertSnapshot {
    const opts = this.resolveOptions(overrides)
    if (this.state === 'showing') {
      this.state = 'idle'
      this.currentAlert = null
      this.showUntilMs = 0
      this.cooldownUntilMs = nowMs + opts.effectiveGapMs
    }
    return this.snapshot()
  }

  clear(): DirectorAlertSnapshot {
    this.state = 'idle'
    this.currentAlert = null
    this.showUntilMs = 0
    this.cooldownUntilMs = Number.NEGATIVE_INFINITY
    this.queue = []
    return this.snapshot()
  }

  snapshot(): DirectorAlertSnapshot {
    return {
      state: this.state,
      seq: this.seq,
      alert: this.currentAlert ? cloneAlert(this.currentAlert) : null,
      showUntilMs: this.showUntilMs,
      queueLength: this.queue.length,
    }
  }

  pendingCount(): number {
    return this.queue.length
  }

  getPending(): readonly DirectorAlert[] {
    return this.queue.map((entry) => cloneAlert(entry.alert))
  }
}
