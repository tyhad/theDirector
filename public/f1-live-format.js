/**
 * Pure UI formatting helpers for theDirector Control Panel (`public/f1-live-format.js`).
 *
 * Dual-compatible: works as an ES module (browser & Bun tests) and attaches to
 * `globalThis.DirectorFormat` if loaded via classic script tag.
 * Pure string/object formatting only — never returns HTML strings.
 */

export const FLAG_DISPLAY = Object.freeze({
  CLEAR: { label: 'Track Clear', short: 'CLEAR', tone: 'green', symbol: '●' },
  YELLOW: { label: 'Yellow Flag', short: 'YELLOW', tone: 'yellow', symbol: '▲' },
  VSC: { label: 'Virtual Safety Car', short: 'VSC', tone: 'orange', symbol: '◆' },
  SC: { label: 'Safety Car', short: 'SC', tone: 'orange', symbol: '◆' },
  RED: { label: 'Red Flag', short: 'RED', tone: 'red', symbol: '■' },
  CHEQUERED: { label: 'Chequered Flag', short: 'CHEQUERED', tone: 'purple', symbol: '⚑' },
})

export const PHASE_DISPLAY = Object.freeze({
  'PRE-RACE': { label: 'PRE-RACE', tone: 'accent' },
  LIVE: { label: 'LIVE', tone: 'green' },
  'RED FLAG TALK': { label: 'RED FLAG TALK', tone: 'red' },
  'POST-RACE': { label: 'POST-RACE', tone: 'purple' },
})

export const BANNER_DISPLAY = Object.freeze({
  OFF: { label: 'OFF', tone: 'neutral' },
  'FASTEST LAP': { label: 'FASTEST LAP', tone: 'purple' },
  PENALTY: { label: 'PENALTY', tone: 'red' },
  INVESTIGATION: { label: 'INVESTIGATION', tone: 'yellow' },
  'PIT WINDOW': { label: 'PIT WINDOW', tone: 'accent' },
  WEATHER: { label: 'WEATHER', tone: 'orange' },
})

export function formatFlagBadge(raceFlag) {
  const key = typeof raceFlag === 'string' ? raceFlag : 'CLEAR'
  return FLAG_DISPLAY[key] || FLAG_DISPLAY.CLEAR
}

export function formatPhaseBadge(sessionPhase) {
  const key = typeof sessionPhase === 'string' ? sessionPhase : 'LIVE'
  return PHASE_DISPLAY[key] || PHASE_DISPLAY.LIVE
}

export function formatBannerBadge(eventBanner) {
  const key = typeof eventBanner === 'string' ? eventBanner : 'OFF'
  return BANNER_DISPLAY[key] || BANNER_DISPLAY.OFF
}

export function formatDelayLabel(delaySec) {
  const n = Number(delaySec)
  if (!Number.isFinite(n) || n < 0) return '0.0s'
  return `${n.toFixed(1)}s`
}

export function formatLapLabel(currentLap, totalLaps, clockRemaining, qualifyingPart = null) {
  const qp = typeof qualifyingPart === 'string' && qualifyingPart.trim() ? qualifyingPart.trim() : null
  const clock = typeof clockRemaining === 'string' && clockRemaining.trim() ? clockRemaining.trim() : null
  if (qp) {
    return clock ? `${qp} · ${clock}` : qp
  }
  const cur = Number(currentLap)
  const tot = Number(totalLaps)
  if (Number.isFinite(cur) && cur >= 0 && Number.isFinite(tot) && tot > 0) {
    return `Lap ${cur} / ${tot}`
  }
  if (Number.isFinite(cur) && cur > 0) {
    return `Lap ${cur}`
  }
  if (clock) {
    return `Clock ${clock}`
  }
  return 'Standby'
}

