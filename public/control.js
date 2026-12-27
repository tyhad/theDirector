/**
 * theDirector Control Panel client (`public/control.js`).
 *
 * Security invariant: strictly `textContent` / DOM nodes only — NEVER `innerHTML`.
 */

import {
  formatAsItStandsStatus,
  formatBannerBadge,
  formatDelayLabel,
  formatF1DashPill,
  formatFlagBadge,
  formatLapLabel,
  formatLiveOverlayPill,
  formatPhaseBadge,
  formatRelativeAge,
  formatReplayProgress,
  formatToTheFlagPill,
  formatWeatherLine,
  summarizeTopicHealth,
} from './f1-live-format.js'

const TOKEN_STORAGE_KEY = 'theDirector.writeToken'
const POLL_MS = 500

const el = (id) => document.getElementById(id)

let latestEvents = []
let configHydrated = false
let sliderDragging = false
let toastTimer = null

function getWriteToken() {
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

function setWriteToken(token) {
  try {
    if (token) sessionStorage.setItem(TOKEN_STORAGE_KEY, token)
    else sessionStorage.removeItem(TOKEN_STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
}

function showToast(message, isError = false) {
  const node = el('toast')
  if (!node) return
  node.textContent = message
  node.className = `toast visible${isError ? ' error' : ''}`
  if (toastTimer !== null) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    node.className = 'toast'
  }, 2400)
}

async function postApi(path, body) {
  const send = async (token) => {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers['X-Secret-Token'] = token
    return fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
    })
  }

  let res = await send(getWriteToken())
  if (res.status === 401) {
    const entered = window.prompt('Enter DIRECTOR_WRITE_TOKEN (LAN mode):')
    if (entered && entered.trim()) {
      setWriteToken(entered.trim())
      const tokenInput = el('cfg-write-token')
      if (tokenInput) tokenInput.value = entered.trim()
      res = await send(entered.trim())
    }
  }

  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const msg = data?.message || `HTTP ${res.status}`
    showToast(msg, true)
    throw new Error(msg)
  }
  return data
}

