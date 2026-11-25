import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { applyReplayFrame, deepClone, mergeF1State } from '../engine/merger.ts'

function loadJsonl(relPath) {
  const fullPath = resolve(process.cwd(), relPath)
  const raw = readFileSync(fullPath, 'utf-8').trim()
  return raw.split(/\r?\n/).map((line) => JSON.parse(line))
}

describe('engine/merger: deepClone', () => {
  test('clones primitives, dates, regexps, nested objects, and sparse arrays without aliasing', () => {
    expect(deepClone(null)).toBeNull()
    expect(deepClone(undefined)).toBeUndefined()
    expect(deepClone(42)).toBe(42)
    expect(deepClone('F1')).toBe('F1')

    const d = new Date('2026-08-23T13:00:00Z')
    const dClone = deepClone(d)
    expect(dClone).toBeInstanceOf(Date)
    expect(dClone.getTime()).toBe(d.getTime())
    dClone.setUTCFullYear(2027)
    expect(d.getUTCFullYear()).toBe(2026)

    const sparse = []
    sparse[2] = { nested: [1, 2] }
    const sparseClone = deepClone(sparse)
    expect(sparseClone.length).toBe(3)
    expect(0 in sparseClone).toBe(false)
    expect(sparseClone[2]).toEqual({ nested: [1, 2] })
    sparseClone[2].nested.push(3)
    expect(sparse[2].nested).toEqual([1, 2])
  })
})

describe('engine/merger: mergeF1State', () => {
  test('never mutates target or patch and breaks all nested object aliasing', () => {
    const target = {
      TrackStatus: { Status: '1', Message: 'AllClear' },
      DriverList: {
        '1': { RacingNumber: '1', Tla: 'NOR', Team: { Name: 'McLaren' } },
      },
      TimingData: {
        Lines: {
          '1': {
            RacingNumber: '1',
            LastLapTime: { Value: '1:12.345', OverallFastest: false },
            BestLapTime: { Value: '1:12.000' },
          },
        },
      },
    }
    const patch = {
      TimingData: {
        Lines: {
          '1': {
            LastLapTime: { OverallFastest: true },
          },
        },
      },
    }

    const merged = mergeF1State(target, patch)

    expect(merged.TimingData.Lines['1'].LastLapTime).toEqual({
      Value: '1:12.345',
      OverallFastest: true,
    })
    expect(merged.TimingData.Lines['1'].BestLapTime).toEqual({ Value: '1:12.000' })
    expect(target.TimingData.Lines['1'].LastLapTime.OverallFastest).toBe(false)

    // Mutating untouched branches on merged must not affect target (DelayBuffer isolation)
    merged.DriverList['1'].Team.Name = 'Mutated'
    merged.TrackStatus.Status = '5'
    expect(target.DriverList['1'].Team.Name).toBe('McLaren')
    expect(target.TrackStatus.Status).toBe('1')

    // Mutating patch nested object must not affect merged
    patch.TimingData.Lines['1'].LastLapTime.OverallFastest = false
    expect(merged.TimingData.Lines['1'].LastLapTime.OverallFastest).toBe(true)
  })

  test('ignores undefined values in patch and allows explicit null overwrites', () => {
    const target = {
      TrackStatus: { Status: '2', Message: 'Yellow' },
      SessionInfo: { Name: 'Race', Path: '2026/' },
      Extra: { a: 1 },
    }
    const patch = {
      TrackStatus: { Status: undefined, Message: 'AllClear' },
      SessionInfo: null,
      NewSkipped: undefined,
    }

    const merged = mergeF1State(target, patch)
    expect(merged.TrackStatus).toEqual({ Status: '2', Message: 'AllClear' })
    expect(merged.SessionInfo).toBeNull()
    expect(Object.prototype.hasOwnProperty.call(merged, 'NewSkipped')).toBe(false)
    expect(merged.Extra).toEqual({ a: 1 })
  })

  test('guards prototype-pollution keys (__proto__, constructor, prototype)', () => {
    const target = { safe: { value: 1 } }
    const maliciousPatch = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"polluted":true},"prototype":{"polluted":true},"safe":{"__proto__":{"nestedPolluted":true},"value":2}}',
    )

    const merged = mergeF1State(target, maliciousPatch)

    expect(merged.safe).toEqual({ value: 2 })
    expect(({}).polluted).toBeUndefined()
    expect(({}).nestedPolluted).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(merged, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(merged, 'prototype')).toBe(false)
  })

  test('supports SignalR / F1 Dash array-index merging and sparse patches', () => {
    const state0 = {
      RaceControlMessages: { Messages: [] },
    }

    // Empty object patch on array keeps cloned array
    const state1 = mergeF1State(state0, { RaceControlMessages: { Messages: {} } })
    expect(Array.isArray(state1.RaceControlMessages.Messages)).toBe(true)
    expect(state1.RaceControlMessages.Messages).toEqual([])
    expect(state1.RaceControlMessages.Messages).not.toBe(state0.RaceControlMessages.Messages)

    // Numeric index additions (including sparse)
    const state2 = mergeF1State(state1, {
      RaceControlMessages: {
        Messages: {
          '0': { Utc: '2026-08-23T12:12:06Z', Lap: 1, Message: 'MSG 0' },
          '2': { Utc: '2026-08-23T12:14:00Z', Lap: 1, Message: 'MSG 2' },
        },
      },
    })
    expect(Array.isArray(state2.RaceControlMessages.Messages)).toBe(true)
    expect(state2.RaceControlMessages.Messages.length).toBe(3)
    expect(state2.RaceControlMessages.Messages[0].Message).toBe('MSG 0')
    expect(state2.RaceControlMessages.Messages[2].Message).toBe('MSG 2')

    // Partial update on existing index 0 and filling index 1
    const state3 = mergeF1State(state2, {
      RaceControlMessages: {
        Messages: {
          '0': { Lap: 2 },
          '1': { Utc: '2026-08-23T12:13:00Z', Lap: 1, Message: 'MSG 1' },
        },
      },
    })
    expect(state3.RaceControlMessages.Messages[0]).toEqual({
      Utc: '2026-08-23T12:12:06Z',
      Lap: 2,
      Message: 'MSG 0',
    })
    expect(state3.RaceControlMessages.Messages[1].Message).toBe('MSG 1')
    expect(state3.RaceControlMessages.Messages[2].Message).toBe('MSG 2')

    // Prior snapshot state2 remains unchanged
    expect(state2.RaceControlMessages.Messages[0].Lap).toBe(1)
    expect(1 in state2.RaceControlMessages.Messages).toBe(false)
  })

  test('replaces array targets when patch value is an array (e.g., TopThree.Lines)', () => {
    const target = {
      TopThree: {
        Withheld: false,
        Lines: [
          { Position: '1', Tla: 'NOR' },
          { Position: '2', Tla: 'RUS' },
          { Position: '3', Tla: 'ANT' },
        ],
      },
    }
    const nextLines = [
      { Position: '1', Tla: 'VER' },
      { Position: '2', Tla: 'NOR' },
    ]
    const merged = mergeF1State(target, { TopThree: { Lines: nextLines } })

    expect(merged.TopThree.Withheld).toBe(false)
    expect(merged.TopThree.Lines).toEqual(nextLines)
    expect(merged.TopThree.Lines).not.toBe(nextLines)
    nextLines[0].Tla = 'CHANGED'
    expect(merged.TopThree.Lines[0].Tla).toBe('VER')
  })

  test('handles non-numeric object patch over array target safely', () => {
    const target = { Items: ['a', 'b'] }
    const merged = mergeF1State(target, { Items: { Withheld: true } })
    expect(merged.Items).toEqual({ Withheld: true })
  })
})