export function formatWeatherLine(
  trackTempC,
  airTempC,
  rainfall,
  windKph = null,
  humidityPct = null,
  drsZones = null,
) {
  const parts = [rainfall ? 'WET // RAIN' : 'DRY // CLEAR']
  if (trackTempC !== null && trackTempC !== undefined && String(trackTempC).trim()) {
    parts.push(`Track ${String(trackTempC).trim()}°C`)
  }
  if (airTempC !== null && airTempC !== undefined && String(airTempC).trim()) {
    parts.push(`Air ${String(airTempC).trim()}°C`)
  }
  if (windKph !== null && windKph !== undefined && Number.isFinite(Number(windKph))) {
    parts.push(`${Math.round(Number(windKph))} KPH`)
  }
  if (humidityPct !== null && humidityPct !== undefined && Number.isFinite(Number(humidityPct))) {
    parts.push(`${Math.round(Number(humidityPct))}%`)
  }
  if (typeof drsZones === 'string' && drsZones.trim()) {
    parts.push(`DRS ${drsZones.trim()}`)
  }
  return parts.join(' · ')
}

export function formatRelativeAge(timestampMs, nowMs) {
  const ts = Number(timestampMs)
  const now = Number(nowMs)
  if (!Number.isFinite(ts) || !Number.isFinite(now)) return '—'
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000))
  if (diffSec < 60) return `${diffSec}s ago`
  const mins = Math.floor(diffSec / 60)
  const secs = diffSec % 60
  return `${mins}m ${String(secs).padStart(2, '0')}s ago`
}