function renderLiveSnapshot(live, health) {
  const flagInfo = formatFlagBadge(live.raceFlag)
  const phaseInfo = formatPhaseBadge(live.sessionPhase)
  const bannerInfo = formatBannerBadge(live.eventBanner)

  const sessionText = [
    live.overlayTexts?.sessionName || live.sessionName || 'No active session',
    formatLapLabel(live.currentLap, live.totalLaps, live.clockRemaining, live.qualifyingPart),
  ].join(' · ')
  el('session-meta').textContent = sessionText

  const modePill = el('pill-mode')
  modePill.textContent = String(live.mode || 'auto').toUpperCase()
  modePill.className = `pill ${live.mode === 'auto' ? 'green' : live.mode === 'paused' ? 'yellow' : 'orange'}`

  const f1Pill = el('pill-f1dash')
  const f1Info = formatF1DashPill(health?.f1Dash, health?.replay, live?.updatedAtMs || Date.now())
  f1Pill.textContent = f1Info.text
  f1Pill.className = f1Info.tone ? `pill ${f1Info.tone}` : 'pill'
  f1Pill.title = f1Info.title

  const loPill = el('pill-liveoverlay')
  const loInfo = formatLiveOverlayPill(health?.liveOverlay)
  loPill.textContent = loInfo.text
  loPill.className = loInfo.tone ? `pill ${loInfo.tone}` : 'pill'
  loPill.title = loInfo.title

  const ttfPill = el('pill-totheflag')
  if (ttfPill) {
    const ttfInfo = formatToTheFlagPill(health?.toTheFlag)
    ttfPill.textContent = ttfInfo.text
    ttfPill.className = ttfInfo.tone ? `pill ${ttfInfo.tone}` : 'pill'
    ttfPill.title = ttfInfo.title
  }

  const banner = el('live-banner')
  banner.className = `live-banner tone-${flagInfo.tone}`
  el('flag-label').textContent = `${flagInfo.symbol} ${flagInfo.label}`

  const phasePill = el('phase-pill')
  phasePill.textContent = phaseInfo.label
  phasePill.className = `pill ${phaseInfo.tone}`

  const trackMapPill = el('trackmap-pill')
  trackMapPill.textContent = live.trackMap === 'OFF' ? 'MAP OFF' : 'MAP ON'
  trackMapPill.className = live.trackMap === 'OFF' ? 'pill' : 'pill accent'

  const aisViewPill = el('ais-view-pill')
  if (aisViewPill) {
    const view = live.asItStandsView || 'OFF'
    aisViewPill.hidden = view === 'OFF'
    aisViewPill.textContent = `STANDINGS: ${view}`
    aisViewPill.className = view === 'WDC' ? 'pill green' : 'pill accent'
  }

  el('lap-pill').textContent = formatLapLabel(
    live.currentLap,
    live.totalLaps,
    live.clockRemaining,
    live.qualifyingPart,
  )
  el('weather-line').textContent = formatWeatherLine(
    live.trackTempC,
    live.airTempC,
    live.rainfall,
    live.windKph,
    live.humidityPct,
    live.overlayTexts?.drsZones || null,
  )

  const rcMetaLine = el('rc-meta-line')
  const rcParts = [
    live.overlayTexts?.gpTitle,
    live.overlayTexts?.circuit,
    live.overlayTexts?.sessionName,
  ].filter(Boolean)
  rcMetaLine.textContent =
    rcParts.length > 0
      ? rcParts.join(' · ')
      : 'Waiting for SessionInfo (GP_TITLE · CIRCUIT · SESSION_NAME)'

  for (const btn of document.querySelectorAll('[data-phase]')) {
    const p = btn.getAttribute('data-phase')
    btn.className = `btn sm${p === live.sessionPhase ? ' active' : ''}`
  }
  const suggestionEl = el('phase-suggestion')
  if (live.suggestedSessionPhase && live.suggestedSessionPhase !== live.sessionPhase) {
    suggestionEl.textContent = `Suggested: ${live.suggestedSessionPhase}`
  } else {
    suggestionEl.textContent = 'Manual phase control'
  }

  for (const btn of document.querySelectorAll('[data-trackmap]')) {
    const v = btn.getAttribute('data-trackmap')
    btn.className = `btn sm${v === live.trackMap ? ' active' : ''}`
  }

  for (const btn of document.querySelectorAll('[data-aisview]')) {
    const v = btn.getAttribute('data-aisview')
    btn.className = `btn sm${v === (live.asItStandsView || 'OFF') ? ' active' : ''}`
  }

  const fastestPill = el('fastest-pill')
  if (live.fastestLap) {
    fastestPill.hidden = false
    fastestPill.textContent = `FL: ${live.fastestLap.driverTla} ${live.fastestLap.lapTime}`
  } else {
    fastestPill.hidden = true
  }

  const alertBox = el('alert-box')
  const isShowing = live.eventBanner && live.eventBanner !== 'OFF'
  alertBox.className = `alert-box${isShowing ? ' showing' : ''}`
  el('alert-queue-count').textContent = `Queue: ${live.alert?.queueLength ?? 0}`
  el('btn-dismiss-banner').hidden = !isShowing
  if (isShowing) {
    el('alert-title').textContent = `EVENT_BANNER · ${bannerInfo.label}`
    el('alert-body').textContent = live.eventDetail || live.alert?.alert?.body || bannerInfo.label
  } else {
    el('alert-title').textContent = 'EVENT_BANNER · OFF'
    el('alert-body').textContent = 'No active Event Banner alert.'
  }

  el('btn-mode-auto').className = `btn${live.mode === 'auto' ? ' primary' : ''}`
  el('btn-mode-pause').className = `btn${live.mode === 'paused' ? ' active' : ''}`

  if (!sliderDragging) {
    el('delay-slider').value = String(live.delaySec ?? 0)
    el('delay-value').textContent = formatDelayLabel(live.delaySec ?? 0)
  }
  el('buffer-meta').textContent = `Buffer: ${health?.bufferSize ?? 0} frames`

  const replayNode = el('replay-progress')
  if (health?.replay?.active) {
    const stateLabel = health.replay.paused ? 'Paused' : `${health.replay.speed}×`
    replayNode.textContent = `${stateLabel} · ${formatReplayProgress(health.replay.currentOffsetMs, health.replay.totalDurationMs)}`
  } else {
    replayNode.textContent = 'Idle'
  }

  renderRecentEvents(Array.isArray(live.recentEvents) ? live.recentEvents : [], live.updatedAtMs)
  renderTopicHealth(live.topicHealth)
  renderAsItStands(live.asItStands)
}

