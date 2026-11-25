import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DelayBuffer,
  MAX_DELAY_SEC,
  MAX_RETENTION_MS,
  MIN_DELAY_SEC,
} from '../engine/delay-buffer.ts'
import { DEFAULT_DIRECTOR_CONFIG } from '../engine/types.ts'

describe('Phase D1: DelayBuffer (Spoiler Shield)', () => {
  test('exports expected constants and defaults to DEFAULT_DIRECTOR_CONFIG.delaySec (25s)', () => {
    expect(MIN_DELAY_SEC).toBe(0)
    expect(MAX_DELAY_SEC).toBe(120)
    expect(MAX_RETENTION_MS).toBe(180_000)

    const buf = new DelayBuffer()
    expect(buf.getDelaySec()).toBe(DEFAULT_DIRECTOR_CONFIG.delaySec)
    expect(buf.getDelaySec()).toBe(25)
    expect(buf.size()).toBe(0)
    expect(buf.getDelayedState(10_000)).toEqual({
      state: null,
      seq: 0,
      receivedAtMs: null,
      delaySec: 25,
    })
    expect(buf.drainDue(10_000)).toEqual([])
  })

  test('0s delay releases frames immediately', () => {
    const buf = new DelayBuffer({ delaySec: 0 })
    const s1 = { lap: 1 }
    const s2 = { lap: 2 }

    const seq1 = buf.push(s1, 1000)
    expect(seq1).toBe(1)
    expect(buf.getDelayedState(1000)).toEqual({
      state: s1,
      seq: 1,
      receivedAtMs: 1000,
      delaySec: 0,
    })

    const seq2 = buf.push(s2, 2000)
    expect(seq2).toBe(2)
    expect(buf.getDelayedState(2000)).toEqual({
      state: s2,
      seq: 2,
      receivedAtMs: 2000,
      delaySec: 0,
    })

    const drained = buf.drainDue(2000)
    expect(drained).toEqual([
      { seq: 1, receivedAtMs: 1000, state: s1 },
      { seq: 2, receivedAtMs: 2000, state: s2 },
    ])
    expect(buf.drainDue(2000)).toEqual([])
  })

  test('25s delay holds frames until nowMs >= receivedAtMs + 25_000', () => {
    const buf = new DelayBuffer()
    const s1 = { flag: 'clear' }
    const s2 = { flag: 'yellow' }

    buf.push(s1, 10_000)
    buf.push(s2, 20_000)

    expect(buf.getDelayedState(34_999)).toEqual({
      state: null,
      seq: 0,
      receivedAtMs: null,
      delaySec: 25,
    })
    expect(buf.drainDue(34_999)).toEqual([])

    expect(buf.getDelayedState(35_000)).toEqual({
      state: s1,
      seq: 1,
      receivedAtMs: 10_000,
      delaySec: 25,
    })
    expect(buf.drainDue(35_000)).toEqual([
      { seq: 1, receivedAtMs: 10_000, state: s1 },
    ])

    expect(buf.getDelayedState(44_999)).toEqual({
      state: s1,
      seq: 1,
      receivedAtMs: 10_000,
      delaySec: 25,
    })
    expect(buf.drainDue(44_999)).toEqual([])

    expect(buf.getDelayedState(45_000)).toEqual({
      state: s2,
      seq: 2,
      receivedAtMs: 20_000,
      delaySec: 25,
    })
    expect(buf.drainDue(45_000)).toEqual([
      { seq: 2, receivedAtMs: 20_000, state: s2 },
    ])
  })

  test('clamps delaySec to [0, 120] and retentionMs to [0, 180_000]', () => {
    const low = new DelayBuffer({ delaySec: -15 })
    expect(low.getDelaySec()).toBe(0)

    const high = new DelayBuffer({ delaySec: 250 })
    expect(high.getDelaySec()).toBe(120)

    expect(high.setDelaySec(-5)).toBe(0)
    expect(high.getDelaySec()).toBe(0)

    expect(high.setDelaySec(999)).toBe(120)
    expect(high.getDelaySec()).toBe(120)

    expect(high.nudgeDelaySec(-150)).toBe(0)
    expect(high.nudgeDelaySec(35)).toBe(35)
    expect(high.nudgeDelaySec(200)).toBe(120)
    expect(high.nudgeDelaySec(Number.NaN)).toBe(120)
    expect(high.setDelaySec(Number.NaN)).toBe(120)

    // retentionMs > MAX_RETENTION_MS is clamped to 180_000
    const retBuf = new DelayBuffer({ delaySec: 0, retentionMs: 500_000 })
    retBuf.push({ id: 1 }, 0)
    retBuf.push({ id: 2 }, 100_000)
    retBuf.push({ id: 3 }, 180_001)
    // Entry at 0 is < 180_001 - 180_000 (1) so it must be pruned
    expect(retBuf.size()).toBe(2)
    expect(retBuf.drainDue(180_001).map((e) => e.seq)).toEqual([2, 3])
  })

  test('prunes entries older than 180s retention window', () => {
    const buf = new DelayBuffer({ delaySec: 25 })

    // Push every 30s from t=0 to t=210_000
    for (let t = 0; t <= 210_000; t += 30_000) {
      buf.push({ t }, t)
    }

    // At t=210_000, cutoff is 210_000 - 180_000 = 30_000.
    // Entries at 30_000..210_000 (7 entries) remain; t=0 is pruned.
    expect(buf.size()).toBe(7)
    expect(buf.drainDue(210_000).map((e) => e.receivedAtMs)).toEqual([
      30_000,
      60_000,
      90_000,
      120_000,
      150_000,
      180_000,
    ])
  })

  test('preserves latest baseline entry across >180s quiet gaps (e.g. Interlagos 68.8m red flag)', () => {
    const buf = new DelayBuffer({ delaySec: 25 })

    // Pre-gap frames
    buf.push({ phase: 'q1-start' }, 1_000)
    buf.push({ phase: 'yellow' }, 1_800_000)
    buf.push({ phase: 'red-flag-pre-gap' }, 1_820_533)
    expect(buf.drainDue(1_850_000).map((e) => e.seq)).toEqual([1, 2, 3])

    // 68.8-minute gap (4,132,000 ms >> 180,000 ms retention)
    const postGapMs = 5_952_533
    buf.push({ phase: 'red-flag-resumed' }, postGapMs)

    // Pre-gap earlier frames are pruned, but latest baseline (seq 3 @ 1_820_533) AND post-gap frame (seq 4) are retained
    expect(buf.size()).toBe(2)

    // During the 25s delay window after post-gap push, delayed state must NOT drop to null
    const duringWindow = buf.getDelayedState(postGapMs + 10_000)
    expect(duringWindow.seq).toBe(3)
    expect(duringWindow.receivedAtMs).toBe(1_820_533)
    expect(duringWindow.state).toEqual({ phase: 'red-flag-pre-gap' })
    expect(buf.drainDue(postGapMs + 10_000)).toEqual([])

    // Once 25s delay elapses, post-gap frame becomes due and drains once
    const afterWindow = buf.getDelayedState(postGapMs + 25_000)
    expect(afterWindow.seq).toBe(4)
    expect(afterWindow.state).toEqual({ phase: 'red-flag-resumed' })
    expect(buf.drainDue(postGapMs + 25_000)).toEqual([
      {
        seq: 4,
        receivedAtMs: postGapMs,
        state: { phase: 'red-flag-resumed' },
      },
    ])

    // Next push after delay passes allows the old pre-gap baseline to expire
    buf.push({ phase: 'green' }, postGapMs + 30_000)
    expect(buf.size()).toBe(2)
  })

  test('mid-race delay increase (10s -> 40s) rewinds state without duplicate drain as time catches up', () => {
    const buf = new DelayBuffer({ delaySec: 10 })

    for (let i = 1; i <= 6; i++) {
      buf.push({ frame: i }, i * 10_000)
    }

    // At t=60_000 with delay=10s, target=50_000 -> seq 1..5 drained
    expect(buf.getDelayedState(60_000).seq).toBe(5)
    expect(buf.drainDue(60_000).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5])

    // Increase delay mid-race from 10s -> 40s
    expect(buf.setDelaySec(40)).toBe(40)

    // Visual delayed state rewinds to seq 2 (60_000 - 40_000 = 20_000)
    const rewound = buf.getDelayedState(60_000)
    expect(rewound.seq).toBe(2)
    expect(rewound.delaySec).toBe(40)

    // drainDue must NOT re-emit seq 1..5 as time advances back through 60s -> 90s
    expect(buf.drainDue(60_000)).toEqual([])
    expect(buf.drainDue(70_000)).toEqual([])
    expect(buf.drainDue(80_000)).toEqual([])
    expect(buf.drainDue(90_000)).toEqual([])

    // At t=100_000 (target=60_000), only seq 6 (above highWaterSeq=5) is drained
    expect(buf.drainDue(100_000)).toEqual([
      { seq: 6, receivedAtMs: 60_000, state: { frame: 6 } },
    ])
    expect(buf.drainDue(100_000)).toEqual([])
  })

  test('mid-race delay decrease (40s -> 10s) drains newly exposed frames once in ascending seq order', () => {
    const buf = new DelayBuffer({ delaySec: 40 })

    for (let i = 1; i <= 6; i++) {
      buf.push({ frame: i }, i * 10_000)
    }

    // At t=60_000 with delay=40s, target=20_000 -> seq 1..2 drained
    expect(buf.getDelayedState(60_000).seq).toBe(2)
    expect(buf.drainDue(60_000).map((e) => e.seq)).toEqual([1, 2])

    // Decrease delay mid-race from 40s -> 10s
    expect(buf.nudgeDelaySec(-30)).toBe(10)
    expect(buf.getDelayedState(60_000).seq).toBe(5)

    // Newly exposed frames seq 3, 4, 5 drain once in ascending seq order
    expect(buf.drainDue(60_000).map((e) => e.seq)).toEqual([3, 4, 5])
    expect(buf.drainDue(60_000)).toEqual([])

    // At t=70_000 (target=60_000), seq 6 drains
    expect(buf.drainDue(70_000).map((e) => e.seq)).toEqual([6])
  })

  test('clear() empties entries while preserving delaySec/seq; reset() restores initial state', () => {
    const buf = new DelayBuffer({ delaySec: 15 })
    buf.push({ a: 1 }, 1000)
    buf.push({ a: 2 }, 2000)
    expect(buf.drainDue(20_000).map((e) => e.seq)).toEqual([1, 2])

    buf.setDelaySec(45)
    buf.clear()

    expect(buf.size()).toBe(0)
    expect(buf.getDelaySec()).toBe(45)
    expect(buf.getDelayedState(100_000)).toEqual({
      state: null,
      seq: 0,
      receivedAtMs: null,
      delaySec: 45,
    })
    expect(buf.drainDue(100_000)).toEqual([])

    const seqAfterClear = buf.push({ a: 3 }, 3000)
    expect(seqAfterClear).toBe(3)
    expect(buf.drainDue(50_000).map((e) => e.seq)).toEqual([3])

    buf.reset()
    expect(buf.size()).toBe(0)
    expect(buf.getDelaySec()).toBe(15)
    expect(buf.getDelayedState(100_000)).toEqual({
      state: null,
      seq: 0,
      receivedAtMs: null,
      delaySec: 15,
    })
    expect(buf.push({ a: 4 }, 4000)).toBe(1)
    expect(buf.drainDue(20_000).map((e) => e.seq)).toEqual([1])
  })

  test('replays interlagos-2026-quali.jsonl offsets without losing baseline or duplicating seq', () => {
    const fullPath = resolve(
      process.cwd(),
      'tests/fixtures/interlagos-2026-quali.jsonl',
    )
    const raw = readFileSync(fullPath, 'utf-8').trim()
    const frames = raw.split(/\r?\n/).map((line) => JSON.parse(line))

    const buf = new DelayBuffer({ delaySec: 25 })
    const drainedSeqs = []

    for (const frame of frames) {
      buf.push(frame.data, frame.offsetMs)
      const delayed = buf.getDelayedState(frame.offsetMs)
      if (frame.offsetMs >= 25_000) {
        expect(delayed.state).not.toBeNull()
      }
      for (const entry of buf.drainDue(frame.offsetMs)) {
        drainedSeqs.push(entry.seq)
      }
    }

    const lastOffset = frames[frames.length - 1].offsetMs
    for (const entry of buf.drainDue(lastOffset + 25_000)) {
      drainedSeqs.push(entry.seq)
    }

    // Verify strictly increasing seq with zero duplicates
    for (let i = 1; i < drainedSeqs.length; i++) {
      expect(drainedSeqs[i]).toBeGreaterThan(drainedSeqs[i - 1])
    }
    expect(drainedSeqs.length).toBeGreaterThan(0)
    expect(drainedSeqs[drainedSeqs.length - 1]).toBe(frames.length)
  })

  test('out-of-order receivedAtMs pushes drain chronologically without dropping future-due entries', () => {
    const buf = new DelayBuffer({ delaySec: 0 })

    const seqA = buf.push('A-20s', 20_000)
    const seqB = buf.push('B-10s', 10_000)
    expect(seqA).toBe(1)
    expect(seqB).toBe(2)

    const d1 = buf.drainDue(15_000)
    expect(d1).toEqual([{ seq: 2, receivedAtMs: 10_000, state: 'B-10s' }])
    expect(Object.keys(d1[0]).sort()).toEqual(['receivedAtMs', 'seq', 'state'])

    const d2 = buf.drainDue(25_000)
    expect(d2).toEqual([{ seq: 1, receivedAtMs: 20_000, state: 'A-20s' }])
    expect(Object.keys(d2[0]).sort()).toEqual(['receivedAtMs', 'seq', 'state'])

    expect(buf.getDelayedState(25_000)).toEqual({
      state: 'A-20s',
      seq: 1,
      receivedAtMs: 20_000,
      delaySec: 0,
    })

    // Second drain at same timestamp emits nothing (no duplicates)
    expect(buf.drainDue(25_000)).toEqual([])
  })

  test('out-of-order receivedAtMs returns chronologically latest delayed state and prunes by retentionMs', () => {
    const buf = new DelayBuffer({ delaySec: 0, retentionMs: 180_000 })

    buf.push('B-150', 150_000)
    buf.push('C-120', 120_000)

    expect(buf.size()).toBe(2)
    expect(buf.getDelayedState(200_000)).toEqual({
      state: 'B-150',
      seq: 1,
      receivedAtMs: 150_000,
      delaySec: 0,
    })
    expect(buf.drainDue(200_000).map((e) => e.state)).toEqual([
      'C-120',
      'B-150',
    ])

    // Advancing past 180s retention prunes both 120_000 and 150_000 (< 350_000 - 180_000)
    buf.push('D-350', 350_000)
    expect(buf.size()).toBe(1)
    expect(buf.getDelayedState(350_000)).toEqual({
      state: 'D-350',
      seq: 3,
      receivedAtMs: 350_000,
      delaySec: 0,
    })

    // With non-zero delay across >180s quiet gap, chronologically latest pre-gap entry is preserved as baseline
    const delayedBuf = new DelayBuffer({ delaySec: 25, retentionMs: 180_000 })
    delayedBuf.push('B-150', 150_000)
    delayedBuf.push('C-120', 120_000)
    delayedBuf.push('D-400', 400_000)

    expect(delayedBuf.size()).toBe(2)
    expect(delayedBuf.getDelayedState(410_000)).toEqual({
      state: 'B-150',
      seq: 1,
      receivedAtMs: 150_000,
      delaySec: 25,
    })
  })

  test('out-of-order insertion respects mid-race delay changes and same-timestamp seq tiebreak', () => {
    const buf = new DelayBuffer({ delaySec: 0 })
    buf.push('t10-first', 10_000)
    buf.push('t10-second', 10_000)
    buf.push('t30', 30_000)

    expect(buf.getDelayedState(30_000).state).toBe('t30')
    expect(buf.getDelayedState(10_000).state).toBe('t10-second')
    expect(buf.drainDue(30_000).map((e) => e.state)).toEqual([
      't10-first',
      't10-second',
      't30',
    ])

    // Increase delay mid-race and insert late entry between already-drained entries
    buf.setDelaySec(15)
    buf.push('t20-late', 20_000)

    // At nowMs=35_000, target=20_000: late entry is due and drains once without re-emitting t10/t30
    expect(buf.getDelayedState(35_000).state).toBe('t20-late')
    expect(buf.drainDue(35_000).map((e) => e.state)).toEqual(['t20-late'])
    expect(buf.drainDue(50_000)).toEqual([])
  })
})
