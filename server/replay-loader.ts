/**
 * Offline JSONL fixture replay player (`server/replay-loader.ts`).
 *
 * Replays `tests/fixtures/*.jsonl` (`ReplayFrameLine`) using a virtual clock
 * scaled by playback speed so the full pipeline can be tested without live F1.
 */

import { readdir, readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { ReplayFrameLine } from '../engine/types.ts'

export const MIN_REPLAY_SPEED = 0.5
export const MAX_REPLAY_SPEED = 500

export interface ReplayStatus {
  active: boolean
  paused: boolean
  fixtureName: string | null
  speed: number
  currentOffsetMs: number
  totalDurationMs: number
  frameIndex: number
  totalFrames: number
}

export interface ReplayLoaderOptions {
  fixturesDir: string
  onFrame: (frame: ReplayFrameLine, nowMs: number) => void
  onComplete?: () => void
  now?: () => number
  tickMs?: number
}

export async function listReplayFixtures(fixturesDir: string): Promise<string[]> {
  try {
    const entries = await readdir(fixturesDir)
    return entries.filter((name) => name.endsWith('.jsonl')).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

export function resolveSafeFixturePath(fixturesDir: string, fixtureName: string): string {
  const clean = basename(fixtureName.trim())
  if (!clean || clean !== fixtureName.trim() || !clean.endsWith('.jsonl')) {
    throw new Error('Invalid fixture filename: must be a .jsonl file inside tests/fixtures/')
  }
  return resolve(fixturesDir, clean)
}

export function parseReplayJsonl(content: string): ReplayFrameLine[] {
  const frames: ReplayFrameLine[] = []
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parsed = JSON.parse(line) as Partial<ReplayFrameLine>
    if (
      typeof parsed.offsetMs !== 'number' ||
      !Number.isFinite(parsed.offsetMs) ||
      (parsed.event !== 'initial' && parsed.event !== 'update') ||
      !parsed.data ||
      typeof parsed.data !== 'object' ||
      Array.isArray(parsed.data)
    ) {
      continue
    }
    frames.push({
      offsetMs: Math.max(0, parsed.offsetMs),
      event: parsed.event,
      data: parsed.data as Record<string, unknown>,
    })
  }
  return frames
}

function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1
  return Math.min(MAX_REPLAY_SPEED, Math.max(MIN_REPLAY_SPEED, speed))
}

export class ReplayLoader {
  private readonly fixturesDir: string
  private readonly onFrame: (frame: ReplayFrameLine, nowMs: number) => void
  private readonly onComplete?: () => void
  private readonly now: () => number
  private readonly tickMs: number

  private frames: ReplayFrameLine[] = []
  private fixtureName: string | null = null
  private active = false
  private paused = false
  private speed = 1
  private currentOffsetMs = 0
  private totalDurationMs = 0
  private frameIndex = 0
  private lastWallMs = 0
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(options: ReplayLoaderOptions) {
    this.fixturesDir = options.fixturesDir
    this.onFrame = options.onFrame
    this.onComplete = options.onComplete
    this.now = options.now ?? (() => Date.now())
    this.tickMs = Math.max(10, options.tickMs ?? 50)
  }

  getStatus(): ReplayStatus {
    return {
      active: this.active,
      paused: this.paused,
      fixtureName: this.fixtureName,
      speed: this.speed,
      currentOffsetMs: Math.round(this.currentOffsetMs),
      totalDurationMs: Math.round(this.totalDurationMs),
      frameIndex: this.frameIndex,
      totalFrames: this.frames.length,
    }
  }

  async start(params: { fixture: string; speed?: number; offsetMs?: number }): Promise<ReplayStatus> {
    const filePath = resolveSafeFixturePath(this.fixturesDir, params.fixture)
    const content = await readFile(filePath, 'utf-8')
    const frames = parseReplayJsonl(content)
    if (frames.length === 0) {
      throw new Error(`Fixture "${params.fixture}" contains no valid replay frames`)
    }

    this.stop()
    this.frames = frames
    this.fixtureName = basename(filePath)
    this.speed = clampSpeed(params.speed ?? 1)
    this.totalDurationMs = frames[frames.length - 1]?.offsetMs ?? 0
    this.currentOffsetMs = Math.max(0, params.offsetMs ?? 0)
    this.frameIndex = 0
    this.active = true
    this.paused = false
    this.lastWallMs = this.now()

    // Emit initial frame immediately if at offset 0 (or fast-forward initial snapshot up to offsetMs)
    this.emitDueFrames(this.lastWallMs)

    this.timer = setInterval(() => {
      this.step()
    }, this.tickMs)

    return this.getStatus()
  }

  step(): void {
    if (!this.active || this.paused) return
    const wallMs = this.now()
    const elapsedWallMs = Math.max(0, wallMs - this.lastWallMs)
    this.lastWallMs = wallMs
    this.currentOffsetMs += elapsedWallMs * this.speed
    this.emitDueFrames(wallMs)
  }

  private emitDueFrames(wallMs: number): void {
    while (this.frameIndex < this.frames.length) {
      const frame = this.frames[this.frameIndex]
      if (!frame || frame.offsetMs > this.currentOffsetMs) {
        break
      }
      this.frameIndex += 1
      this.onFrame(frame, wallMs)
    }

    if (this.frameIndex >= this.frames.length) {
      this.stop()
      this.onComplete?.()
    }
  }

  pause(): ReplayStatus {
    if (this.active && !this.paused) {
      this.step()
      this.paused = true
    }
    return this.getStatus()
  }

  resume(): ReplayStatus {
    if (this.active && this.paused) {
      this.paused = false
      this.lastWallMs = this.now()
    }
    return this.getStatus()
  }

  setSpeed(speed: number): ReplayStatus {
    if (this.active && !this.paused) {
      this.step()
    }
    this.speed = clampSpeed(speed)
    return this.getStatus()
  }

  stop(): ReplayStatus {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.active = false
    this.paused = false
    return this.getStatus()
  }
}
