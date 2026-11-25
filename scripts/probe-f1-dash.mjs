#!/usr/bin/env bun
/**
 * Phase D0 Live Probe for F1 Dash (anonymous / no-F1TV verification).
 *
 * Usage:
 *   bun scripts/probe-f1-dash.mjs [--url http://127.0.0.1:4000] [--seconds 8] [--out path.jsonl]
 */

import { writeFile } from 'node:fs/promises'
import {
  EXCLUDED_PAYWALLED_TOPICS,
  OPTIONAL_GUARDED_TOPICS,
  PUBLIC_CORE_TOPICS,
} from '../engine/types.ts'

/**
 * Pure classifier for a single F1 Dash topic payload.
 * @param {string} topicName
 * @param {unknown} value
 * @returns {{ status: 'present' | 'withheld' | 'empty' | 'missing', summary: string }}
 */
export function classifyTopicPayload(topicName, value) {
  if (value === undefined || value === null) {
    return { status: 'missing', summary: 'not present in state' }
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { status: 'empty', summary: 'empty array []' }
    }
    return { status: 'present', summary: `array(${value.length})` }
  }

  if (typeof value !== 'object') {
    return { status: 'present', summary: String(value) }
  }

  const obj = /** @type {Record<string, unknown>} */ (value)
  if (obj.Withheld === true) {
    return { status: 'withheld', summary: 'Withheld: true' }
  }

  const keys = Object.keys(obj)
  if (keys.length === 0) {
    return { status: 'empty', summary: 'empty object {}' }
  }

  if (topicName === 'RaceControlMessages' && Array.isArray(obj.Messages)) {
    if (obj.Messages.length === 0) {
      return { status: 'empty', summary: 'Messages: []' }
    }
    return { status: 'present', summary: `Messages: ${obj.Messages.length}` }
  }

  if (
    (topicName === 'TimingData' || topicName === 'TimingAppData' || topicName === 'TimingStats') &&
    obj.Lines &&
    typeof obj.Lines === 'object'
  ) {
    const lineCount = Object.keys(obj.Lines).length
    if (lineCount === 0) {
      return { status: 'empty', summary: 'Lines: {}' }
    }
    return { status: 'present', summary: `Lines: ${lineCount}` }
  }

  if (topicName === 'TopThree' && Array.isArray(obj.Lines)) {
    if (obj.Lines.length === 0) {
      return { status: 'empty', summary: 'Lines: []' }
    }
    return { status: 'present', summary: `Lines: ${obj.Lines.length}` }
  }

  if (topicName === 'TeamRadio' && Array.isArray(obj.Captures)) {
    if (obj.Captures.length === 0) {
      return { status: 'empty', summary: 'Captures: []' }
    }
    return { status: 'present', summary: `Captures: ${obj.Captures.length}` }
  }

  if (topicName === 'TrackStatus') {
    return {
      status: 'present',
      summary: `Status=${String(obj.Status ?? '?')} (${String(obj.Message ?? '')})`,
    }
  }

  if (topicName === 'SessionInfo') {
    const name = typeof obj.Name === 'string' ? obj.Name : 'unknown'
    const type = typeof obj.Type === 'string' ? obj.Type : '?'
    return { status: 'present', summary: `${name} (${type})` }
  }

  if (topicName === 'DriverList') {
    return { status: 'present', summary: `${keys.length} drivers` }
  }

  if (topicName === 'LapCount') {
    return {
      status: 'present',
      summary: `Lap ${String(obj.CurrentLap ?? '?')}/${String(obj.TotalLaps ?? '?')}`,
    }
  }

  return { status: 'present', summary: `${keys.length} keys` }
}

function parseArgs(argv) {
  const opts = {
    url: process.env.F1_DASH_URL || 'http://127.0.0.1:4000',
    seconds: 8,
    out: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i]
    } else if (arg === '--seconds' && argv[i + 1]) {
      const n = Number(argv[++i])
      if (Number.isFinite(n) && n > 0) opts.seconds = n
    } else if (arg === '--out' && argv[i + 1]) {
      opts.out = argv[++i]
    }
  }
  return opts
}

