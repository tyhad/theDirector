#!/usr/bin/env bun
/**
 * Dry-run synthetic race script for testing theDirector + LiveOverlay
 * Tyhad Watchalong 2027 (V2.4.1).
 *
 * Usage:
 *   bun run dummy-race
 *   bun run dummy-race -- --url http://127.0.0.1:3200 --step-ms 3500 --loop
 */

function parseArgs(argv) {
  const opts = {
    url: process.env.DIRECTOR_URL || 'http://127.0.0.1:3200',
    token: process.env.DIRECTOR_WRITE_TOKEN || '',
    stepMs: 3500,
    loop: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i]
    } else if (arg === '--token' && argv[i + 1]) {
      opts.token = argv[++i]
    } else if (arg === '--step-ms' && argv[i + 1]) {
      const n = Number(argv[++i])
      if (Number.isFinite(n) && n >= 200) opts.stepMs = n
    } else if (arg === '--loop') {
      opts.loop = true
    }
  }
  return opts
}

function buildSteps(runId) {
  const iso = (secOffset) => new Date(Date.now() + secOffset * 1000).toISOString()
  return [
    {
      label: '1. Initial Australian GP Race + Weather + 2027 Grid',
      event: 'initial',
      data: {
        SessionInfo: {
          Type: 'Race',
          Name: 'Race',
          StartDate: iso(300),
          GmtOffset: '+00:00',
          Meeting: {
            Name: 'Australian Grand Prix',
            Location: 'Melbourne',
            Circuit: { ShortName: 'Albert Park' },
          },
        },
        SessionStatus: { Status: 'Inactive' },
        TrackStatus: { Status: '1', Message: 'AllClear' },
        LapCount: { CurrentLap: 0, TotalLaps: 58 },
        WeatherData: { AirTemp: '23.1', TrackTemp: '37.4', WindSpeed: '3.1', Humidity: '48', Rainfall: '0' },
        DriverList: {
          '1': { RacingNumber: '1', Tla: 'NOR', TeamName: 'McLaren', TeamColour: 'FF8000' },
          '3': { RacingNumber: '3', Tla: 'VER', TeamName: 'Red Bull Racing', TeamColour: '3671C6' },
          '12': { RacingNumber: '12', Tla: 'ANT', TeamName: 'Mercedes', TeamColour: '27F4D2' },
          '16': { RacingNumber: '16', Tla: 'LEC', TeamName: 'Ferrari', TeamColour: 'E8002D' },
          '44': { RacingNumber: '44', Tla: 'HAM', TeamName: 'Ferrari', TeamColour: 'E8002D' },
        },
        RaceControlMessages: { Messages: [] },
        TimingData: { Lines: {}, Withheld: false },
      },
    },
    {
      label: '2. Race Started / Lap 1',
      event: 'update',
      data: {
        SessionStatus: { Status: 'Started' },
        LapCount: { CurrentLap: 1, TotalLaps: 58 },
      },
    },
    {
      label: '3. DRS Enabled (4 ACTIVE)',
      event: 'update',
      data: {
        LapCount: { CurrentLap: 2, TotalLaps: 58 },
        RaceControlMessages: {
          Messages: {
            [`${runId}_1`]: {
              Utc: iso(1),
              Lap: 2,
              Category: 'Other',
              Message: 'DRS ENABLED',
            },
          },
        },
      },
    },
    {
      label: '4. Lap 4 Fastest Lap (EVENT_BANNER: FASTEST LAP)',
      event: 'update',
      data: {
        LapCount: { CurrentLap: 4, TotalLaps: 58 },
        TimingData: {
          Lines: {
            '3': {
              RacingNumber: '3',
              NumberOfLaps: 4,
              LastLapTime: { Value: '1:18.412', OverallFastest: true },
            },
          },
        },
      },
    },
    {
      label: '5. Yellow Flag (RACE_FLAG: YELLOW)',
      event: 'update',
      data: {
        TrackStatus: { Status: '2', Message: 'Yellow' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_2`]: {
              Utc: iso(2),
              Lap: 5,
              Category: 'Flag',
              Flag: 'YELLOW',
              Scope: 'Sector',
              Sector: 2,
              Message: 'YELLOW IN TRACK SECTOR 2',
            },
          },
        },
      },
    },
    {
      label: '6. VSC Deployed (RACE_FLAG: VSC)',
      event: 'update',
      data: {
        TrackStatus: { Status: '6', Message: 'VSCDeployed' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_3`]: {
              Utc: iso(3),
              Lap: 6,
              Category: 'SafetyCar',
              Message: 'VSC DEPLOYED',
            },
          },
        },
      },
    },
    {
      label: '7. Safety Car Deployed (RACE_FLAG: SC)',
      event: 'update',
      data: {
        TrackStatus: { Status: '4', Message: 'SCDeployed' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_4`]: {
              Utc: iso(4),
              Lap: 7,
              Category: 'SafetyCar',
              Message: 'SAFETY CAR DEPLOYED',
            },
          },
        },
      },
    },
    {
      label: '8. Stewards Penalty +5s (EVENT_BANNER: PENALTY)',
      event: 'update',
      data: {
        RaceControlMessages: {
          Messages: {
            [`${runId}_5`]: {
              Utc: iso(5),
              Lap: 8,
              Category: 'Other',
              Message: 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 44 (HAM) - TRACK LIMITS',
            },
          },
        },
      },
    },
    {
      label: '9. Under Investigation (EVENT_BANNER: INVESTIGATION)',
      event: 'update',
      data: {
        RaceControlMessages: {
          Messages: {
            [`${runId}_6`]: {
              Utc: iso(6),
              Lap: 9,
              Category: 'Other',
              Message: 'FIA STEWARDS: TURN 1 INCIDENT INVOLVING CAR 16 (LEC) UNDER INVESTIGATION',
            },
          },
        },
      },
    },
    {
      label: '10. Track Clear Restart (RACE_FLAG: CLEAR)',
      event: 'update',
      data: {
        TrackStatus: { Status: '1', Message: 'AllClear' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_7`]: {
              Utc: iso(7),
              Lap: 11,
              Category: 'Flag',
              Flag: 'CLEAR',
              Scope: 'Track',
              Message: 'TRACK CLEAR',
            },
          },
        },
      },
    },
    {
      label: '11. Rain Detected (WEATHER Banner + WET // RAIN)',
      event: 'update',
      data: {
        WeatherData: { AirTemp: '20.4', TrackTemp: '26.8', WindSpeed: '4.7', Humidity: '82', Rainfall: '1' },
      },
    },
    {
      label: '12. Red Flag (RACE_FLAG: RED)',
      event: 'update',
      data: {
        TrackStatus: { Status: '5', Message: 'Red' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_8`]: {
              Utc: iso(8),
              Lap: 14,
              Category: 'Flag',
              Flag: 'RED',
              Scope: 'Track',
              Message: 'RED FLAG',
            },
          },
        },
      },
    },
    {
      label: '13. Chequered Flag (RACE_FLAG: CHEQUERED)',
      event: 'update',
      data: {
        TrackStatus: { Status: '1', Message: 'AllClear' },
        SessionStatus: { Status: 'Finished' },
        LapCount: { CurrentLap: 58, TotalLaps: 58 },
        RaceControlMessages: {
          Messages: {
            [`${runId}_9`]: {
              Utc: iso(9),
              Lap: 58,
              Category: 'Flag',
              Flag: 'CHEQUERED',
              Scope: 'Track',
              Message: 'CHEQUERED FLAG',
            },
          },
        },
      },
    },
  ]
}

async function runOnce(opts, runIndex) {
  const baseUrl = opts.url.replace(/\/+$/, '')
  const headers = { 'Content-Type': 'application/json' }
  if (opts.token) {
    headers['X-Secret-Token'] = opts.token
  }

  const steps = buildSteps(`run${runIndex}`)
  for (const step of steps) {
    console.log(`[dummy-race] ${step.label}`)
    const res = await fetch(`${baseUrl}/api/dev/inject`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event: step.event,
        data: step.data,
        bypassDelay: true,
      }),
    })
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`HTTP ${res.status}: ${body}`)
    }
    const json = await res.json()
    const snap = json.snapshot
    console.log(
      `   -> PHASE=${snap.sessionPhase} | FLAG=${snap.raceFlag} | BANNER=${snap.eventBanner}${snap.eventDetail ? ` (${snap.eventDetail})` : ''} | WEATHER=${snap.overlayTexts?.rainRisk ?? '—'}`,
    )
    await Bun.sleep(opts.stepMs)
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  let runIndex = 1
  do {
    await runOnce(opts, runIndex++)
  } while (opts.loop)
  console.log('[dummy-race] Done.')
}

if (import.meta.main) {
  await main()
}
