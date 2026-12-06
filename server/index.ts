/**
 * theDirector HTTP API Server (`server/index.ts`).
 *
 * Exports `validateLanAuthConfig` and `createDirectorApp` for direct testing,
 * and starts listening only when executed as the entrypoint (`import.meta.main`).
 */

import { Elysia, t } from 'elysia'
import { resolve } from 'node:path'
import type {
  DirectorMode,
  LiveOverlayFlagValue,
  LiveOverlayLightValue,
} from '../engine/types.ts'
import { DirectorHub } from './director-hub.ts'
import { installDirectorErrorHandlers, logDirectorError, logDirectorInfo } from './error-log.ts'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const MIN_WRITE_TOKEN_LENGTH = 16

const VALID_MODES = new Set<DirectorMode>(['auto', 'paused', 'manual'])
const VALID_FLAGS = new Set<LiveOverlayFlagValue>([
  'NONE',
  'GREEN',
  'YELLOW',
  'doubleYELLOW',
  'VSC',
  'SC',
  'RED',
  'Chequered Flag',
])
const VALID_LIGHTS = new Set<LiveOverlayLightValue>(['OFF', 'FORMATION LAP', 'BLUE', 'START'])

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase())
}

export function validateLanAuthConfig(host: string, writeToken: string): void {
  if (!isLoopbackHost(host) && writeToken.trim().length < MIN_WRITE_TOKEN_LENGTH) {
    throw new Error(
      `Refusing to bind non-loopback HOST="${host}" without DIRECTOR_WRITE_TOKEN of at least ${MIN_WRITE_TOKEN_LENGTH} characters.`,
    )
  }
}

export interface CreateDirectorAppOptions {
  writeToken?: string
  isProduction?: boolean
  allowDevInject?: boolean
  publicDir?: string
}