function renderAsItStands(snap) {
  const statusEl = el('ais-status')
  const titleBar = el('ais-title-bar')
  const wdcPre = el('ais-wdc-pre')
  const wccPre = el('ais-wcc-pre')
  if (!statusEl || !titleBar || !wdcPre || !wccPre) return

  statusEl.textContent = formatAsItStandsStatus(snap)
  if (snap && snap.titleText) {
    titleBar.hidden = false
    titleBar.textContent = snap.titleText
  } else {
    titleBar.hidden = true
  }

  wdcPre.textContent = snap && snap.wdcText ? snap.wdcText : 'No standings computed yet.'
  wccPre.textContent = snap && snap.wccText ? snap.wccText : 'No standings computed yet.'
}

function renderRecentEvents(events, nowMs) {
  latestEvents = events
  const list = el('event-list')
  list.replaceChildren()

  if (events.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'muted'
    empty.textContent = 'No events recorded yet.'
    list.appendChild(empty)
    return
  }

  const ordered = [...events].reverse().slice(0, 15)
  for (const item of ordered) {
    const row = document.createElement('div')
    row.className = 'event-row'

    const textCol = document.createElement('div')
    textCol.className = 'event-text'

    const kind = document.createElement('span')
    kind.className = 'event-kind tabular'
    kind.textContent = `${item.title || item.kind} · ${formatRelativeAge(item.receivedAtMs, nowMs)}`

    const msg = document.createElement('span')
    msg.className = 'event-msg'
    msg.textContent = item.body || ''
    msg.title = item.body || ''

    textCol.appendChild(kind)
    textCol.appendChild(msg)

    const syncBtn = document.createElement('button')
    syncBtn.type = 'button'
    syncBtn.className = 'btn sm'
    syncBtn.textContent = 'Sync'
    syncBtn.addEventListener('click', () => {
      void alignToEvent(item.id)
    })

    row.appendChild(textCol)
    row.appendChild(syncBtn)
    list.appendChild(row)
  }
}

function renderTopicHealth(topicHealth) {
  const grid = el('topic-grid')
  const items = summarizeTopicHealth(topicHealth)
  if (items.length === 0) return

  grid.replaceChildren()
  for (const item of items) {
    const pill = document.createElement('span')
    pill.className = `pill ${item.tone}`
    pill.textContent = `${item.topic}: ${item.status}`
    if (item.summary) pill.title = item.summary
    grid.appendChild(pill)
  }
}