export function formatReplayProgress(currentOffsetMs, totalDurationMs) {
  const fmt = (ms) => {
    const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000))
    const h = Math.floor(totalSec / 3600)
    const m = Math.floor((totalSec % 3600) / 60)
    const s = totalSec % 60
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${fmt(currentOffsetMs)} / ${fmt(totalDurationMs)}`
}

export function summarizeTopicHealth(topicHealth) {
  if (!topicHealth || typeof topicHealth !== 'object') {
    return []
  }
  const order = { core: 0, optional: 1, excluded: 2 }
  return Object.values(topicHealth)
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.topic === 'string')
    .map((entry) => {
      let tone = 'muted'
      if (entry.category === 'excluded') {
        tone = 'excluded'
      } else if (entry.status === 'present') {
        tone = 'green'
      } else if (entry.status === 'withheld') {
        tone = 'yellow'
      }
      return {
        topic: entry.topic,
        category: entry.category || 'optional',
        status: entry.status || 'missing',
        summary: typeof entry.summary === 'string' ? entry.summary : '',
        tone,
      }
    })
    .sort((a, b) => {
      const ca = order[a.category] ?? 9
      const cb = order[b.category] ?? 9
      if (ca !== cb) return ca - cb
      return a.topic.localeCompare(b.topic)
    })
}

export function formatF1DashPill(f1Dash, replay, nowMs = Date.now()) {
  if (replay && replay.active) {
    return {
      text: `Replay: ${replay.fixtureName || 'Active'}`,
      tone: 'purple',
      title: '',
    }
  }
  if (!f1Dash || f1Dash.connected !== true) {
    const err = typeof f1Dash?.lastError === 'string' ? f1Dash.lastError : ''
    const attempts = Number(f1Dash?.reconnectAttempts || 0)
    const detail = [err, attempts > 0 ? `Attempts: ${attempts}` : ''].filter(Boolean).join(' · ')
    return {
      text: 'F1 Dash: Offline',
      tone: 'red',
      title: detail || 'F1 Dash SSE is disconnected',
    }
  }
  if (f1Dash.lastEventAtMs === null || f1Dash.lastEventAtMs === undefined) {
    return {
      text: 'F1 Dash: Waiting Data',
      tone: 'yellow',
      title: 'SSE connected, waiting for first F1 frame',
    }
  }
  const ageMs = Math.max(0, Number(nowMs) - Number(f1Dash.lastEventAtMs))
  const rel = formatRelativeAge(f1Dash.lastEventAtMs, nowMs)
  if (ageMs > 90_000) {
    return {
      text: `F1 Dash: Stale (${rel})`,
      tone: 'yellow',
      title: 'Connected to SSE, no fresh F1 update > 90s',
    }
  }
  return {
    text: `F1 Dash: Connected (${rel})`,
    tone: 'green',
    title: '',
  }
}

export function formatLiveOverlayPill(liveOverlay) {
  if (!liveOverlay || typeof liveOverlay !== 'object') {
    return { text: 'LiveOverlay: Standby', tone: '', title: '' }
  }
  if (liveOverlay.enabled === false) {
    return { text: 'LiveOverlay: Disabled', tone: '', title: '' }
  }
  if (liveOverlay.reachable === true) {
    return { text: `LiveOverlay: OK (${liveOverlay.pushCount ?? 0})`, tone: 'green', title: '' }
  }
  if (liveOverlay.reachable === false) {
    const err = typeof liveOverlay.lastError === 'string' ? liveOverlay.lastError : ''
    const authMatch = err.match(/HTTP\s+(401|403)\b/)
    if (authMatch) {
      return {
        text: `LiveOverlay: Auth Error (${authMatch[1]})`,
        tone: 'yellow',
        title: err || 'Check LIVEOVERLAY_SECRET in .env',
      }
    }
    return {
      text: 'LiveOverlay: Unreachable',
      tone: 'red',
      title: err || 'LiveOverlay is not reachable',
    }
  }
  return { text: 'LiveOverlay: Standby', tone: '', title: '' }
}

export function formatToTheFlagPill(toTheFlag) {
  if (!toTheFlag || typeof toTheFlag !== 'object') {
    return { text: 'to-the-flag: Standby', tone: '', title: '' }
  }
  if (toTheFlag.enabled === false) {
    return { text: 'to-the-flag: Hold', tone: '', title: 'As It Stands is disabled (early season)' }
  }
  if (toTheFlag.withheld === true) {
    return {
      text: 'to-the-flag: Withheld (Frozen)',
      tone: 'yellow',
      title: 'TimingData is withheld — keeping last valid standings',
    }
  }
  if (toTheFlag.reachable === true) {
    return { text: `to-the-flag: OK (${toTheFlag.computeCount ?? 0})`, tone: 'green', title: '' }
  }
  if (toTheFlag.reachable === false) {
    const err = typeof toTheFlag.lastError === 'string' ? toTheFlag.lastError : ''
    const authMatch = err.match(/HTTP\s+(401|403)\b/)
    if (authMatch) {
      return {
        text: `to-the-flag: Auth Error (${authMatch[1]})`,
        tone: 'yellow',
        title: err || 'Check TTF_WRITE_TOKEN in .env',
      }
    }
    return {
      text: 'to-the-flag: Offline',
      tone: 'red',
      title: err || 'to-the-flag is not reachable',
    }
  }
  return { text: 'to-the-flag: Standby', tone: '', title: '' }
}

export function formatAsItStandsStatus(snap) {
  if (!snap || typeof snap !== 'object') {
    return 'Hold · Waiting for to-the-flag'
  }
  if (snap.withheld) {
    return 'Timing Withheld · Last standings frozen'
  }
  const parts = []
  if (snap.provisional) {
    parts.push('Provisional')
  } else if (snap.liveApplied) {
    parts.push(snap.kind === 'sprint' ? 'Live Sprint' : 'Live Race')
  } else {
    parts.push('Baseline Standings')
  }
  if (typeof snap.round === 'number' && snap.round > 0) {
    parts.push(`R${snap.round}`)
  }
  if (typeof snap.lap === 'number' && snap.lap > 0) {
    parts.push(snap.totalLaps ? `Lap ${snap.lap}/${snap.totalLaps}` : `Lap ${snap.lap}`)
  }
  if (snap.tier && snap.tier !== 'full') {
    parts.push(`Tier ${snap.tier}`)
  }
  return parts.join(' · ')
}

if (typeof globalThis !== 'undefined') {
  globalThis.DirectorFormat = {
    FLAG_DISPLAY,
    PHASE_DISPLAY,
    BANNER_DISPLAY,
    formatFlagBadge,
    formatPhaseBadge,
    formatBannerBadge,
    formatDelayLabel,
    formatLapLabel,
    formatWeatherLine,
    formatRelativeAge,
    formatReplayProgress,
    summarizeTopicHealth,
    formatF1DashPill,
    formatLiveOverlayPill,
    formatToTheFlagPill,
    formatAsItStandsStatus,
  }
}