export function createDirectorApp(hub: DirectorHub, options: CreateDirectorAppOptions = {}) {
  const writeToken = (options.writeToken ?? '').trim()
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production'
  const allowDevInject = options.allowDevInject ?? process.env.DIRECTOR_DEV_INJECT === '1'
  const publicDir = options.publicDir ?? resolve(process.cwd(), 'public')

  const servePublicFile = (filename: string, contentType: string) => ({ set }: { set: { headers: Record<string, string | number> } }) => {
    set.headers['Cache-Control'] = 'no-cache'
    set.headers['Content-Type'] = contentType
    return Bun.file(resolve(publicDir, filename))
  }

  return new Elysia()
    .onError(({ code, error, request }) => {
      if (code !== 'NOT_FOUND' && code !== 'VALIDATION') {
        logDirectorError('http.error', error, {
          code,
          method: request.method,
          path: new URL(request.url).pathname,
        })
      }
    })
    .get('/', servePublicFile('control.html', 'text/html; charset=utf-8'))
    .get('/control', servePublicFile('control.html', 'text/html; charset=utf-8'))
    .get('/control.html', servePublicFile('control.html', 'text/html; charset=utf-8'))
    .get('/styles.css', servePublicFile('styles.css', 'text/css; charset=utf-8'))
    .get('/control.js', servePublicFile('control.js', 'text/javascript; charset=utf-8'))
    .get('/f1-live-format.js', servePublicFile('f1-live-format.js', 'text/javascript; charset=utf-8'))
    .onBeforeHandle(({ request, headers, set }) => {
      if (!writeToken || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
        return
      }
      const rawAuth = headers['authorization'] || headers['x-secret-token'] || ''
      const provided = rawAuth.replace(/^Bearer\s+/i, '').trim()
      if (provided !== writeToken) {
        set.status = 401
        return { success: false, message: 'Unauthorized: invalid or missing DIRECTOR_WRITE_TOKEN' }
      }
    })
    .get('/api/health', () => hub.getHealth())
    .get('/api/feed/live', () => ({
      ...hub.getSnapshot(),
      recentEvents: hub.getRecentEvents(),
    }))
    .get('/api/feed/status', () => {
      const snap = hub.getSnapshot()
      return {
        mode: snap.mode,
        connected: snap.connected,
        replayActive: snap.replayActive,
        delaySec: snap.delaySec,
        trackFlag: snap.trackFlag,
        liveOverlayFlag: snap.liveOverlayFlag,
        liveOverlayLight: snap.liveOverlayLight,
        currentLap: snap.currentLap,
        totalLaps: snap.totalLaps,
        rainfall: snap.rainfall,
        updatedAtMs: snap.updatedAtMs,
      }
    })
    .get('/api/feed/alert', () => hub.getSnapshot().alert)
    .get('/api/config', () => hub.getConfig())
    .post(
      '/api/config',
      async ({ body }) => {
        const config = await hub.updateConfig(body as Record<string, unknown>)
        return { success: true, config }
      },
      {
        body: t.Record(t.String(), t.Any()),
      },
    )
    .post(
      '/api/delay',
      async ({ body, set }) => {
        try {
          const result = await hub.setDelay({
            delaySec: body.delaySec,
            deltaSec: body.deltaSec,
            alignToEventId: body.alignToEventId,
          })
          return { success: true, ...result }
        } catch (err) {
          set.status = 400
          return {
            success: false,
            message: err instanceof Error ? err.message : String(err),
          }
        }
      },
      {
        body: t.Object({
          delaySec: t.Optional(t.Numeric()),
          deltaSec: t.Optional(t.Numeric()),
          alignToEventId: t.Optional(t.String()),
        }),
      },
    )
    .post(
      '/api/override',
      async ({ body, set }) => {
        if (body.mode !== undefined && !VALID_MODES.has(body.mode as DirectorMode)) {
          set.status = 400
          return { success: false, message: `Invalid mode "${body.mode}"` }
        }
        if (
          body.forcedFlag !== undefined &&
          !VALID_FLAGS.has(body.forcedFlag as LiveOverlayFlagValue)
        ) {
          set.status = 400
          return { success: false, message: `Invalid forcedFlag "${body.forcedFlag}"` }
        }
        if (
          body.forcedLight !== undefined &&
          !VALID_LIGHTS.has(body.forcedLight as LiveOverlayLightValue)
        ) {
          set.status = 400
          return { success: false, message: `Invalid forcedLight "${body.forcedLight}"` }
        }

        const snapshot = await hub.setOverride({
          mode: body.mode as DirectorMode | undefined,
          forcedFlag: body.forcedFlag as LiveOverlayFlagValue | undefined,
          forcedLight: body.forcedLight as LiveOverlayLightValue | undefined,
          forceClear: body.forceClear === true,
        })
        return { success: true, snapshot }
      },
      {
        body: t.Object({
          mode: t.Optional(t.String()),
          forcedFlag: t.Optional(t.String()),
          forcedLight: t.Optional(t.String()),
          forceClear: t.Optional(t.Boolean()),
        }),
      },
    )
    .get('/api/replay/fixtures', async () => ({
      fixtures: await hub.listFixtures(),
    }))
    .post(
      '/api/replay/control',
      async ({ body, set }) => {
        const action = body.action
        if (
          action !== 'start' &&
          action !== 'pause' &&
          action !== 'resume' &&
          action !== 'stop' &&
          action !== 'speed'
        ) {
          set.status = 400
          return { success: false, message: `Invalid replay action "${action}"` }
        }

        try {
          const replay = await hub.controlReplay({
            action,
            fixture: body.fixture,
            speed: body.speed,
            offsetMs: body.offsetMs,
          })
          return { success: true, replay }
        } catch (err) {
          set.status = 400
          return {
            success: false,
            message: err instanceof Error ? err.message : String(err),
          }
        }
      },
      {
        body: t.Object({
          action: t.String(),
          fixture: t.Optional(t.String()),
          speed: t.Optional(t.Numeric()),
          offsetMs: t.Optional(t.Numeric()),
        }),
      },
    )
    .post('/api/as-it-stands/refresh', async () => {
      const asItStands = await hub.refreshAsItStands()
      const health = hub.getHealth()
      return { success: true, asItStands, toTheFlag: health.toTheFlag }
    })
    .post('/api/as-it-stands/clear', async () => {
      const cleared = await hub.clearAsItStands()
      const health = hub.getHealth()
      return { success: true, cleared, toTheFlag: health.toTheFlag }
    })
    .post(
      '/api/reconnect',
      async ({ body, set }) => {
        const rawTarget = body?.target ?? 'all'
        if (
          rawTarget !== 'all' &&
          rawTarget !== 'f1Dash' &&
          rawTarget !== 'liveOverlay' &&
          rawTarget !== 'toTheFlag'
        ) {
          set.status = 400
          return {
            success: false,
            message: 'target must be "all", "f1Dash", "liveOverlay", or "toTheFlag"',
          }
        }
        const health = await hub.reconnect(rawTarget)
        return { success: true, target: rawTarget, health }
      },
      {
        body: t.Optional(
          t.Object({
            target: t.Optional(t.String()),
          }),
        ),
      },
    )
    .post(
      '/api/dev/inject',
      async ({ body, set }) => {
        if (isProduction && !allowDevInject) {
          set.status = 404
          return { success: false, message: 'Not found' }
        }
        if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
          set.status = 400
          return { success: false, message: '"data" object is required' }
        }
        const snapshot = await hub.injectDevEvent({
          event: body.event === 'initial' ? 'initial' : 'update',
          data: body.data as Record<string, unknown>,
          bypassDelay: body.bypassDelay,
        })
        return { success: true, snapshot }
      },
      {
        body: t.Object({
          event: t.Optional(t.String()),
          data: t.Any(),
          bypassDelay: t.Optional(t.Boolean()),
        }),
      },
    )
}

async function startServer(): Promise<void> {
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 3200)
  const writeToken = (process.env.DIRECTOR_WRITE_TOKEN || '').trim()

  validateLanAuthConfig(host, writeToken)

  const hub = new DirectorHub({
    configPath: resolve(process.cwd(), 'director-config.json'),
    fixturesDir: resolve(process.cwd(), 'tests/fixtures'),
    f1DashUrl: process.env.F1_DASH_URL || undefined,
    liveOverlayUrl: process.env.LIVEOVERLAY_URL || undefined,
    liveOverlaySecret: process.env.LIVEOVERLAY_SECRET || undefined,
    toTheFlagUrl: process.env.TO_THE_FLAG_URL || undefined,
    toTheFlagToken: process.env.TTF_WRITE_TOKEN || undefined,
  })

  installDirectorErrorHandlers(() => hub.stop())

  await hub.init()
  hub.start()
  void hub.probeDownstreams().catch(() => {})

  const app = createDirectorApp(hub, { writeToken })
  app.listen({ hostname: host, port })

  console.log(`theDirector running at http://${host}:${port}`)
  logDirectorInfo('server', 'SERVER_START', { host, port })

  const shutdown = () => {
    logDirectorInfo('server', 'SERVER_SHUTDOWN')
    hub.stop()
    process.exit(0)
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

if (import.meta.main) {
  await startServer()
}
