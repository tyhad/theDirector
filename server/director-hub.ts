/**
 * Central Auto-Director Orchestrator (`server/director-hub.ts`).
 *
 * Connects:
 *   F1SseClient / ReplayLoader -> mergeF1State -> DelayBuffer (Spoiler Shield)
 *     -> EventDetector -> AlertQueue -> LiveOverlayBridge (edge-triggered)
 */

import { resolve } from 'node:path'
import { AlertQueue } from '../engine/alert-queue.ts'
import { DelayBuffer } from '../engine/delay-buffer.ts'
import { EventDetector } from '../engine/event-detector.ts'
import type { EventDetectionResult } from '../engine/event-detector.ts'
import { applyReplayFrame } from '../engine/merger.ts'
import {
  evaluatePodiumLock,
  evaluatePodiumOpen,
  evaluatePodiumResolve,
} from '../engine/podium-lifecycle.ts'
import type {
  ActiveEventBannerValue,
  AsItStandsSnapshot,
  AsItStandsViewValue,
  DirectorAlert,
  DirectorMode,
  EventBannerValue,
  F1DirectorConfig,
  F1LiveSnapshot,
  PodiumBridgeStatus,
  RaceFlagValue,
  ReplayFrameLine,
  SessionPhaseValue,
  TrackFlagState,
  TrackMapValue,
} from '../engine/types.ts'
import { AsItStandsBridge } from './as-it-stands-bridge.ts'
import type { AsItStandsBridgeStatus } from './as-it-stands-bridge.ts'
import { ConfigStore } from './config-store.ts'
import { LiveOverlayBridge } from './liveoverlay-bridge.ts'
import type { LiveOverlayBridgeStatus } from './liveoverlay-bridge.ts'
import { PodiumBridge } from './podium-bridge.ts'
import { listReplayFixtures, ReplayLoader } from './replay-loader.ts'
import type { ReplayStatus } from './replay-loader.ts'
import { F1SseClient } from './sse-client.ts'
import type { FetchLike, SseClientStatus } from './sse-client.ts'
import { logDirectorError, logDirectorInfo } from './error-log.ts'

export interface RecentEventRecord {
  id: string
  kind: string
  title: string
  body: string
  receivedAtMs: number
  emittedAtMs: number | null
}

export interface DirectorHealthSnapshot {
  status: 'ok'
  version: string
  mode: DirectorMode
  uptimeMs: number
  delaySec: number
  bufferSize: number
  f1Dash: SseClientStatus
  liveOverlay: LiveOverlayBridgeStatus
  toTheFlag: AsItStandsBridgeStatus
  podiumAuto: PodiumBridgeStatus
  replay: ReplayStatus
}

export interface OverrideCommand {
  mode?: DirectorMode
  forcedFlag?: RaceFlagValue
  sessionPhase?: SessionPhaseValue
  trackMap?: TrackMapValue
  asItStandsView?: AsItStandsViewValue
  triggerBanner?: {
    banner: ActiveEventBannerValue
    detail: string
  }
  dismissBanner?: boolean
  forceClear?: boolean
}

export interface DevInjectPayload {
  event?: 'initial' | 'update'
  data: Record<string, unknown>
  bypassDelay?: boolean
}

export interface DirectorHubOptions {
  configPath: string
  fixturesDir?: string
  f1DashUrl?: string
  liveOverlayUrl?: string
  liveOverlaySecret?: string
  toTheFlagUrl?: string
  toTheFlagToken?: string
  autoStartSse?: boolean
  tickIntervalMs?: number
  healthCheckIntervalMs?: number
  now?: () => number
  sseFetchFn?: FetchLike
  bridgeFetchFn?: FetchLike
  bridgeTimeoutMs?: number
  podiumFetchFn?: FetchLike
  podiumTimeoutMs?: number
  ttfFetchFn?: FetchLike
  ttfTimeoutMs?: number
}

const MAX_RECENT_EVENTS = 30

