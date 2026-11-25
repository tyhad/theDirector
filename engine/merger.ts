import type { ReplayFrameLine } from './types.ts'

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const NUMERIC_KEY_RE = /^\d+$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  if (value instanceof Date || value instanceof RegExp) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Pure deep clone for F1 state snapshots and patches.
 * Guards prototype-pollution keys and preserves array structures.
 */
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as T
  }
  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags) as T
  }
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length)
    for (let i = 0; i < value.length; i++) {
      if (i in value) {
        out[i] = deepClone(value[i])
      }
    }
    return out as T
  }

  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue
    }
    out[key] = deepClone(record[key])
  }
  return out as T
}

function mergePlainObject(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}

  for (const key of Object.keys(target)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue
    }
    const hasPatch = Object.prototype.hasOwnProperty.call(patch, key)
    if (!hasPatch || patch[key] === undefined) {
      out[key] = deepClone(target[key])
    }
  }

  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue
    }
    const patchValue = patch[key]
    if (patchValue === undefined) {
      continue
    }
    const targetValue = Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined
    out[key] = mergeValue(targetValue, patchValue)
  }

  return out
}

function mergeValue(target: unknown, patch: unknown): unknown {
  if (patch === undefined) {
    return deepClone(target)
  }
  if (patch === null || typeof patch !== 'object') {
    return patch
  }
  if (Array.isArray(patch)) {
    return deepClone(patch)
  }
  if (patch instanceof Date || patch instanceof RegExp) {
    return deepClone(patch)
  }
  if (!isPlainObject(patch)) {
    return deepClone(patch)
  }

  if (Array.isArray(target)) {
    const patchKeys = Object.keys(patch).filter((key) => !FORBIDDEN_KEYS.has(key))
    if (patchKeys.length === 0) {
      return deepClone(target)
    }

    const allNumeric = patchKeys.every((key) => NUMERIC_KEY_RE.test(key))
    if (allNumeric) {
      const out = deepClone(target)
      for (const key of patchKeys) {
        const patchValue = patch[key]
        if (patchValue === undefined) {
          continue
        }
        const index = Number(key)
        const existing = index in out ? out[index] : undefined
        out[index] = mergeValue(existing, patchValue)
      }
      return out
    }

    // Non-numeric object patch over an existing array: replace safely as plain object.
    return mergePlainObject({}, patch)
  }

  if (isPlainObject(target)) {
    return mergePlainObject(target, patch)
  }

  return mergePlainObject({}, patch)
}

/**
 * Pure immutable deep merge tailored for F1 Dash / SignalR patches.
 * - Never mutates `target` or `patch`.
 * - Returns unaliased nested structures so buffered snapshots stay isolated.
 * - Supports SignalR sparse numeric-key object patches onto array targets.
 */
export function mergeF1State<T extends Record<string, unknown>>(
  target: T,
  patch: Record<string, unknown>,
): T {
  const base = isPlainObject(target) ? target : {}
  if (!isPlainObject(patch)) {
    return deepClone(base) as T
  }
  return mergePlainObject(base, patch) as T
}

/**
 * Applies a replay JSONL frame (`initial` or `update`) immutably.
 */
export function applyReplayFrame(
  state: Record<string, unknown>,
  frame: ReplayFrameLine,
): Record<string, unknown> {
  if (frame.event === 'initial') {
    return mergeF1State({}, frame.data)
  }
  return mergeF1State(state, frame.data)
}