function hydrateConfigForm(cfg) {
  el('flt-fastestLap').checked = Boolean(cfg.filters?.fastestLap)
  el('flt-rain').checked = Boolean(cfg.filters?.rain)
  el('flt-drs').checked = Boolean(cfg.filters?.drs)
  el('flt-penalties').checked = Boolean(cfg.filters?.penalties)
  el('flt-investigations').checked = Boolean(cfg.filters?.investigations)
  el('flt-trackLimits').checked = Boolean(cfg.filters?.trackLimits)
  el('flt-pitStops').checked = Boolean(cfg.filters?.pitStops)

  el('cfg-lo-enabled').checked = Boolean(cfg.liveOverlay?.enabled)
  el('cfg-auto-phase').checked = Boolean(cfg.liveOverlay?.autoSessionPhase)
  el('cfg-auto-countdown').checked = Boolean(cfg.liveOverlay?.autoPreraceCountdown)
  el('cfg-ais-enabled').checked = Boolean(cfg.asItStands?.enabled)
  el('cfg-ais-push-title').checked = Boolean(cfg.asItStands?.pushTitleText)
  el('cfg-podium-enabled').checked = cfg.podium?.enabled !== false
  el('cfg-podium-sprint').checked = cfg.podium?.includeSprint !== false

  el('cfg-f1dash-url').value = cfg.f1DashUrl || ''
  el('cfg-lo-url').value = cfg.liveOverlayUrl || ''
  el('cfg-alert-ms').value = String(cfg.alertDisplayMs ?? 8000)
  el('cfg-weather-ms').value = String(cfg.liveOverlay?.weatherMinIntervalMs ?? 30000)
  el('cfg-redtalk-sec').value = String(cfg.liveOverlay?.redFlagTalkDelaySec ?? 30)
  el('cfg-spec-label').value = cfg.liveOverlay?.specLabel9x16 ?? 'SPEC 2027'
  el('cfg-gp-override').value = cfg.liveOverlay?.gpTitleOverride || ''
  el('cfg-circuit-override').value = cfg.liveOverlay?.circuitOverride || ''
  el('cfg-drs-override').value = cfg.liveOverlay?.drsZonesOverride || ''

  el('cfg-phase-group').value = cfg.liveOverlay?.sessionPhaseGroup || 'SESSION_PHASE'
  el('cfg-flag-group').value = cfg.liveOverlay?.raceFlagGroup || 'RACE_FLAG'
  el('cfg-banner-group').value = cfg.liveOverlay?.eventBannerGroup || 'EVENT_BANNER'
  el('cfg-trackmap-group').value = cfg.liveOverlay?.trackMapGroup || 'TRACK_MAP'
  el('cfg-ais-group').value = cfg.liveOverlay?.asItStandsGroup || 'AS_IT_STANDS'
  el('cfg-detail-group').value = cfg.liveOverlay?.eventDetailTextGroup || 'EVENT_DETAIL'

  el('cfg-ttf-url').value = cfg.asItStands?.toTheFlagUrl || 'http://127.0.0.1:3100'
  el('cfg-ais-max-rows').value = String(cfg.asItStands?.maxRows ?? 10)
  el('cfg-ais-wdc-group').value = cfg.asItStands?.wdcTextGroup || 'STANDINGS_WDC_ROWS'
  el('cfg-ais-wcc-group').value = cfg.asItStands?.wccTextGroup || 'STANDINGS_WCC_ROWS'
  el('cfg-ais-wdc-title-group').value = cfg.asItStands?.wdcTitleTextGroup || 'STANDINGS_WDC_TITLE'
  el('cfg-ais-wcc-title-group').value = cfg.asItStands?.wccTitleTextGroup || 'STANDINGS_WCC_TITLE'
  el('ais-tier').value = cfg.asItStands?.tier || 'full'
  el('cfg-write-token').value = getWriteToken()
  configHydrated = true
}

async function alignToEvent(eventId) {
  const res = await postApi('/api/delay', { alignToEventId: eventId })
  showToast(`Delay synced to ${formatDelayLabel(res.delaySec)}`)
  await pollOnce()
}

async function loadFixtures() {
  try {
    const res = await fetch('/api/replay/fixtures')
    if (!res.ok) return
    const data = await res.json()
    const select = el('replay-fixture')
    select.replaceChildren()
    for (const name of data.fixtures || []) {
      const opt = document.createElement('option')
      opt.value = name
      opt.textContent = name
      select.appendChild(opt)
    }
  } catch {
    // ignore
  }
}

async function pollOnce() {
  try {
    const [liveRes, healthRes] = await Promise.all([
      fetch('/api/feed/live'),
      fetch('/api/health'),
    ])
    if (!liveRes.ok || !healthRes.ok) return
    const [live, health] = await Promise.all([liveRes.json(), healthRes.json()])
    renderLiveSnapshot(live, health)
  } catch {
    // keep UI alive across temporary disconnects
  }
}

