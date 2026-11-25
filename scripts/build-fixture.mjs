#!/usr/bin/env bun
/**
 * Build offline F1 Dash-compatible SSE replay fixtures from free OpenF1 historical data.
 *
 * Usage:
 *   bun scripts/build-fixture.mjs
 *   bun scripts/build-fixture.mjs --session 11353 --out tests/fixtures/zandvoort-2026-race.jsonl
 *   bun scripts/build-fixture.mjs --session 11408 --out tests/fixtures/interlagos-2026-quali.jsonl --fetch
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const DEFAULT_CACHE_DIR = resolve(
  process.cwd(),
  process.env.OPENF1_CACHE_DIR || '../FastF1/cache_openf1',
)

const DEFAULT_TARGETS = [
  { sessionKey: 11353, out: 'tests/fixtures/zandvoort-2026-race.jsonl' },
  { sessionKey: 11408, out: 'tests/fixtures/interlagos-2026-quali.jsonl' },
]

function parseArgs(argv) {
  const opts = {
    cacheDir: DEFAULT_CACHE_DIR,
    sessionKey: null,
    out: null,
    fetch: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--cache-dir' && argv[i + 1]) {
      opts.cacheDir = resolve(process.cwd(), argv[++i])
    } else if (arg === '--session' && argv[i + 1]) {
      opts.sessionKey = Number(argv[++i])
    } else if (arg === '--out' && argv[i + 1]) {
      opts.out = argv[++i]
    } else if (arg === '--fetch') {
      opts.fetch = true
    }
  }
  return opts
}

async function readJsonFile(path) {
  const text = await readFile(path, 'utf-8')
  return JSON.parse(text)
}

async function fetchOpenF1(endpoint, params) {
  const url = new URL(`https://api.openf1.org/v1/${endpoint}`)
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v))
  }
  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) })
  if (!res.ok) {
    throw new Error(`OpenF1 HTTP ${res.status} for ${url.toString()}`)
  }
  return res.json()
}

async function loadSessionBundle(cacheDir, sessionKey, allowFetch) {
  const yearDir = resolve(cacheDir, '2026')
  const sessionDir = resolve(yearDir, `session_${sessionKey}`)

  const readOrFetch = async (filename, endpoint, params) => {
    const filePath = resolve(sessionDir, filename)
    if (existsSync(filePath)) {
      return readJsonFile(filePath)
    }
    if (!allowFetch) {
      throw new Error(`Missing cached file: ${filePath} (pass --fetch to download)`)
    }
    return fetchOpenF1(endpoint, params)
  }

  let sessionMeta = null
  const sessionsPath = resolve(yearDir, 'sessions.json')
  if (existsSync(sessionsPath)) {
    const sessions = await readJsonFile(sessionsPath)
    sessionMeta = sessions.find((s) => Number(s.session_key) === Number(sessionKey)) ?? null
  } else if (allowFetch) {
    const sessions = await fetchOpenF1('sessions', { session_key: sessionKey })
    sessionMeta = sessions[0] ?? null
  }

  const [drivers, raceControl, laps, position, weather] = await Promise.all([
    readOrFetch('drivers.json', 'drivers', { session_key: sessionKey }),
    readOrFetch('race_control.json', 'race_control', { session_key: sessionKey }),
    readOrFetch('laps.json', 'laps', { session_key: sessionKey }),
    readOrFetch('position.json', 'position', { session_key: sessionKey }),
    readOrFetch('weather.json', 'weather', { session_key: sessionKey }),
  ])

  return { sessionMeta, drivers, raceControl, laps, position, weather }
}

function formatLapTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return ''
  const mins = Math.floor(seconds / 60)
  const rem = seconds - mins * 60
  const secStr = rem.toFixed(3).padStart(6, '0')
  return mins > 0 ? `${mins}:${secStr}` : secStr
}

function toMs(iso) {
  if (!iso || typeof iso !== 'string') return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

function synthesizeTrackStatus(rc, currentStatus) {
  const msg = String(rc.message || '').toUpperCase()
  const flag = String(rc.flag || '').toUpperCase()
  const cat = String(rc.category || '')

  if (flag === 'RED') {
    return { Status: '5', Message: 'Red' }
  }
  if (cat === 'SafetyCar' && (msg.includes('VIRTUAL SAFETY CAR DEPLOYED') || msg.includes('VSC DEPLOYED'))) {
    return { Status: '6', Message: 'VSCDeployed' }
  }
  if (cat === 'SafetyCar' && (msg.includes('VIRTUAL SAFETY CAR ENDING') || msg.includes('VSC ENDING'))) {
    return { Status: '7', Message: 'VSCEnding' }
  }
  if (cat === 'SafetyCar' && (msg.includes('SAFETY CAR DEPLOYED') || msg.includes('SC DEPLOYED'))) {
    return { Status: '4', Message: 'SCDeployed' }
  }
  if (
    (flag === 'CLEAR' || flag === 'GREEN') &&
    (rc.scope === 'Track' || msg.includes('TRACK CLEAR') || msg.includes('GREEN LIGHT'))
  ) {
    return { Status: '1', Message: 'AllClear' }
  }
  if (cat === 'SafetyCar' && (msg.includes('SAFETY CAR IN THIS LAP') || msg.includes('ENDING'))) {
    return { Status: '1', Message: 'AllClear' }
  }
  if (
    (flag === 'YELLOW' || flag === 'DOUBLE YELLOW') &&
    currentStatus !== '4' &&
    currentStatus !== '5' &&
    currentStatus !== '6'
  ) {
    return { Status: '2', Message: 'Yellow' }
  }
  return null
}

function buildDriverList(drivers) {
  const out = {}
  for (const d of drivers) {
    const num = String(d.driver_number)
    out[num] = {
      RacingNumber: num,
      BroadcastName: d.broadcast_name || d.name_acronym || num,
      FullName: d.full_name || d.broadcast_name || num,
      Tla: d.name_acronym || String(num),
      Line: Number(d.driver_number),
      TeamName: d.team_name || 'Unknown',
      TeamColour: d.team_colour || 'FFFFFF',
      FirstName: d.first_name || '',
      LastName: d.last_name || '',
      Reference: '',
      HeadshotUrl: d.headshot_url || '',
      CountryCode: d.country_code || '',
    }
  }
  return out
}

function toWeatherPayload(w) {
  return {
    AirTemp: String(w.air_temperature ?? ''),
    Humidity: String(w.humidity ?? ''),
    Pressure: String(w.pressure ?? ''),
    Rainfall: String(w.rainfall ?? 0),
    TrackTemp: String(w.track_temperature ?? ''),
    WindDirection: String(w.wind_direction ?? ''),
    WindSpeed: String(w.wind_speed ?? ''),
  }
}

export function buildReplayFrames(bundle, sessionKey) {
  const { sessionMeta, drivers, raceControl, laps, position, weather } = bundle
  const sessionStartMs =
    toMs(sessionMeta?.date_start) ??
    toMs(raceControl[0]?.date) ??
    toMs(weather[0]?.date) ??
    Date.now()

  const driverList = buildDriverList(drivers)
  const maxLap = laps.reduce((acc, l) => Math.max(acc, Number(l.lap_number) || 0), 0)
  const sessionType = String(sessionMeta?.session_type || 'Race')
  const isRace = sessionType.toLowerCase().includes('race')

  const initialWeather = weather[0] ? toWeatherPayload(weather[0]) : toWeatherPayload({})
  const initialState = {
    SessionInfo: {
      Key: Number(sessionKey),
      Type: sessionType,
      Name: String(sessionMeta?.session_name || sessionType),
      StartDate: String(sessionMeta?.date_start || new Date(sessionStartMs).toISOString()),
      EndDate: String(sessionMeta?.date_end || new Date(sessionStartMs + 7200_000).toISOString()),
      GmtOffset: String(sessionMeta?.gmt_offset || '00:00:00'),
      Path: '',
      Meeting: {
        Key: Number(sessionMeta?.meeting_key || 0),
        Name: String(sessionMeta?.country_name || 'Grand Prix'),
        OfficialName: String(sessionMeta?.country_name || 'Grand Prix'),
        Location: String(sessionMeta?.location || sessionMeta?.circuit_short_name || ''),
        Country: {
          Key: 0,
          Code: String(sessionMeta?.country_code || ''),
          Name: String(sessionMeta?.country_name || ''),
        },
        Circuit: {
          Key: Number(sessionMeta?.circuit_key || 0),
          ShortName: String(sessionMeta?.circuit_short_name || ''),
        },
      },
    },
    SessionStatus: { Status: 'Started' },
    TrackStatus: { Status: '1', Message: 'AllClear' },
    LapCount: { CurrentLap: 0, TotalLaps: isRace ? maxLap : 0 },
    WeatherData: initialWeather,
    DriverList: driverList,
    RaceControlMessages: { Messages: [] },
    TimingData: { Lines: {}, Withheld: false },
    TopThree: { Withheld: false, Lines: [] },
  }

  /** @type {Array<{ tsMs: number, order: number, data: Record<string, unknown> }>} */
  const rawUpdates = []
  let order = 0

  // 1. Race Control + synthesized TrackStatus / SessionStatus
  let currentTrackStatus = '1'
  const sortedRc = [...raceControl].sort((a, b) => (toMs(a.date) ?? 0) - (toMs(b.date) ?? 0))
  sortedRc.forEach((rc, idx) => {
    const tsMs = toMs(rc.date)
    if (tsMs === null) return
    const msgObj = {
      Utc: rc.date,
      Lap: Number(rc.lap_number ?? 0),
      Message: String(rc.message || ''),
      Category: String(rc.category || 'Other'),
      ...(rc.flag ? { Flag: String(rc.flag) } : {}),
      ...(rc.scope ? { Scope: String(rc.scope) } : {}),
      ...(rc.sector !== null && rc.sector !== undefined ? { Sector: Number(rc.sector) } : {}),
    }

    const payload = {
      RaceControlMessages: {
        Messages: {
          [String(idx)]: msgObj,
        },
      },
    }

    const nextTrack = synthesizeTrackStatus(rc, currentTrackStatus)
    if (nextTrack && nextTrack.Status !== currentTrackStatus) {
      currentTrackStatus = nextTrack.Status
      payload.TrackStatus = nextTrack
    }
    if (String(rc.flag || '').toUpperCase() === 'CHEQUERED') {
      payload.SessionStatus = { Status: 'Finished' }
    }

    rawUpdates.push({ tsMs, order: order++, data: payload })
  })

  // 2. Laps -> Fastest Lap detection + LapCount progression
  const validLaps = laps
    .map((l) => {
      const startMs = toMs(l.date_start)
      const dur = Number(l.lap_duration)
      const lapNum = Number(l.lap_number)
      if (startMs === null || !Number.isFinite(dur) || dur <= 0 || !Number.isFinite(lapNum)) {
        return null
      }
      return {
        driverNumber: String(l.driver_number),
        lapNumber: lapNum,
        duration: dur,
        endMs: Math.round(startMs + dur * 1000),
      }
    })
    .filter((x) => x !== null)
    .sort((a, b) => a.endMs - b.endMs)

  let globalBestSec = Infinity
  let currentLeaderLap = 0
  let lastFastestDriver = null
  const minLapForFastest = isRace ? 2 : 1

  for (const lap of validLaps) {
    const delta = {}
    let hasChange = false

    if (isRace && lap.lapNumber > currentLeaderLap) {
      currentLeaderLap = lap.lapNumber
      delta.LapCount = { CurrentLap: currentLeaderLap, TotalLaps: maxLap }
      hasChange = true
    }

    if (lap.lapNumber >= minLapForFastest && lap.duration < globalBestSec) {
      globalBestSec = lap.duration
      const formatted = formatLapTime(lap.duration)
      const linesDelta = {
        [lap.driverNumber]: {
          RacingNumber: lap.driverNumber,
          NumberOfLaps: lap.lapNumber,
          BestLapTime: { Value: formatted, Position: 1 },
          LastLapTime: {
            Value: formatted,
            Status: 2049,
            OverallFastest: true,
            PersonalFastest: true,
          },
        },
      }
      if (lastFastestDriver && lastFastestDriver !== lap.driverNumber) {
        linesDelta[lastFastestDriver] = {
          RacingNumber: lastFastestDriver,
          LastLapTime: { OverallFastest: false },
        }
      }
      lastFastestDriver = lap.driverNumber
      delta.TimingData = { Lines: linesDelta }
      hasChange = true
    }

    if (hasChange) {
      rawUpdates.push({ tsMs: lap.endMs, order: order++, data: delta })
    }
  }

  // 3. Position -> compact TimingData.Lines[num].Position + TopThree updates
  const latestPos = new Map()
  const sortedPos = [...position].sort((a, b) => (toMs(a.date) ?? 0) - (toMs(b.date) ?? 0))
  const posGroups = new Map()
  for (const p of sortedPos) {
    const tsMs = toMs(p.date)
    if (tsMs === null) continue
    const num = String(p.driver_number)
    const pos = Number(p.position)
    if (latestPos.get(num) === pos) continue
    latestPos.set(num, pos)
    let bucket = posGroups.get(tsMs)
    if (!bucket) {
      bucket = {}
      posGroups.set(tsMs, bucket)
    }
    bucket[num] = { RacingNumber: num, Position: String(pos), Line: pos }
  }

  let lastTopThreeKey = ''
  const runningPositions = new Map()
  for (const [tsMs, linesDelta] of posGroups.entries()) {
    for (const [num, entry] of Object.entries(linesDelta)) {
      runningPositions.set(num, entry.Line)
    }
    const topThree = [...runningPositions.entries()]
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .map(([num, pos]) => {
        const d = driverList[num]
        return {
          Position: String(pos),
          ShowPosition: true,
          RacingNumber: num,
          Tla: d?.Tla || num,
          BroadcastName: d?.BroadcastName || num,
          FullName: d?.FullName || num,
          Team: d?.TeamName || '',
          TeamColour: d?.TeamColour || 'FFFFFF',
        }
      })

    const payload = { TimingData: { Lines: linesDelta } }
    const topKey = topThree.map((t) => `${t.Position}:${t.RacingNumber}`).join('|')
    if (topThree.length > 0 && topKey !== lastTopThreeKey) {
      lastTopThreeKey = topKey
      payload.TopThree = { Withheld: false, Lines: topThree }
    }
    rawUpdates.push({ tsMs, order: order++, data: payload })
  }

  // 4. Weather -> emit on rainfall change or >= 5 min interval
  let lastRain = weather[0]?.rainfall ?? 0
  let lastWeatherEmitMs = toMs(weather[0]?.date) ?? sessionStartMs
  for (const w of weather.slice(1)) {
    const tsMs = toMs(w.date)
    if (tsMs === null) continue
    const rainChanged = Number(w.rainfall ?? 0) !== Number(lastRain)
    if (rainChanged || tsMs - lastWeatherEmitMs >= 300_000) {
      lastRain = w.rainfall ?? 0
      lastWeatherEmitMs = tsMs
      rawUpdates.push({
        tsMs,
        order: order++,
        data: { WeatherData: toWeatherPayload(w) },
      })
    }
  }

  rawUpdates.sort((a, b) => (a.tsMs - b.tsMs) || (a.order - b.order))

  const anchorMs = Math.min(
    sessionStartMs,
    rawUpdates[0]?.tsMs ?? sessionStartMs,
  )

  const frames = [
    { offsetMs: 0, event: 'initial', data: initialState },
    ...rawUpdates.map((u) => ({
      offsetMs: Math.max(0, u.tsMs - anchorMs),
      event: 'update',
      data: u.data,
    })),
  ]

  return frames
}

async function generateOne(cacheDir, sessionKey, outRelPath, allowFetch) {
  const bundle = await loadSessionBundle(cacheDir, sessionKey, allowFetch)
  const frames = buildReplayFrames(bundle, sessionKey)
  const outPath = resolve(process.cwd(), outRelPath)
  await mkdir(dirname(outPath), { recursive: true })
  const jsonl = `${frames.map((f) => JSON.stringify(f)).join('\n')}\n`
  await writeFile(outPath, jsonl, 'utf-8')
  const kb = (Buffer.byteLength(jsonl, 'utf-8') / 1024).toFixed(1)
  console.log(`Built ${outRelPath}: ${frames.length} frames (${kb} KB) from session ${sessionKey}`)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.sessionKey && opts.out) {
    await generateOne(opts.cacheDir, opts.sessionKey, opts.out, opts.fetch)
    return
  }
  for (const target of DEFAULT_TARGETS) {
    await generateOne(opts.cacheDir, target.sessionKey, target.out, opts.fetch)
  }
}

if (import.meta.main) {
  await main()
}
