import { useSyncExternalStore } from 'react'

const KEY = 'pirig.childFleet.inset'
const DEFAULT = 20
// One gutter narrows the whole reading column, so the floor has to stay at
// least as wide as the grab strip that rides on top of it.
const MIN = 16
const MAX = 240

const clamp = (value: number): number => Math.max(MIN, Math.min(MAX, Math.round(value)))

function load(): number {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULT
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return clamp(parsed)
    // Earlier builds stored each side separately; the pair now moves as one.
    if (parsed && typeof parsed === 'object') {
      const pair = parsed as { left?: unknown; right?: unknown }
      const left = typeof pair.left === 'number' ? pair.left : DEFAULT
      const right = typeof pair.right === 'number' ? pair.right : DEFAULT
      return clamp((left + right) / 2)
    }
  } catch { /* storage is optional */ }
  return DEFAULT
}

let inset = load()
const listeners = new Set<() => void>()

function paint(): void {
  try { document.documentElement.style.setProperty('--fleet-inset', `${inset}px`) } catch { /* no document */ }
}

function commit(value: number): void {
  const next = clamp(value)
  if (next === inset) return
  inset = next
  try { localStorage.setItem(KEY, JSON.stringify(inset)) } catch { /* storage is optional */ }
  paint()
  for (const listener of listeners) listener()
}

export const FLEET_INSET_DEFAULT = DEFAULT
export const FLEET_INSET_MIN = MIN
export const FLEET_INSET_MAX = MAX

export function setFleetInset(value: number): void { commit(value) }
export function resetFleetInset(): void { commit(DEFAULT) }

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  paint()
  return () => { listeners.delete(listener) }
}

/** The single shared gutter that the conversation column is narrowed by. */
export function useFleetInset(): number {
  return useSyncExternalStore(subscribe, () => inset, () => inset)
}