function bindEvents() {
  el('btn-mode-auto').addEventListener('click', async () => {
    await postApi('/api/override', { mode: 'auto' })
    showToast('Switched to AUTO mode')
    await pollOnce()
  })

  el('btn-mode-pause').addEventListener('click', async () => {
    await postApi('/api/override', { mode: 'paused' })
    showToast('Director PAUSED')
    await pollOnce()
  })

  el('btn-force-clear').addEventListener('click', async () => {
    await postApi('/api/override', { forceClear: true })
    showToast('FORCE CLEAR sent (RACE_FLAG=CLEAR, EVENT_BANNER=OFF)')
    await pollOnce()
  })

  el('btn-dismiss-banner').addEventListener('click', async () => {
    await postApi('/api/override', { dismissBanner: true })
    showToast('Event Banner dismissed')
    await pollOnce()
  })

  el('btn-sync-latest').addEventListener('click', async () => {
    const newest = latestEvents[latestEvents.length - 1]
    if (!newest) {
      showToast('No recent event to sync yet', true)
      return
    }
    await alignToEvent(newest.id)
  })

  const slider = el('delay-slider')
  slider.addEventListener('pointerdown', () => {
    sliderDragging = true
  })
  slider.addEventListener('input', () => {
    el('delay-value').textContent = formatDelayLabel(Number(slider.value))
  })
  slider.addEventListener('change', async () => {
    sliderDragging = false
    const res = await postApi('/api/delay', { delaySec: Number(slider.value) })
    showToast(`Delay set to ${formatDelayLabel(res.delaySec)}`)
    await pollOnce()
  })

  for (const btn of document.querySelectorAll('[data-nudge]')) {
    btn.addEventListener('click', async () => {
      const delta = Number(btn.getAttribute('data-nudge'))
      const res = await postApi('/api/delay', { deltaSec: delta })
      showToast(`Delay: ${formatDelayLabel(res.delaySec)}`)
      await pollOnce()
    })
  }

  for (const btn of document.querySelectorAll('[data-delay]')) {
    btn.addEventListener('click', async () => {
      const delaySec = Number(btn.getAttribute('data-delay'))
      const res = await postApi('/api/delay', { delaySec })
      showToast(`Delay: ${formatDelayLabel(res.delaySec)}`)
      await pollOnce()
    })
  }

  for (const btn of document.querySelectorAll('[data-phase]')) {
    btn.addEventListener('click', async () => {
      const sessionPhase = btn.getAttribute('data-phase')
      await postApi('/api/override', { sessionPhase })
      el('cfg-auto-phase').checked = false
      showToast(`SESSION_PHASE -> ${sessionPhase}`)
      await pollOnce()
    })
  }

  for (const btn of document.querySelectorAll('[data-trackmap]')) {
    btn.addEventListener('click', async () => {
      const trackMap = btn.getAttribute('data-trackmap')
      await postApi('/api/override', { trackMap })
      showToast(`TRACK_MAP -> ${trackMap}`)
      await pollOnce()
    })
  }

  for (const btn of document.querySelectorAll('[data-aisview]')) {
    btn.addEventListener('click', async () => {
      const asItStandsView = btn.getAttribute('data-aisview')
      await postApi('/api/override', { asItStandsView })
      showToast(`AS_IT_STANDS -> ${asItStandsView}`)
      await pollOnce()
    })
  }

  for (const btn of document.querySelectorAll('[data-flag]')) {
    btn.addEventListener('click', async () => {
      const flag = btn.getAttribute('data-flag')
      await postApi('/api/override', { mode: 'manual', forcedFlag: flag })
      showToast(`Manual RACE_FLAG -> ${flag}`)
      await pollOnce()
    })
  }

  el('btn-send-banner').addEventListener('click', async () => {
    const banner = el('manual-banner-type').value
    const detailInput = el('manual-banner-detail')
    const detail = detailInput.value.trim() || banner
    await postApi('/api/override', { triggerBanner: { banner, detail } })
    showToast(`EVENT_BANNER -> ${banner}`)
    await pollOnce()
  })

  el('btn-replay-start').addEventListener('click', async () => {
    const fixture = el('replay-fixture').value
    const speed = Number(el('replay-speed').value || 5)
    if (!fixture) {
      showToast('No fixture selected', true)
      return
    }
    await postApi('/api/replay/control', { action: 'start', fixture, speed })
    showToast(`Replay started (${fixture} @ ${speed}×)`)
    await pollOnce()
  })

  el('btn-replay-pause').addEventListener('click', async () => {
    await postApi('/api/replay/control', { action: 'pause' })
    showToast('Replay paused')
    await pollOnce()
  })

  el('btn-replay-resume').addEventListener('click', async () => {
    await postApi('/api/replay/control', { action: 'resume' })
    showToast('Replay resumed')
    await pollOnce()
  })

  el('btn-replay-stop').addEventListener('click', async () => {
    await postApi('/api/replay/control', { action: 'stop' })
    showToast('Replay stopped')
    await pollOnce()
  })

  el('replay-speed').addEventListener('change', async () => {
    const speed = Number(el('replay-speed').value || 5)
    try {
      await postApi('/api/replay/control', { action: 'speed', speed })
    } catch {
      // ignore if replay not active
    }
  })

  el('ais-tier').addEventListener('change', async () => {
    const tier = el('ais-tier').value
    const res = await postApi('/api/config', { asItStands: { tier } })
    hydrateConfigForm(res.config)
    await postApi('/api/as-it-stands/refresh', {})
    showToast(`Race tier set to ${tier}`)
    await pollOnce()
  })

  el('btn-ais-refresh').addEventListener('click', async () => {
    const res = await postApi('/api/as-it-stands/refresh', {})
    if (res.asItStands) {
      showToast('Live standings refreshed & pushed')
    } else {
      showToast('to-the-flag unreachable or disabled', true)
    }
    await pollOnce()
  })

  el('btn-reconnect-all')?.addEventListener('click', async () => {
    const btn = el('btn-reconnect-all')
    if (btn) btn.disabled = true
    try {
      await postApi('/api/reconnect', { target: 'all' })
      showToast('Reconnecting all services…')
      await pollOnce()
    } finally {
      if (btn) btn.disabled = false
    }
  })

  el('btn-ais-clear').addEventListener('click', async () => {
    await postApi('/api/as-it-stands/clear', {})
    showToast('Cleared live state in to-the-flag')
    await pollOnce()
  })

  el('btn-save-config').addEventListener('click', async () => {
    const tokenVal = el('cfg-write-token').value.trim()
    setWriteToken(tokenVal)

    const patch = {
      f1DashUrl: el('cfg-f1dash-url').value.trim(),
      liveOverlayUrl: el('cfg-lo-url').value.trim(),
      alertDisplayMs: Number(el('cfg-alert-ms').value || 8000),
      filters: {
        fastestLap: el('flt-fastestLap').checked,
        rain: el('flt-rain').checked,
        drs: el('flt-drs').checked,
        penalties: el('flt-penalties').checked,
        investigations: el('flt-investigations').checked,
        trackLimits: el('flt-trackLimits').checked,
        pitStops: el('flt-pitStops').checked,
      },
      liveOverlay: {
        enabled: el('cfg-lo-enabled').checked,
        autoSessionPhase: el('cfg-auto-phase').checked,
        autoPreraceCountdown: el('cfg-auto-countdown').checked,
        weatherMinIntervalMs: Number(el('cfg-weather-ms').value || 30000),
        redFlagTalkDelaySec: Number(el('cfg-redtalk-sec').value || 30),
        specLabel9x16: el('cfg-spec-label').value.trim(),
        gpTitleOverride: el('cfg-gp-override').value.trim(),
        circuitOverride: el('cfg-circuit-override').value.trim(),
        drsZonesOverride: el('cfg-drs-override').value.trim(),
        sessionPhaseGroup: el('cfg-phase-group').value.trim(),
        raceFlagGroup: el('cfg-flag-group').value.trim(),
        eventBannerGroup: el('cfg-banner-group').value.trim(),
        trackMapGroup: el('cfg-trackmap-group').value.trim(),
        asItStandsGroup: el('cfg-ais-group').value.trim(),
        eventDetailTextGroup: el('cfg-detail-group').value.trim(),
      },
      asItStands: {
        enabled: el('cfg-ais-enabled').checked,
        toTheFlagUrl: el('cfg-ttf-url').value.trim(),
        tier: el('ais-tier').value,
        maxRows: Number(el('cfg-ais-max-rows').value || 10),
        wdcTextGroup: el('cfg-ais-wdc-group').value.trim(),
        wccTextGroup: el('cfg-ais-wcc-group').value.trim(),
        wdcTitleTextGroup: el('cfg-ais-wdc-title-group').value.trim(),
        wccTitleTextGroup: el('cfg-ais-wcc-title-group').value.trim(),
        pushTitleText: el('cfg-ais-push-title').checked,
      },
      podium: {
        enabled: el('cfg-podium-enabled').checked,
        includeSprint: el('cfg-podium-sprint').checked,
      },
    }
    const res = await postApi('/api/config', patch)
    hydrateConfigForm(res.config)
    await postApi('/api/reconnect', { target: 'all' })
    showToast('Settings saved & reconnecting')
    await pollOnce()
  })
}

async function bootstrap() {
  bindEvents()
  await loadFixtures()
  try {
    const cfgRes = await fetch('/api/config')
    if (cfgRes.ok) {
      hydrateConfigForm(await cfgRes.json())
    }
  } catch {
    // ignore
  }
  await pollOnce()
  setInterval(() => {
    void pollOnce()
  }, POLL_MS)
  if (!configHydrated) {
    el('cfg-write-token').value = getWriteToken()
  }
}

void bootstrap()