describe('engine/merger: applyReplayFrame & 2026 fixture replay', () => {
  test('initial event resets state and update event merges cleanly', () => {
    const s1 = applyReplayFrame(
      { stale: true },
      {
        offsetMs: 0,
        event: 'initial',
        data: { TrackStatus: { Status: '1', Message: 'AllClear' }, RaceControlMessages: { Messages: [] } },
      },
    )
    expect(s1.stale).toBeUndefined()
    expect(s1.TrackStatus).toEqual({ Status: '1', Message: 'AllClear' })

    const s2 = applyReplayFrame(s1, {
      offsetMs: 5000,
      event: 'update',
      data: {
        TrackStatus: { Status: '2', Message: 'Yellow' },
        RaceControlMessages: { Messages: { '0': { Message: 'YELLOW', Flag: 'YELLOW' } } },
      },
    })
    expect(s1.TrackStatus).toEqual({ Status: '1', Message: 'AllClear' })
    expect(s1.RaceControlMessages.Messages).toEqual([])
    expect(s2.TrackStatus).toEqual({ Status: '2', Message: 'Yellow' })
    expect(s2.RaceControlMessages.Messages).toEqual([{ Message: 'YELLOW', Flag: 'YELLOW' }])
  })

  test('replays zandvoort-2026-race.jsonl producing complete RaceControlMessages.Messages and DriverList', () => {
    const frames = loadJsonl('tests/fixtures/zandvoort-2026-race.jsonl')
    let state = {}
    const snapshots = []

    for (const frame of frames) {
      state = applyReplayFrame(state, frame)
      if (snapshots.length < 5) {
        snapshots.push(state)
      }
    }

    expect(state.SessionInfo.Type).toBe('Race')
    expect(Object.keys(state.DriverList).length).toBeGreaterThanOrEqual(20)
    expect(Array.isArray(state.RaceControlMessages.Messages)).toBe(true)
    expect(state.RaceControlMessages.Messages.length).toBe(333)
    expect(state.RaceControlMessages.Messages[0].Message).toBe('AWNINGS MAY BE USED')
    expect(state.RaceControlMessages.Messages[332]).toBeDefined()

    // Verify early buffered snapshot stayed isolated from subsequent 745 merges
    expect(snapshots[0].RaceControlMessages.Messages).toEqual([])
  })

  test('replays interlagos-2026-quali.jsonl producing complete RaceControlMessages.Messages and DriverList', () => {
    const frames = loadJsonl('tests/fixtures/interlagos-2026-quali.jsonl')
    let state = {}

    for (const frame of frames) {
      state = applyReplayFrame(state, frame)
    }

    expect(state.SessionInfo.Type).toBe('Qualifying')
    expect(Object.keys(state.DriverList).length).toBeGreaterThanOrEqual(20)
    expect(Array.isArray(state.RaceControlMessages.Messages)).toBe(true)
    expect(state.RaceControlMessages.Messages.length).toBe(96)
    expect(state.RaceControlMessages.Messages[0].Flag).toBe('YELLOW')
    expect(state.RaceControlMessages.Messages[95]).toBeDefined()
  })
})