async function probeSse(baseUrl, seconds) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), seconds * 1000)
  const startedAt = Date.now()
  const events = []
  let buffer = ''
  let currentEvent = 'message'
  let dataLines = []

  try {
    const res = await fetch(`${baseUrl}/api/realtime`, {
      signal: controller.signal,
      headers: { Accept: 'text/event-stream' },
    })
    if (!res.ok || !res.body) {
      return { ok: false, status: res.status, events }
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (line === '') {
          if (dataLines.length > 0) {
            const rawData = dataLines.join('\n')
            let parsed = rawData
            try {
              parsed = JSON.parse(rawData)
            } catch {
              // Keep raw string for non-JSON keep-alive text
            }
            events.push({
              offsetMs: Date.now() - startedAt,
              event: currentEvent,
              data: parsed,
            })
          }
          currentEvent = 'message'
          dataLines = []
        } else if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart())
        }
      }
    }
    return { ok: true, status: res.status, events }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: true, status: 200, events }
    }
    return { ok: false, status: 0, error: String(err), events }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const baseUrl = opts.url.replace(/\/+$/, '')
  console.log(`Probing F1 Dash at ${baseUrl} (SSE window: ${opts.seconds}s)...`)

  let healthStatus = 'unreachable'
  try {
    const hRes = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(3000) })
    healthStatus = `${hRes.status} ${(await hRes.text()).trim()}`
  } catch (err) {
    healthStatus = `error: ${err instanceof Error ? err.message : String(err)}`
  }
  console.log(`Health: ${healthStatus}`)

  let currentState = {}
  let currentStatus = 0
  try {
    const cRes = await fetch(`${baseUrl}/api/current`, { signal: AbortSignal.timeout(4000) })
    currentStatus = cRes.status
    if (cRes.ok) {
      currentState = await cRes.json()
    }
  } catch (err) {
    console.warn(`GET /api/current failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  console.log(`/api/current HTTP ${currentStatus}, top-level keys: ${Object.keys(currentState).length}`)

  const sseResult = await probeSse(baseUrl, opts.seconds)
  console.log(
    `SSE /api/realtime ok=${sseResult.ok} status=${sseResult.status} events=${sseResult.events.length}`,
  )

  const sseInitial = sseResult.events.find(
    (e) => e.event === 'initial' && e.data && typeof e.data === 'object',
  )
  const mergedState = {
    ...(sseInitial && typeof sseInitial.data === 'object' ? sseInitial.data : {}),
    ...(currentState && typeof currentState === 'object' ? currentState : {}),
  }

  const allTopics = [
    ...PUBLIC_CORE_TOPICS.map((t) => ({ topic: t, category: 'Core Public' })),
    ...OPTIONAL_GUARDED_TOPICS.map((t) => ({ topic: t, category: 'Optional Guarded' })),
    ...EXCLUDED_PAYWALLED_TOPICS.map((t) => ({ topic: t, category: 'Excluded/Paywalled' })),
  ]

  console.log('\n| Category | Topic | Status | Summary |')
  console.log('|---|---|---|---|')
  for (const row of allTopics) {
    const { status, summary } = classifyTopicPayload(row.topic, mergedState[row.topic])
    console.log(`| ${row.category} | \`${row.topic}\` | \`${status}\` | ${summary} |`)
  }

  if (opts.out) {
    const lines = sseResult.events
      .filter((e) => e.data && typeof e.data === 'object')
      .map((e) => JSON.stringify(e))
    await writeFile(opts.out, `${lines.join('\n')}${lines.length ? '\n' : ''}`, 'utf-8')
    console.log(`\nSaved ${lines.length} SSE frames to ${opts.out}`)
  }
}

if (import.meta.main) {
  await main()
}
