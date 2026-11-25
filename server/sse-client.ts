/**
 * Server-Sent Events (SSE) consumer for local F1 Dash (`realtime` service).
 *
 * Connects to `${baseUrl}/api/realtime`, parses `initial` and `update` frames,
 * ignores keep-alive / malformed lines gracefully, and reconnects with
 * exponential backoff without crashing the server when F1 Dash is offline.
 */

export interface SseFrame {
  event: 'initial' | 'update'
  data: Record<string, unknown>
  receivedAtMs: number
}

export interface SseClientStatus {
  connected: boolean
  running: boolean
  url: string
  lastError: string | null
  lastEventAtMs: number | null
  reconnectAttempts: number
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface F1SseClientOptions {
  baseUrl: string
  onFrame: (frame: SseFrame) => void
  onStatusChange?: (status: SseClientStatus) => void
  fetchFn?: FetchLike
  now?: () => number
  baseBackoffMs?: number
  maxBackoffMs?: number
  staleTimeoutMs?: number
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export class F1SseClient {
  private baseUrl: string
  private readonly onFrame: (frame: SseFrame) => void
  private readonly onStatusChange?: (status: SseClientStatus) => void
  private readonly fetchFn: FetchLike
  private readonly now: () => number
  private readonly baseBackoffMs: number
  private readonly maxBackoffMs: number
  private readonly staleTimeoutMs: number

  private running = false
  private connected = false
  private lastError: string | null = null
  private lastEventAtMs: number | null = null
  private reconnectAttempts = 0

  private abortController: AbortController | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private staleTimer: ReturnType<typeof setTimeout> | null = null
  private generation = 0

  constructor(options: F1SseClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.onFrame = options.onFrame
    this.onStatusChange = options.onStatusChange
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
    this.baseBackoffMs = Math.max(20, options.baseBackoffMs ?? 1000)
    this.maxBackoffMs = Math.max(this.baseBackoffMs, options.maxBackoffMs ?? 30_000)
    this.staleTimeoutMs = Math.max(0, options.staleTimeoutMs ?? 60_000)
  }

  getStatus(): SseClientStatus {
    return {
      connected: this.connected,
      running: this.running,
      url: `${this.baseUrl}/api/realtime`,
      lastError: this.lastError,
      lastEventAtMs: this.lastEventAtMs,
      reconnectAttempts: this.reconnectAttempts,
    }
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus())
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.generation += 1
    this.reconnectAttempts = 0
    this.emitStatus()
    void this.connectLoop(this.generation)
  }

  stop(): void {
    this.running = false
    this.generation += 1
    this.clearTimers()
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
    if (this.connected) {
      this.connected = false
    }
    this.emitStatus()
  }

  setUrl(baseUrl: string): void {
    const clean = baseUrl.replace(/\/+$/, '')
    if (clean === this.baseUrl) return
    this.baseUrl = clean
    if (this.running) {
      this.stop()
      this.start()
    } else {
      this.emitStatus()
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.staleTimer !== null) {
      clearTimeout(this.staleTimer)
      this.staleTimer = null
    }
  }

  private armStaleWatchdog(gen: number, controller: AbortController): void {
    if (this.staleTimer !== null) {
      clearTimeout(this.staleTimer)
      this.staleTimer = null
    }
    if (this.staleTimeoutMs <= 0) return
    this.staleTimer = setTimeout(() => {
      if (!this.running || gen !== this.generation) return
      this.lastError = `SSE stale timeout after ${this.staleTimeoutMs}ms`
      controller.abort()
    }, this.staleTimeoutMs)
  }

  private scheduleReconnect(gen: number): void {
    if (!this.running || gen !== this.generation) return
    const delay = Math.min(
      this.maxBackoffMs,
      this.baseBackoffMs * Math.pow(2, Math.min(this.reconnectAttempts, 10)),
    )
    this.reconnectAttempts += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.running || gen !== this.generation) return
      void this.connectLoop(gen)
    }, delay)
  }

  private async connectLoop(gen: number): Promise<void> {
    if (!this.running || gen !== this.generation) return
    const controller = new AbortController()
    this.abortController = controller
    const endpoint = `${this.baseUrl}/api/realtime`

    try {
      const response = await this.fetchFn(endpoint, {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      })

      if (!this.running || gen !== this.generation) return

      if (!response.ok || !response.body) {
        this.connected = false
        this.lastError = `HTTP ${response.status} from ${endpoint}`
        this.emitStatus()
        this.scheduleReconnect(gen)
        return
      }

      this.connected = true
      this.lastError = null
      this.reconnectAttempts = 0
      this.emitStatus()
      this.armStaleWatchdog(gen, controller)

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let currentEvent = 'message'
      let dataLines: string[] = []

      while (this.running && gen === this.generation) {
        const { value, done } = await reader.read()
        if (done) break

        this.armStaleWatchdog(gen, controller)
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (line === '') {
            this.dispatchSseEvent(currentEvent, dataLines)
            currentEvent = 'message'
            dataLines = []
          } else if (line.startsWith(':')) {
            // SSE comment / keep-alive
            continue
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim()
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart())
          }
        }
      }

      if (dataLines.length > 0 && this.running && gen === this.generation) {
        this.dispatchSseEvent(currentEvent, dataLines)
      }

      if (this.running && gen === this.generation) {
        this.connected = false
        this.lastError = 'SSE stream closed by server'
        this.emitStatus()
        this.scheduleReconnect(gen)
      }
    } catch (err) {
      if (!this.running || gen !== this.generation) return
      this.connected = false
      const message = err instanceof Error ? err.message : String(err)
      if (!this.lastError || !message.toLowerCase().includes('abort')) {
        this.lastError = message
      }
      this.emitStatus()
      this.scheduleReconnect(gen)
    } finally {
      if (this.staleTimer !== null) {
        clearTimeout(this.staleTimer)
        this.staleTimer = null
      }
      if (this.abortController === controller) {
        this.abortController = null
      }
    }
  }

  private dispatchSseEvent(eventName: string, dataLines: string[]): void {
    if (dataLines.length === 0) return
    if (eventName !== 'initial' && eventName !== 'update') return

    const raw = dataLines.join('\n').trim()
    if (!raw || raw === 'keep-alive-text') return

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // Ignore malformed JSON lines gracefully
      return
    }

    if (!isPlainRecord(parsed)) return

    const receivedAtMs = this.now()
    this.lastEventAtMs = receivedAtMs
    this.onFrame({
      event: eventName,
      data: parsed,
      receivedAtMs,
    })
  }
}
