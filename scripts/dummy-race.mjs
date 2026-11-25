#!/usr/bin/env bun
/**
 * Dry-run synthetic race script for testing theDirector + LiveOverlay F1_Portrait_2.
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
      label: '1. Initial Race Session + 2026 Drivers',
      event: 'initial',
      data: {
        SessionInfo: { Type: 'Race', Name: 'Dummy Grand Prix' },
        SessionStatus: { Status: 'Inactive' },
        TrackStatus: { Status: '1', Message: 'AllClear' },
        LapCount: { CurrentLap: 0, TotalLaps: 57 },
        WeatherData: { AirTemp: '24.5', TrackTemp: '36.2', Rainfall: '0' },
        DriverList: {
          '1': { RacingNumber: '1', Tla: 'NOR', TeamName: 'McLaren', TeamColour: 'FF8000' },
          '3': { RacingNumber: '3', Tla: 'VER', TeamName: 'Red Bull Racing', TeamColour: '3671C6' },
          '12': { RacingNumber: '12', Tla: 'ANT', TeamName: 'Mercedes', TeamColour: '27F4D2' },
          '14': { RacingNumber: '14', Tla: 'ALO', TeamName: 'Aston Martin', TeamColour: '229971' },
          '16': { RacingNumber: '16', Tla: 'LEC', TeamName: 'Ferrari', TeamColour: 'E8002D' },
          '44': { RacingNumber: '44', Tla: 'HAM', TeamName: 'Ferrari', TeamColour: 'E8002D' },
        },
        RaceControlMessages: { Messages: [] },
        TimingData: { Lines: {}, Withheld: false },
      },
    },
    {
      label: '2. Formation Lap (LIGHT: FORMATION LAP)',
      event: 'update',
      data: {
        RaceControlMessages: {
          Messages: {
            [`${runId}_1`]: {
              Utc: iso(1),
              Lap: 0,
              Category: 'Other',
              Message: 'FORMATION LAP STARTED',
            },
          },
        },
      },
    },
    {
      label: '3. Race Started / Lap 1 (LIGHT: OFF)',
      event: 'update',
      data: {
        SessionStatus: { Status: 'Started' },
        LapCount: { CurrentLap: 1, TotalLaps: 57 },
      },
    },
    {
      label: '4. Lap 4 Fastest Lap (ANT 1:21.345)',
      event: 'update',
      data: {
        LapCount: { CurrentLap: 4, TotalLaps: 57 },
        TimingData: {
          Lines: {
            '12': {
              RacingNumber: '12',
              NumberOfLaps: 4,
              LastLapTime: { Value: '1:21.345', OverallFastest: true },
            },
          },
        },
      },
    },
    {
      label: '5. Yellow Flag (FLAG: YELLOW)',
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
      label: '6. Double Yellow (FLAG: doubleYELLOW)',
      event: 'update',
      data: {
        TrackStatus: { Status: '2', Message: 'Yellow' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_3`]: {
              Utc: iso(3),
              Lap: 5,
              Category: 'Flag',
              Flag: 'DOUBLE YELLOW',
              Scope: 'Sector',
              Sector: 2,
              Message: 'DOUBLE YELLOW IN TRACK SECTOR 2',
            },
          },
        },
      },
    },
    {
      label: '7. Safety Car Deployed (FLAG: SC)',
      event: 'update',
      data: {
        TrackStatus: { Status: '4', Message: 'SCDeployed' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_4`]: {
              Utc: iso(4),
              Lap: 6,
              Category: 'SafetyCar',
              Message: 'SAFETY CAR DEPLOYED',
            },
          },
        },
      },
    },
    {
      label: '8. FIA Penalty +5s (VER -> MID MARQUEE)',
      event: 'update',
      data: {
        RaceControlMessages: {
          Messages: {
            [`${runId}_5`]: {
              Utc: iso(5),
              Lap: 7,
              Category: 'Other',
              Message: 'FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 3 (VER) - LEAVING THE TRACK',
            },
          },
        },
      },
    },
    {
      label: '9. Track Clear Restart (FLAG: GREEN -> auto NONE)',
      event: 'update',
      data: {
        TrackStatus: { Status: '1', Message: 'AllClear' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_6`]: {
              Utc: iso(6),
              Lap: 9,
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
      label: '10. Rain Detected (RAIN ALERT)',
      event: 'update',
      data: {
        WeatherData: { AirTemp: '21.0', TrackTemp: '27.4', Rainfall: '1' },
      },
    },
    {
      label: '11. Red Flag (FLAG: RED)',
      event: 'update',
      data: {
        TrackStatus: { Status: '5', Message: 'Red' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_7`]: {
              Utc: iso(7),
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
      label: '12. Chequered Flag (FLAG: Chequered Flag)',
      event: 'update',
      data: {
        TrackStatus: { Status: '1', Message: 'AllClear' },
        SessionStatus: { Status: 'Finished' },
        RaceControlMessages: {
          Messages: {
            [`${runId}_8`]: {
              Utc: iso(8),
              Lap: 57,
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
      `   -> FLAG=${snap.liveOverlayFlag} | LIGHT=${snap.liveOverlayLight} | ALERT=${snap.alert.state}${snap.alert.alert ? ` (${snap.alert.alert.marqueeText})` : ''}`,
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
