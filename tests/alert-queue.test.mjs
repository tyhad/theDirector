import { describe, expect, test } from 'bun:test'
import { AlertQueue, MIN_ALERT_GAP_MS } from '../engine/alert-queue.ts'

let nextId = 1
function makeAlert(priority, kind = 'OTHER', label = `alert-${nextId}`) {
  const id = `id-${nextId++}`
  return {
    id,
    kind,
    priority,
    title: label,
    body: `Body ${label}`,
    marqueeText: `MARQUEE ${label}`,
    createdAtMs: 0,
  }
}

describe('engine/alert-queue', () => {
  test('exports MIN_ALERT_GAP_MS = 300 and starts idle', () => {
    expect(MIN_ALERT_GAP_MS).toBe(300)
    const queue = new AlertQueue()
    expect(queue.snapshot()).toEqual({
      state: 'idle',
      seq: 0,
      alert: null,
      showUntilMs: 0,
      queueLength: 0,
    })
    expect(queue.pendingCount()).toBe(0)
    expect(queue.getPending()).toEqual([])
  })

  test('enforces showing -> idle -> cooldown (>= 300ms clamped) -> next showing', () => {
    const queue = new AlertQueue({
      alertDisplayMs: 2000,
      alertGapMs: 50, // must clamp to 300ms
    })

    const a1 = makeAlert(2, 'RAIN', 'rain-1')
    const a2 = makeAlert(2, 'PIT', 'pit-2')

    const s1 = queue.enqueue(a1, 0)
    expect(s1.state).toBe('showing')
    expect(s1.seq).toBe(1)
    expect(s1.alert?.id).toBe(a1.id)
    expect(s1.showUntilMs).toBe(2000)
    expect(s1.queueLength).toBe(0)

    const s2 = queue.enqueue(a2, 500)
    expect(s2.state).toBe('showing')
    expect(s2.seq).toBe(1)
    expect(s2.queueLength).toBe(1)

    // Still showing before 2000
    expect(queue.tick(1999).state).toBe('showing')

    // At 2000: transitions to idle, starts 300ms clamped cooldown (until 2300)
    const sIdle = queue.tick(2000)
    expect(sIdle.state).toBe('idle')
    expect(sIdle.alert).toBeNull()
    expect(sIdle.showUntilMs).toBe(0)
    expect(sIdle.queueLength).toBe(1)

    // Still in cooldown at 2299
    expect(queue.tick(2299).state).toBe('idle')

    // Pops a2 at 2300
    const sNext = queue.tick(2300)
    expect(sNext.state).toBe('showing')
    expect(sNext.seq).toBe(2)
    expect(sNext.alert?.id).toBe(a2.id)
    expect(sNext.showUntilMs).toBe(4300)
    expect(sNext.queueLength).toBe(0)
  })

  test('respects alertGapMs > 300ms and per-call overrides', () => {
    const queue = new AlertQueue({ alertDisplayMs: 1000, alertGapMs: 600 })
    const a1 = makeAlert(1, 'VSC', 'vsc-1')
    const a2 = makeAlert(1, 'PENALTY', 'pen-2')

    queue.enqueue(a1, 100)
    queue.enqueue(a2, 200)

    expect(queue.tick(1100).state).toBe('idle')
    expect(queue.tick(1699).state).toBe('idle')
    const popped = queue.tick(1700)
    expect(popped.state).toBe('showing')
    expect(popped.alert?.id).toBe(a2.id)

    // Override gapMs below 300 still clamps to 300
    const a3 = makeAlert(3, 'FLAG', 'flag-3')
    queue.enqueue(a3, 1800)
    expect(queue.tick(2700, { alertGapMs: 10 }).state).toBe('idle')
    expect(queue.tick(2999, { alertGapMs: 10 }).state).toBe('idle')
    expect(queue.tick(3000, { alertGapMs: 10 }).state).toBe('showing')
  })

  test('dispatches highest priority (lowest numeric) first and FIFO within same priority', () => {
    const queue = new AlertQueue({ alertDisplayMs: 1000, alertGapMs: 300 })

    const active = makeAlert(3, 'OTHER', 'active')
    const p3a = makeAlert(3, 'FLAG', 'p3-a')
    const p1a = makeAlert(1, 'PENALTY', 'p1-a')
    const p2 = makeAlert(2, 'INVESTIGATION', 'p2')
    const p1b = makeAlert(1, 'FASTEST_LAP', 'p1-b')
    const p3b = makeAlert(3, 'DRS', 'p3-b')

    queue.enqueue(active, 0)
    queue.enqueue(p3a, 10)
    queue.enqueue(p1a, 20)
    queue.enqueue(p2, 30)
    queue.enqueue(p1b, 40)
    queue.enqueue(p3b, 50)

    expect(queue.getPending().map((a) => a.title)).toEqual([
      'p1-a',
      'p1-b',
      'p2',
      'p3-a',
      'p3-b',
    ])

    const order = []
    let t = 1000
    while (queue.pendingCount() > 0 || queue.snapshot().state === 'showing') {
      const snap = queue.tick(t)
      if (snap.state === 'showing' && snap.alert) {
        order.push(snap.alert.title)
        t = snap.showUntilMs
      } else {
        t += 300
      }
    }

    expect(order).toEqual(['p1-a', 'p1-b', 'p2', 'p3-a', 'p3-b'])
  })

  test('P0 preempts active P1/P2/P3 immediately, but does NOT preempt an active P0', () => {
    const queue = new AlertQueue({ alertDisplayMs: 5000, alertGapMs: 400 })

    const p1 = makeAlert(1, 'VSC', 'vsc')
    const p0a = makeAlert(0, 'SAFETY_CAR', 'sc')
    const p0b = makeAlert(0, 'RED_FLAG', 'red')

    const s1 = queue.enqueue(p1, 1000)
    expect(s1.seq).toBe(1)
    expect(s1.alert?.id).toBe(p1.id)

    // P0 preempts P1 immediately
    const s2 = queue.enqueue(p0a, 1500)
    expect(s2.state).toBe('showing')
    expect(s2.seq).toBe(2)
    expect(s2.alert?.id).toBe(p0a.id)
    expect(s2.showUntilMs).toBe(6500)
    expect(s2.queueLength).toBe(0)

    // Second P0 does NOT preempt active P0
    const s3 = queue.enqueue(p0b, 2000)
    expect(s3.state).toBe('showing')
    expect(s3.seq).toBe(2)
    expect(s3.alert?.id).toBe(p0a.id)
    expect(s3.queueLength).toBe(1)

    // After active P0 expires + gap, queued P0 displays
    expect(queue.tick(6500).state).toBe('idle')
    const s4 = queue.tick(6900)
    expect(s4.state).toBe('showing')
    expect(s4.seq).toBe(3)
    expect(s4.alert?.id).toBe(p0b.id)
  })

  test('evicts oldest lowest-priority alert when queue exceeds maxAlertQueue (default 12)', () => {
    const queue = new AlertQueue({ alertDisplayMs: 5000, alertGapMs: 400 })

    // Occupy active slot
    queue.enqueue(makeAlert(1, 'VSC', 'active'), 0)

    // Fill 12 queued items: two P3s first, then ten P2s
    const oldestP3 = makeAlert(3, 'OTHER', 'oldest-p3')
    const secondP3 = makeAlert(3, 'FLAG', 'second-p3')
    queue.enqueue(oldestP3, 10)
    queue.enqueue(secondP3, 20)
    for (let i = 0; i < 10; i++) {
      queue.enqueue(makeAlert(2, 'INVESTIGATION', `p2-${i}`), 30 + i)
    }
    expect(queue.pendingCount()).toBe(12)

    // 13th queued item (P1) must evict oldest P3 (oldest-p3)
    const incomingP1 = makeAlert(1, 'FASTEST_LAP', 'incoming-p1')
    queue.enqueue(incomingP1, 100)
    expect(queue.pendingCount()).toBe(12)
    const idsAfterP1 = new Set(queue.getPending().map((a) => a.id))
    expect(idsAfterP1.has(oldestP3.id)).toBe(false)
    expect(idsAfterP1.has(secondP3.id)).toBe(true)
    expect(idsAfterP1.has(incomingP1.id)).toBe(true)

    // Next incoming P2 evicts secondP3
    const incomingP2 = makeAlert(2, 'RAIN', 'incoming-p2')
    queue.enqueue(incomingP2, 110)
    expect(queue.pendingCount()).toBe(12)
    const idsAfterP2 = new Set(queue.getPending().map((a) => a.id))
    expect(idsAfterP2.has(secondP3.id)).toBe(false)
    expect(idsAfterP2.has(incomingP2.id)).toBe(true)

    // Incoming P3 when all queued are P1/P2 drops the incoming P3 itself
    const droppedP3 = makeAlert(3, 'TRACK_LIMITS', 'dropped-p3')
    queue.enqueue(droppedP3, 120)
    expect(queue.pendingCount()).toBe(12)
    const idsAfterP3 = new Set(queue.getPending().map((a) => a.id))
    expect(idsAfterP3.has(droppedP3.id)).toBe(false)
  })

  test('dismiss and clear handle cooldown, queue, and monotonic seq cleanly', () => {
    const queue = new AlertQueue({ alertDisplayMs: 5000, alertGapMs: 400 })
    const a1 = makeAlert(2, 'RAIN', 'rain')
    const a2 = makeAlert(1, 'PENALTY', 'penalty')

    queue.enqueue(a1, 1000)
    queue.enqueue(a2, 1100)

    const dismissed = queue.dismiss(1500)
    expect(dismissed.state).toBe('idle')
    expect(dismissed.seq).toBe(1)
    expect(dismissed.alert).toBeNull()
    expect(dismissed.queueLength).toBe(1)

    // Respects 400ms cooldown after dismiss
    expect(queue.tick(1899).state).toBe('idle')
    const next = queue.tick(1900)
    expect(next.state).toBe('showing')
    expect(next.seq).toBe(2)
    expect(next.alert?.id).toBe(a2.id)

    // Dismiss when already idle is a safe no-op
    queue.clear()
    const idleDismiss = queue.dismiss(2000)
    expect(idleDismiss.state).toBe('idle')
    expect(idleDismiss.seq).toBe(2)

    // clear() clears cooldown too, so next enqueue shows immediately
    const a3 = makeAlert(2, 'INVESTIGATION', 'inv')
    const afterClear = queue.enqueue(a3, 2000)
    expect(afterClear.state).toBe('showing')
    expect(afterClear.seq).toBe(3)
    expect(afterClear.alert?.id).toBe(a3.id)
  })

  test('returned snapshot and getPending clones do not alias internal state', () => {
    const queue = new AlertQueue()
    const a1 = makeAlert(1, 'VSC', 'vsc')
    const a2 = makeAlert(2, 'RAIN', 'rain')

    const snap = queue.enqueue(a1, 0)
    queue.enqueue(a2, 10)

    snap.alert.title = 'MUTATED'
    const pending = queue.getPending()
    pending[0].title = 'MUTATED_PENDING'

    expect(queue.snapshot().alert?.title).toBe('vsc')
    expect(queue.getPending()[0]?.title).toBe('rain')
  })
})
