import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PiSubagentMode } from '../../src/types/api'

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/**
 * Merges the PiRig subagent policy into Pi's settings file, preserving every
 * other key. `delegate` is the one built-in that otherwise appends Pi's full
 * base prompt: economy replaces it, full keeps it, and disabled turns every
 * built-in agent off. The model key is pinned through `defaultModel` and
 * `modelScope` so a child cannot silently pick a more expensive model. The
 * write goes through a temporary file so a crash cannot truncate settings.
 */
export function writePiSubagentSettings(agentDir: string, mode: PiSubagentMode, subagentModel = ''): void {
  const file = join(agentDir, 'settings.json')
  let settings: Record<string, unknown> = {}
  try {
    settings = record(JSON.parse(readFileSync(file, 'utf8')))
  } catch { /* missing or malformed: start from an empty document */ }

  const subagents = { ...record(settings.subagents) }
  const overrides = { ...record(subagents.agentOverrides) }
  const delegate = { ...record(overrides.delegate) }

  if (mode === 'disabled') {
    subagents.disableBuiltins = true
    delegate.disabled = true
  } else {
    subagents.disableBuiltins = false
    delete delegate.disabled
    delegate.systemPromptMode = mode === 'economy' ? 'replace' : 'append'
    const model = subagentModel || 'inherit'
    subagents.defaultModel = model
    subagents.modelScope = { enforce: true, strict: true, allow: [model] }
  }
  overrides.delegate = delegate
  subagents.agentOverrides = overrides

  const next = { ...settings, subagents }
  if (JSON.stringify(next) === JSON.stringify(settings)) return

  mkdirSync(agentDir, { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
}