const FLAG_TO_TRACK_STATE: Record<RaceFlagValue, TrackFlagState> = {
  CLEAR: 'clear',
  YELLOW: 'yellow',
  VSC: 'vsc',
  SC: 'sc',
  RED: 'red',
  CHEQUERED: 'chequered',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export class DirectorHub {
  private readonly configStore: ConfigStore
  private readonly fixturesDir: string
  private readonly now: () => number
  private readonly startedAtMs: number
  private readonly autoStartSse: boolean
  private readonly tickIntervalMs: number
  private readonly healthCheckIntervalMs: number

  private readonly delayBuffer: DelayBuffer<Record<string, unknown>>
  private readonly detector: EventDetector
  private readonly alertQueue: AlertQueue
  private readonly sseClient: F1SseClient
  private readonly replayLoader: ReplayLoader
  private readonly bridge: LiveOverlayBridge
  private readonly asItStandsBridge: AsItStandsBridge
  private readonly podiumBridge: PodiumBridge

  private rawState: Record<string, unknown> = {}
  private lastDelayedState: Record<string, unknown> = {}
  private lastDetection: EventDetectionResult
  private mode: DirectorMode = 'auto'
  private forcedFlag: RaceFlagValue = 'CLEAR'
  private sessionPhase: SessionPhaseValue = 'LIVE'
  private trackMap: TrackMapValue = 'ON'
  private asItStandsView: AsItStandsViewValue = 'OFF'
  private manualBannerSeq = 0
  private recentEvents: RecentEventRecord[] = []
  private rawEventSeq = 0
  private tickTimer: ReturnType<typeof setInterval> | null = null
  private healthTimer: ReturnType<typeof setInterval> | null = null
  private lastSessionLogSig = ''
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: DirectorHubOptions) {
    this.now = options.now ?? (() => Date.now())
    this.startedAtMs = this.now()
    this.fixturesDir = options.fixturesDir ?? resolve(process.cwd(), 'tests/fixtures')
    this.autoStartSse = options.autoStartSse ?? true
    this.tickIntervalMs = Math.max(20, options.tickIntervalMs ?? 100)
    this.healthCheckIntervalMs = options.healthCheckIntervalMs !== undefined
      ? Math.max(0, options.healthCheckIntervalMs)
      : 10_000

    this.configStore = new ConfigStore({
      filePath: options.configPath,
      envDefaults: {
        ...(options.f1DashUrl ? { f1DashUrl: options.f1DashUrl } : {}),
        ...(options.liveOverlayUrl ? { liveOverlayUrl: options.liveOverlayUrl } : {}),
        ...(options.toTheFlagUrl ? { toTheFlagUrl: options.toTheFlagUrl } : {}),
      },
    })

    const initialConfig = this.configStore.get()
    this.delayBuffer = new DelayBuffer<Record<string, unknown>>({
      delaySec: initialConfig.delaySec,
    })
    this.detector = new EventDetector()
    this.alertQueue = new AlertQueue({
      alertDisplayMs: initialConfig.alertDisplayMs,
      alertGapMs: initialConfig.alertGapMs,
      maxAlertQueue: initialConfig.maxAlertQueue,
    })
    this.lastDetection = this.detector.tick(this.startedAtMs, initialConfig)

    this.bridge = new LiveOverlayBridge({
      baseUrl: initialConfig.liveOverlayUrl,
      secret: options.liveOverlaySecret,
      timeoutMs: options.bridgeTimeoutMs ?? 1500,
      fetchFn: options.bridgeFetchFn,
      now: this.now,
    })

    this.podiumBridge = new PodiumBridge({
      baseUrl: initialConfig.liveOverlayUrl,
      secret: options.liveOverlaySecret,
      timeoutMs: options.podiumTimeoutMs ?? 1500,
      fetchFn: options.podiumFetchFn ?? options.bridgeFetchFn,
      now: this.now,
    })

    this.asItStandsBridge = new AsItStandsBridge({
      baseUrl: initialConfig.asItStands.toTheFlagUrl,
      writeToken: options.toTheFlagToken,
      enabled: initialConfig.asItStands.enabled,
      timeoutMs: options.ttfTimeoutMs ?? 2000,
      fetchFn: options.ttfFetchFn,
      now: this.now,
      onSnapshot: async (snap, cfg) => {
        const entries: Array<{ group: string; value: string }> = []
        if (snap.wdcText) {
          entries.push({ group: cfg.asItStands.wdcTextGroup, value: snap.wdcText })
        }
        if (snap.wccText) {
          entries.push({ group: cfg.asItStands.wccTextGroup, value: snap.wccText })
        }
        if (cfg.asItStands.pushTitleText) {
          if (snap.wdcTitleText) {
            entries.push({ group: cfg.asItStands.wdcTitleTextGroup, value: snap.wdcTitleText })
          }
          if (snap.wccTitleText) {
            entries.push({ group: cfg.asItStands.wccTitleTextGroup, value: snap.wccTitleText })
          }
        }
        if (entries.length > 0) {
          return await this.bridge.pushTexts(entries, cfg)
        }
        return true
      },
    })

    this.sseClient = new F1SseClient({
      baseUrl: initialConfig.f1DashUrl,
      onFrame: (frame) => {
        if (this.replayLoader.getStatus().active) {
          return
        }
        this.ingestFrame(
          { offsetMs: 0, event: frame.event, data: frame.data },
          frame.receivedAtMs,
        )
      },
      fetchFn: options.sseFetchFn,
      now: this.now,
      shouldPauseNoDataWatchdog: () => this.isSessionEnded(),
    })

    this.replayLoader = new ReplayLoader({
      fixturesDir: this.fixturesDir,
      onFrame: (frame, nowMs) => {
        const effectiveReceivedMs =
          frame.event === 'initial'
            ? nowMs - this.delayBuffer.getDelaySec() * 1000
            : nowMs
        this.ingestFrame(frame, effectiveReceivedMs)
      },
      now: this.now,
    })
  }

  async init(): Promise<F1DirectorConfig> {
    const cfg = await this.configStore.load()
    this.applyConfigRuntime(cfg)
    return cfg
  }

  start(): void {
    if (this.autoStartSse) {
      this.sseClient.start()
    }
    if (this.tickTimer === null) {
      this.tickTimer = setInterval(() => {
        this.tick(this.now())
      }, this.tickIntervalMs)
    }
    if (this.healthTimer === null && this.healthCheckIntervalMs > 0) {
      this.healthTimer = setInterval(() => {
        void this.probeDownstreams().catch((err) => {
          logDirectorError('hub.healthProbe', err)
        })
      }, this.healthCheckIntervalMs)
    }
    if (this.heartbeatTimer === null) {
      this.heartbeatTimer = setInterval(() => {
        const h = this.getHealth()
        const sseLastEventAgeSec = h.f1Dash.lastEventAtMs !== null
          ? Math.round(Math.max(0, this.now() - h.f1Dash.lastEventAtMs) / 1000)
          : null
        logDirectorInfo('heartbeat', 'TICK', {
          uptimeSec: Math.round(h.uptimeMs / 1000),
          rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
          sseConnected: h.f1Dash.connected,
          sseLastEventAgeSec,
          bufferSize: h.bufferSize,
          loReachable: h.liveOverlay.reachable,
          ttfReachable: h.toTheFlag.reachable,
          podiumSentActions: h.podiumAuto.sentActions,
        })
      }, 5 * 60_000)
      this.heartbeatTimer.unref?.()
    }
  }

  stop(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    if (this.healthTimer !== null) {
      clearInterval(this.healthTimer)
      this.healthTimer = null
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    this.sseClient.stop()
    this.replayLoader.stop()
  }

  private applyConfigRuntime(cfg: F1DirectorConfig): void {
    this.delayBuffer.setDelaySec(cfg.delaySec)
    this.sseClient.setUrl(cfg.f1DashUrl)
    this.bridge.updateConnection({ baseUrl: cfg.liveOverlayUrl })
    this.podiumBridge.updateConnection({ baseUrl: cfg.liveOverlayUrl, enabled: cfg.podium.enabled })
    this.asItStandsBridge.updateConnection({
      baseUrl: cfg.asItStands.toTheFlagUrl,
      enabled: cfg.asItStands.enabled,
    })
  }

  getConfig(): F1DirectorConfig {
    return this.configStore.get()
  }

  async updateConfig(patch: Record<string, unknown>): Promise<F1DirectorConfig> {
    const updated = await this.configStore.update(patch)
    this.applyConfigRuntime(updated)
    return updated
  }

  private recordRecentEvent(record: RecentEventRecord): void {
    const existingIdx = this.recentEvents.findIndex((e) => e.id === record.id)
    if (existingIdx >= 0) {
      const existing = this.recentEvents[existingIdx]
      if (existing) {
        this.recentEvents[existingIdx] = {
          ...existing,
          emittedAtMs: record.emittedAtMs ?? existing.emittedAtMs,
        }
      }
      return
    }
    this.recentEvents.push(record)
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents.splice(0, this.recentEvents.length - MAX_RECENT_EVENTS)
    }
  }

  private captureRawSyncMarkers(frame: ReplayFrameLine, receivedAtMs: number): void {
    const data = frame.data
    if (isRecord(data.TrackStatus) && data.TrackStatus.Status !== undefined) {
      const status = String(data.TrackStatus.Status)
      const msg = typeof data.TrackStatus.Message === 'string' ? data.TrackStatus.Message : status
      this.rawEventSeq += 1
      this.recordRecentEvent({
        id: `raw:track:${this.rawEventSeq}`,
        kind: 'TRACK_STATUS',
        title: `TrackStatus ${status}`,
        body: msg,
        receivedAtMs,
        emittedAtMs: null,
      })
    }

    if (isRecord(data.RaceControlMessages) && isRecord(data.RaceControlMessages.Messages)) {
      const msgs = Object.values(data.RaceControlMessages.Messages)
      for (const item of msgs) {
        if (!isRecord(item) || typeof item.Message !== 'string') continue
        this.rawEventSeq += 1
        this.recordRecentEvent({
          id: `raw:rc:${this.rawEventSeq}`,
          kind: 'RACE_CONTROL',
          title: typeof item.Category === 'string' ? item.Category : 'Race Control',
          body: item.Message,
          receivedAtMs,
          emittedAtMs: null,
        })
      }
    }

    if (isRecord(data.LapCount) && data.LapCount.CurrentLap !== undefined) {
      const lap = Number(data.LapCount.CurrentLap)
      if (Number.isFinite(lap) && lap > 0) {
        this.rawEventSeq += 1
        this.recordRecentEvent({
          id: `raw:lap:${lap}`,
          kind: 'LAP',
          title: `Lap ${lap}`,
          body: `Lap ${lap} started`,
          receivedAtMs,
          emittedAtMs: null,
        })
      }
    }
  }

  private isSessionEnded(): boolean {
    const status = isRecord(this.rawState.SessionStatus) && typeof this.rawState.SessionStatus.Status === 'string'
      ? this.rawState.SessionStatus.Status.trim().toLowerCase()
      : ''
    return status === 'ends' || status === 'finalised'
  }

  private logSessionChanges(): void {
    const info = isRecord(this.rawState.SessionInfo) ? this.rawState.SessionInfo : null
    const status = isRecord(this.rawState.SessionStatus) ? this.rawState.SessionStatus : null
    const track = isRecord(this.rawState.TrackStatus) ? this.rawState.TrackStatus : null
    const timing = isRecord(this.rawState.TimingData) ? this.rawState.TimingData : null

    const summary = {
      sessionKey: info?.Key ?? null,
      type: typeof info?.Type === 'string' ? info.Type : null,
      name: typeof info?.Name === 'string' ? info.Name : null,
      startDate: typeof info?.StartDate === 'string' ? info.StartDate : null,
      gmtOffset: typeof info?.GmtOffset === 'string' ? info.GmtOffset : null,
      sessionStatus: typeof status?.Status === 'string' ? status.Status : null,
      trackStatus: track?.Status !== undefined ? String(track.Status) : null,
      trackMessage: typeof track?.Message === 'string' ? track.Message : null,
      withheld: timing?.Withheld === true,
    }
    const sig = JSON.stringify(summary)
    if (sig === this.lastSessionLogSig) return
    this.lastSessionLogSig = sig
    logDirectorInfo('session', 'STATE_CHANGE', summary)
  }

  ingestFrame(frame: ReplayFrameLine, receivedAtMs = this.now()): void {
    this.rawState = applyReplayFrame(this.rawState, frame)
    if (frame.event === 'update') {
      this.captureRawSyncMarkers(frame, receivedAtMs)
    }
    this.logSessionChanges()
    this.delayBuffer.push(this.rawState, receivedAtMs)
  }

  tick(nowMs = this.now()): F1LiveSnapshot {
    const cfg = this.configStore.get()
    const queueOpts = {
      alertDisplayMs: cfg.alertDisplayMs,
      alertGapMs: cfg.alertGapMs,
      maxAlertQueue: cfg.maxAlertQueue,
    }

    if (this.mode === 'auto') {
      const dueEntries = this.delayBuffer.drainDue(nowMs)
      if (dueEntries.length > 0) {
        for (const entry of dueEntries) {
          this.lastDelayedState = entry.state
          this.lastDetection = this.detector.process(entry.state, nowMs, cfg)
          for (const alert of this.lastDetection.alerts) {
            if (alert.bannerType !== undefined) {
              this.alertQueue.enqueue(alert, nowMs, queueOpts)
            }
            this.recordAlertEvent(alert, entry.receivedAtMs, nowMs)
          }
        }
      } else {
        this.lastDetection = this.detector.tick(nowMs, cfg)
        this.alertQueue.tick(nowMs, queueOpts)
      }

      if (cfg.asItStands.enabled && Object.keys(this.lastDelayedState).length > 0) {
        void this.asItStandsBridge.processState(this.lastDelayedState, nowMs, cfg)
      }

      if (cfg.podium.enabled) {
        const openPayload = evaluatePodiumOpen(this.rawState, nowMs, cfg.podium)
        if (openPayload) {
          void this.podiumBridge.triggerOpen(openPayload, cfg)
        }
        const delayedCandidates =
          dueEntries.length > 0
            ? dueEntries.map((e) => e.state)
            : Object.keys(this.lastDelayedState).length > 0
              ? [this.lastDelayedState]
              : []
        for (const st of delayedCandidates) {
          const lockPayload = evaluatePodiumLock(st, cfg.podium)
          if (lockPayload) {
            void this.podiumBridge.triggerLock(lockPayload, cfg)
          }
          const resolvePayload = evaluatePodiumResolve(st, cfg.podium)
          if (resolvePayload) {
            void this.podiumBridge.triggerResolve(resolvePayload, cfg)
          }
        }
      }

      const snapshot = this.getSnapshot(nowMs)
      void this.bridge.apply(snapshot, cfg)
      return snapshot
    }

    if (this.mode === 'manual') {
      this.alertQueue.tick(nowMs, queueOpts)
      return this.getSnapshot(nowMs)
    }

    // paused: keep buffering incoming data without pushing new transitions to LiveOverlay
    return this.getSnapshot(nowMs)
  }

  private recordAlertEvent(alert: DirectorAlert, receivedAtMs: number, emittedAtMs: number): void {
    this.recordRecentEvent({
      id: alert.id,
      kind: alert.kind,
      title: alert.title,
      body: alert.body,
      receivedAtMs,
      emittedAtMs,
    })
  }

  async setDelay(params: {
    delaySec?: number
    deltaSec?: number
    alignToEventId?: string
  }, nowMs = this.now()): Promise<{ delaySec: number; alignedEventId?: string }> {
    let nextDelay = this.delayBuffer.getDelaySec()
    let alignedEventId: string | undefined

    if (typeof params.alignToEventId === 'string' && params.alignToEventId.trim()) {
      const targetId = params.alignToEventId.trim()
      const found = this.recentEvents.find((e) => e.id === targetId)
      if (!found) {
        throw new Error(`Event "${targetId}" not found in recent events`)
      }
      const computedSec = Math.max(0, (nowMs - found.receivedAtMs) / 1000)
      nextDelay = this.delayBuffer.setDelaySec(Math.round(computedSec * 10) / 10)
      alignedEventId = found.id
    } else if (typeof params.delaySec === 'number' && Number.isFinite(params.delaySec)) {
      nextDelay = this.delayBuffer.setDelaySec(params.delaySec)
    } else if (typeof params.deltaSec === 'number' && Number.isFinite(params.deltaSec)) {
      nextDelay = this.delayBuffer.nudgeDelaySec(params.deltaSec)
    }

    await this.configStore.update({ delaySec: nextDelay })
    return { delaySec: nextDelay, ...(alignedEventId ? { alignedEventId } : {}) }
  }

  async setOverride(cmd: OverrideCommand, nowMs = this.now()): Promise<F1LiveSnapshot> {
    let cfg = this.configStore.get()

    if (cmd.forceClear) {
      this.mode = 'manual'
      this.forcedFlag = 'CLEAR'
      this.alertQueue.clear()
      await this.bridge.forceClear(cfg)
      return this.getSnapshot(nowMs)
    }

    if (cmd.mode === 'auto' || cmd.mode === 'paused' || cmd.mode === 'manual') {
      this.mode = cmd.mode
    }

    if (cmd.forcedFlag !== undefined) {
      this.mode = 'manual'
      this.forcedFlag = cmd.forcedFlag
    }

    if (cmd.sessionPhase !== undefined) {
      this.sessionPhase = cmd.sessionPhase
      if (cfg.liveOverlay.autoSessionPhase) {
        cfg = await this.updateConfig({ liveOverlay: { autoSessionPhase: false } })
      }
    }

    if (cmd.trackMap !== undefined) {
      this.trackMap = cmd.trackMap
    }

    if (cmd.asItStandsView !== undefined) {
      this.asItStandsView = cmd.asItStandsView
    }

    if (cmd.dismissBanner) {
      this.alertQueue.clear()
    }

    if (cmd.triggerBanner) {
      this.manualBannerSeq += 1
      const detail = cmd.triggerBanner.detail.trim() || cmd.triggerBanner.banner
      const manualAlert: DirectorAlert = {
        id: `manual:${this.manualBannerSeq}`,
        kind:
          cmd.triggerBanner.banner === 'FASTEST LAP'
            ? 'FASTEST_LAP'
            : cmd.triggerBanner.banner === 'PENALTY'
              ? 'PENALTY'
              : cmd.triggerBanner.banner === 'INVESTIGATION'
                ? 'INVESTIGATION'
                : cmd.triggerBanner.banner === 'PIT WINDOW'
                  ? 'PIT'
                  : 'RAIN',
        priority: 0,
        title: cmd.triggerBanner.banner,
        body: detail,
        marqueeText: `${cmd.triggerBanner.banner}: ${detail}`,
        bannerType: cmd.triggerBanner.banner,
        bannerDetail: detail,
        createdAtMs: nowMs,
      }
      this.alertQueue.enqueue(manualAlert, nowMs, {
        alertDisplayMs: cfg.alertDisplayMs,
        alertGapMs: cfg.alertGapMs,
        maxAlertQueue: cfg.maxAlertQueue,
      })
      this.recordAlertEvent(manualAlert, nowMs, nowMs)
    }

    const hasExplicitControl =
      cmd.sessionPhase !== undefined ||
      cmd.trackMap !== undefined ||
      cmd.asItStandsView !== undefined ||
      cmd.triggerBanner !== undefined ||
      cmd.dismissBanner === true ||
      cmd.forcedFlag !== undefined

    const snapshot = this.getSnapshot(nowMs)
    if (hasExplicitControl || this.mode === 'manual' || this.mode === 'auto') {
      await this.bridge.apply(snapshot, cfg)
    }
    return snapshot
  }

  async injectDevEvent(payload: DevInjectPayload, nowMs = this.now()): Promise<F1LiveSnapshot> {
    const event = payload.event === 'initial' ? 'initial' : 'update'
    const bypassDelay = payload.bypassDelay !== false
    const effectiveReceivedMs = bypassDelay
      ? nowMs - this.delayBuffer.getDelaySec() * 1000
      : nowMs

    if (event === 'initial') {
      this.delayBuffer.clear()
      this.detector.reset()
      this.alertQueue.clear()
      this.recentEvents = []
      this.rawState = {}
      this.lastDelayedState = {}
      this.lastSessionLogSig = ''
      this.asItStandsBridge.resetTracking()
      this.podiumBridge.resetTracking()
    }

    this.ingestFrame({ offsetMs: 0, event, data: payload.data }, effectiveReceivedMs)
    const snapshot = this.tick(nowMs)
    await this.asItStandsBridge.flush()
    await this.podiumBridge.flush()
    await this.bridge.flush()
    return snapshot
  }

  async listFixtures(): Promise<string[]> {
    return listReplayFixtures(this.fixturesDir)
  }

  async controlReplay(params: {
    action: 'start' | 'pause' | 'resume' | 'stop' | 'speed'
    fixture?: string
    speed?: number
    offsetMs?: number
  }): Promise<ReplayStatus> {
    if (params.action === 'start') {
      if (!params.fixture) {
        throw new Error('"fixture" is required when action is "start"')
      }
      // Isolate replay state from any previous live state
      this.rawState = {}
      this.lastDelayedState = {}
      this.lastSessionLogSig = ''
      this.delayBuffer.clear()
      this.detector.reset()
      this.alertQueue.clear()
      this.recentEvents = []
      this.bridge.resetTracking()
      this.podiumBridge.resetTracking()
      this.asItStandsBridge.resetTracking()
      const status = await this.replayLoader.start({
        fixture: params.fixture,
        speed: params.speed,
        offsetMs: params.offsetMs,
      })
      this.tick(this.now())
      return status
    }

    if (params.action === 'pause') return this.replayLoader.pause()
    if (params.action === 'resume') return this.replayLoader.resume()
    if (params.action === 'stop') return this.replayLoader.stop()
    if (params.action === 'speed') {
      if (typeof params.speed !== 'number' || !Number.isFinite(params.speed)) {
        throw new Error('"speed" must be a finite number')
      }
      return this.replayLoader.setSpeed(params.speed)
    }

    throw new Error(`Unsupported replay action: ${String(params.action)}`)
  }

  getRecentEvents(): RecentEventRecord[] {
    return this.recentEvents.map((e) => ({ ...e }))
  }

  getSnapshot(nowMs = this.now()): F1LiveSnapshot {
    const cfg = this.configStore.get()
    const replayStatus = this.replayLoader.getStatus()
    const sseStatus = this.sseClient.getStatus()
    const isManual = this.mode === 'manual'

    const raceFlag = isManual ? this.forcedFlag : this.lastDetection.raceFlag
    const trackFlag = isManual
      ? FLAG_TO_TRACK_STATE[this.forcedFlag]
      : this.lastDetection.trackFlag

    const sessionPhase =
      this.mode === 'auto' && cfg.liveOverlay.autoSessionPhase
        ? this.lastDetection.suggestedSessionPhase
        : this.sessionPhase

    const alertSnap = this.alertQueue.snapshot()
    const activeBanner =
      alertSnap.state === 'showing' && alertSnap.alert?.bannerType
        ? alertSnap.alert.bannerType
        : 'OFF'
    const activeBannerDetail =
      activeBanner !== 'OFF'
        ? alertSnap.alert?.bannerDetail ?? alertSnap.alert?.body ?? null
        : null

    return {
      mode: this.mode,
      connected: sseStatus.connected || replayStatus.active,
      replayActive: replayStatus.active,
      delaySec: this.delayBuffer.getDelaySec(),
      trackFlag,
      sessionPhase,
      suggestedSessionPhase: this.lastDetection.suggestedSessionPhase,
      raceFlag,
      eventBanner: activeBanner as EventBannerValue,
      eventDetail: activeBannerDetail,
      trackMap: this.trackMap,
      asItStandsView: this.asItStandsView,
      sessionName: this.lastDetection.sessionName,
      sessionType: this.lastDetection.sessionType,
      qualifyingPart: this.lastDetection.qualifyingPart,
      currentLap: this.lastDetection.currentLap,
      totalLaps: this.lastDetection.totalLaps,
      clockRemaining: this.lastDetection.clockRemaining,
      rainfall: this.lastDetection.rainfall,
      trackTempC: this.lastDetection.trackTempC,
      airTempC: this.lastDetection.airTempC,
      windKph: this.lastDetection.windKph,
      humidityPct: this.lastDetection.humidityPct,
      drsActive: this.lastDetection.drsActive,
      overlayTexts: { ...this.lastDetection.overlayTexts },
      fastestLap: this.lastDetection.fastestLap ? { ...this.lastDetection.fastestLap } : null,
      alert: alertSnap,
      topicHealth: { ...this.lastDetection.topicHealth },
      asItStands: this.asItStandsBridge.getSnapshot(),
      podiumAuto: this.podiumBridge.getStatus(),
      updatedAtMs: nowMs,
    }
  }

  getHealth(nowMs = this.now()): DirectorHealthSnapshot {
    return {
      status: 'ok',
      version: '0.1.0',
      mode: this.mode,
      uptimeMs: Math.max(0, nowMs - this.startedAtMs),
      delaySec: this.delayBuffer.getDelaySec(),
      bufferSize: this.delayBuffer.size(),
      f1Dash: this.sseClient.getStatus(),
      liveOverlay: this.bridge.getStatus(),
      toTheFlag: this.asItStandsBridge.getStatus(),
      podiumAuto: this.podiumBridge.getStatus(),
      replay: this.replayLoader.getStatus(),
    }
  }

  async probeDownstreams(): Promise<{
    liveOverlay: { reachable: boolean; recovered: boolean }
    toTheFlag: { reachable: boolean; recovered: boolean }
  }> {
    const cfg = this.configStore.get()
    const [liveOverlay, toTheFlag] = await Promise.all([
      cfg.liveOverlay.enabled
        ? this.bridge.checkHealth()
        : Promise.resolve({ reachable: true, recovered: false }),
      cfg.asItStands.enabled
        ? this.asItStandsBridge.checkHealth()
        : Promise.resolve({ reachable: true, recovered: false }),
    ])

    if (liveOverlay.recovered) {
      this.podiumBridge.resetTracking()
      this.asItStandsBridge.resetTracking()
      this.tick(this.now())
      await this.bridge.flush()
    } else if (toTheFlag.recovered && Object.keys(this.lastDelayedState).length > 0) {
      await this.refreshAsItStands()
    }

    return { liveOverlay, toTheFlag }
  }

  async reconnect(
    target: 'all' | 'f1Dash' | 'liveOverlay' | 'toTheFlag' = 'all',
  ): Promise<DirectorHealthSnapshot> {
    const cfg = this.configStore.get()
    logDirectorInfo('hub', 'MANUAL_RECONNECT', { target })

    if (target === 'all' || target === 'f1Dash') {
      this.sseClient.reconnectNow()
    }
    if (target === 'all' || target === 'liveOverlay') {
      this.bridge.resetTracking()
      this.podiumBridge.resetTracking()
      await this.bridge.checkHealth()
      const snapshot = this.getSnapshot(this.now())
      await this.bridge.apply(snapshot, cfg)
      if (this.mode === 'auto') {
        this.tick(this.now())
        await this.podiumBridge.flush()
      }
    }
    if (target === 'all' || target === 'toTheFlag') {
      this.asItStandsBridge.resetTracking()
      await this.asItStandsBridge.checkHealth()
      if (Object.keys(this.lastDelayedState).length > 0) {
        await this.refreshAsItStands()
      }
    }

    return this.getHealth()
  }

  async refreshAsItStands(nowMs = this.now()): Promise<AsItStandsSnapshot | null> {
    const cfg = this.configStore.get()
    const snap = await this.asItStandsBridge.processState(this.lastDelayedState, nowMs, cfg, {
      force: true,
    })
    await this.bridge.flush()
    return snap
  }

  async clearAsItStands(): Promise<boolean> {
    return this.asItStandsBridge.clearRemote()
  }

  flushBridge(): Promise<void> {
    return this.bridge.flush()
  }

  flushPodium(): Promise<void> {
    return this.podiumBridge.flush()
  }

  flushAsItStands(): Promise<void> {
    return this.asItStandsBridge.flush()
  }
}
