/**
 * Spoiler Shield Delay Buffer (`engine/delay-buffer.ts`).
 *
 * Pure, side-effect-free ring buffer holding timestamped merged F1 state
 * snapshots with configurable playback delay (0-120s) and retention window
 * (up to 180s), plus chronological ordering and per-entry drain tracking for
 * duplicate-free alert drain across mid-race delay cursor adjustments and
 * out-of-order timestamps.
 */

import { DEFAULT_DIRECTOR_CONFIG } from './types.ts'

export const MIN_DELAY_SEC = 0
export const MAX_DELAY_SEC = 120
export const MAX_RETENTION_MS = 180_000

export interface DelayBufferEntry<T = Record<string, unknown>> {
  seq: number
  receivedAtMs: number
  state: T
}

interface InternalDelayEntry<T> {
  seq: number
  receivedAtMs: number
  state: T
  drained: boolean
}

export interface DelayedStateResult<T = Record<string, unknown>> {
  state: T | null
  seq: number
  receivedAtMs: number | null
  delaySec: number
}

export interface DelayBufferOptions {
  delaySec?: number
  retentionMs?: number
}

function clampDelaySec(value: number, fallback: number): number {
  if (Number.isNaN(value)) {
    return fallback
  }
  return Math.min(MAX_DELAY_SEC, Math.max(MIN_DELAY_SEC, value))
}

function clampRetentionMs(value: number): number {
  if (Number.isNaN(value)) {
    return MAX_RETENTION_MS
  }
  return Math.min(MAX_RETENTION_MS, Math.max(0, value))
}

export class DelayBuffer<T = Record<string, unknown>> {
  private readonly initialDelaySec: number
  private readonly retentionMs: number
  private delaySec: number
  private nextSeq = 1
  private maxReceivedAtMs = -Infinity
  private entries: Array<InternalDelayEntry<T>> = []

  constructor(options?: DelayBufferOptions) {
    const defaultDelay = clampDelaySec(DEFAULT_DIRECTOR_CONFIG.delaySec, 25)
    this.initialDelaySec =
      options?.delaySec !== undefined
        ? clampDelaySec(options.delaySec, defaultDelay)
        : defaultDelay
    this.delaySec = this.initialDelaySec
    this.retentionMs =
      options?.retentionMs !== undefined
        ? clampRetentionMs(options.retentionMs)
        : MAX_RETENTION_MS
  }

  push(state: T, receivedAtMs: number): number {
    const seq = this.nextSeq++
    const item: InternalDelayEntry<T> = {
      seq,
      receivedAtMs,
      state,
      drained: false,
    }
    const last = this.entries[this.entries.length - 1]
    if (last === undefined || receivedAtMs >= last.receivedAtMs) {
      this.entries.push(item)
    } else {
      let insertIdx = this.entries.length
      while (insertIdx > 0) {
        const prev = this.entries[insertIdx - 1]
        if (prev === undefined || prev.receivedAtMs <= receivedAtMs) {
          break
        }
        insertIdx--
      }
      this.entries.splice(insertIdx, 0, item)
    }
    if (receivedAtMs > this.maxReceivedAtMs) {
      this.maxReceivedAtMs = receivedAtMs
    }
    this.prune(this.maxReceivedAtMs)
    return seq
  }

  setDelaySec(delaySec: number): number {
    this.delaySec = clampDelaySec(delaySec, this.delaySec)
    return this.delaySec
  }

  nudgeDelaySec(deltaSec: number): number {
    if (Number.isNaN(deltaSec)) {
      return this.delaySec
    }
    this.delaySec = clampDelaySec(this.delaySec + deltaSec, this.delaySec)
    return this.delaySec
  }

  getDelaySec(): number {
    return this.delaySec
  }

  getDelayedState(nowMs: number): DelayedStateResult<T> {
    const targetMs = nowMs - this.delaySec * 1000
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]
      if (entry !== undefined && entry.receivedAtMs <= targetMs) {
        return {
          state: entry.state,
          seq: entry.seq,
          receivedAtMs: entry.receivedAtMs,
          delaySec: this.delaySec,
        }
      }
    }
    return {
      state: null,
      seq: 0,
      receivedAtMs: null,
      delaySec: this.delaySec,
    }
  }

  drainDue(nowMs: number): Array<DelayBufferEntry<T>> {
    const targetMs = nowMs - this.delaySec * 1000
    const drained: Array<DelayBufferEntry<T>> = []

    for (const entry of this.entries) {
      if (entry.receivedAtMs > targetMs) {
        break
      }
      if (!entry.drained) {
        entry.drained = true
        drained.push({
          seq: entry.seq,
          receivedAtMs: entry.receivedAtMs,
          state: entry.state,
        })
      }
    }

    return drained
  }

  size(): number {
    return this.entries.length
  }

  clear(): void {
    this.entries = []
    this.maxReceivedAtMs = -Infinity
  }

  reset(): void {
    this.entries = []
    this.nextSeq = 1
    this.maxReceivedAtMs = -Infinity
    this.delaySec = this.initialDelaySec
  }

  private prune(referenceNowMs: number): void {
    if (this.entries.length <= 1) {
      return
    }

    const pruneBeforeMs = referenceNowMs - this.retentionMs
    const delayedCursorMs = referenceNowMs - this.delaySec * 1000

    let baselineIdx = -1
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]
      if (entry !== undefined && entry.receivedAtMs <= delayedCursorMs) {
        baselineIdx = i
        break
      }
    }

    const retained: Array<InternalDelayEntry<T>> = []
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]
      if (entry === undefined) {
        continue
      }
      if (entry.receivedAtMs >= pruneBeforeMs || i === baselineIdx) {
        retained.push(entry)
      }
    }

    if (retained.length === 0) {
      const latest = this.entries[this.entries.length - 1]
      if (latest !== undefined) {
        retained.push(latest)
      }
    }

    this.entries = retained
  }
}
