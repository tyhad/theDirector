import { afterEach, describe, expect, test } from 'bun:test'
import { F1SseClient } from '../server/sse-client.ts'

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await Bun.sleep(15)
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`)
}

describe('server/sse-client (F1 Dash SSE consumer)', () => {
  /** @type {Array<() => void>} */
  const cleanups = []

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.()
    }
  })

  test('parses initial + update frames and ignores keep-alive and malformed JSON', async () => {
    const server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/api/realtime') {
          const stream = new ReadableStream({
            start(controller) {
              const enc = new TextEncoder()
              controller.enqueue(enc.encode(': comment keepalive\n\n'))
              controller.enqueue(enc.encode('event: message\ndata: keep-alive-text\n\n'))
              controller.enqueue(
                enc.encode(
                  'event: initial\ndata: {"TrackStatus":{"Status":"1","Message":"AllClear"}}\n\n',
                ),
              )
              controller.enqueue(enc.encode('event: update\ndata: {broken-json\n\n'))
              controller.enqueue(
                enc.encode(
                  'event: update\ndata: {"TrackStatus":{"Status":"4","Message":"SCDeployed"}}\n\n',
                ),
              )
            },
          })
          return new Response(stream, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return new Response('not found', { status: 404 })
      },
    })
    cleanups.push(() => server.stop(true))

    const frames = []
    const client = new F1SseClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
      onFrame: (f) => frames.push(f),
      baseBackoffMs: 30,
      maxBackoffMs: 100,
      staleTimeoutMs: 0,
    })
    cleanups.push(() => client.stop())

    client.start()
    await waitFor(() => frames.length >= 2)

    expect(frames.length).toBe(2)
    expect(frames[0].event).toBe('initial')
    expect(frames[0].data.TrackStatus.Status).toBe('1')
    expect(frames[1].event).toBe('update')
    expect(frames[1].data.TrackStatus.Status).toBe('4')
    expect(client.getStatus().connected).toBe(true)
    expect(client.getStatus().lastError).toBeNull()
  })

  test('reconnects automatically after server closes SSE stream', async () => {
    let connectCount = 0
    const server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/api/realtime') {
          connectCount += 1
          const currentAttempt = connectCount
          const stream = new ReadableStream({
            start(controller) {
              const enc = new TextEncoder()
              controller.enqueue(
                enc.encode(
                  `event: initial\ndata: {"TrackStatus":{"Status":"${currentAttempt === 1 ? '1' : '5'}"}}\n\n`,
                ),
              )
              if (currentAttempt === 1) {
                // Force disconnect on first connection to verify auto-reconnect
                controller.close()
              }
            },
          })
          return new Response(stream, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return new Response('not found', { status: 404 })
      },
    })
    cleanups.push(() => server.stop(true))

    const frames = []
    const client = new F1SseClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
      onFrame: (f) => frames.push(f),
      baseBackoffMs: 25,
      maxBackoffMs: 80,
      staleTimeoutMs: 0,
    })
    cleanups.push(() => client.stop())

    client.start()
    await waitFor(() => connectCount >= 2 && frames.length >= 2)

    expect(connectCount).toBeGreaterThanOrEqual(2)
    expect(frames[0].data.TrackStatus.Status).toBe('1')
    expect(frames[1].data.TrackStatus.Status).toBe('5')
    expect(client.getStatus().connected).toBe(true)
  })

  test('noDataTimeoutMs forces reconnect when keep-alives arrive without real F1 data, and reconnectNow() resets immediately', async () => {
    let connectCount = 0
    const server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/api/realtime') {
          connectCount += 1
          const attempt = connectCount
          const stream = new ReadableStream({
            start(controller) {
              const enc = new TextEncoder()
              controller.enqueue(enc.encode(': keepalive\n\n'))
              if (attempt >= 2) {
                controller.enqueue(enc.encode('event: initial\ndata: {"TrackStatus":{"Status":"1"}}\n\n'))
              }
            },
          })
          return new Response(stream, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return new Response('not found', { status: 404 })
      },
    })
    cleanups.push(() => server.stop(true))

    const frames = []
    const client = new F1SseClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
      onFrame: (f) => frames.push(f),
      baseBackoffMs: 25,
      maxBackoffMs: 50,
      staleTimeoutMs: 5000,
      noDataTimeoutMs: 120,
    })
    cleanups.push(() => client.stop())

    client.start()
    await waitFor(() => connectCount >= 2 && frames.length >= 1)
    expect(frames.length).toBeGreaterThanOrEqual(1)

    const beforeReconnect = connectCount
    client.reconnectNow()
    await waitFor(() => connectCount > beforeReconnect)
    expect(connectCount).toBeGreaterThan(beforeReconnect)
  })

  test('shouldPauseNoDataWatchdog suppresses noDataTimeoutMs reconnect when session has ended', async () => {
    let connectCount = 0
    const server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/api/realtime') {
          connectCount += 1
          const stream = new ReadableStream({
            start(controller) {
              const enc = new TextEncoder()
              controller.enqueue(enc.encode('event: initial\ndata: {"SessionStatus":{"Status":"Ends"}}\n\n'))
            },
          })
          return new Response(stream, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return new Response('not found', { status: 404 })
      },
    })
    cleanups.push(() => server.stop(true))

    let paused = false
    const client = new F1SseClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
      onFrame: () => { paused = true },
      baseBackoffMs: 25,
      maxBackoffMs: 50,
      staleTimeoutMs: 5000,
      noDataTimeoutMs: 60,
      shouldPauseNoDataWatchdog: () => paused,
    })
    cleanups.push(() => client.stop())

    client.start()
    await waitFor(() => paused === true)
    await Bun.sleep(180)
    expect(connectCount).toBe(1)
    expect(client.getStatus().connected).toBe(true)
    expect(client.getStatus().lastError).toBeNull()
  })
})
