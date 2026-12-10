import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 2 * 1024 * 1024
const KEPT_FILES = 3

let logFile: string | undefined

/** Redirect app logging into `<directory>/pirig.log` (rotated at 2 MB, 3 files kept). */
export function openAppLog(directory: string): string {
  try {
    mkdirSync(directory, { recursive: true })
    const file = join(directory, 'pirig.log')
    rotate(file)
    logFile = file
    return file
  } catch {
    logFile = undefined
    return ''
  }
}

export function appLogFile(): string | undefined {
  return logFile
}

function rotate(file: string): void {
  try {
    if (!existsSync(file) || statSync(file).size < MAX_BYTES) return
  } catch {
    return
  }
  for (let index = KEPT_FILES - 1; index >= 1; index -= 1) {
    const from = index === 1 ? file : `${file}.${index - 1}`
    if (!existsSync(from)) continue
    try { renameSync(from, `${file}.${index}`) } catch { /* keep appending to the current file */ }
  }
}

/** Strip token-shaped runs so a pasted log never leaks credentials. */
function redact(value: string): string {
  return value
    .replace(/\b(?:sk|ghp|gho|ghu|ghs|xox[a-z]|AKIA|Bearer\s+)[A-Za-z0-9_\-.]{8,}/gu, '[redacted]')
    .replace(/[A-Za-z0-9_-]{32,}/gu, '[redacted]')
    .slice(0, 4_000)
}

function describe(detail: unknown): string {
  if (detail === undefined) return ''
  if (detail instanceof Error) return `${detail.name}: ${detail.message}${detail.stack ? `\n${detail.stack.split('\n').slice(0, 6).join('\n')}` : ''}`
  if (typeof detail === 'string') return detail
  try { return JSON.stringify(detail) } catch { return String(detail) }
}

/**
 * Append one timestamped line to the app log. Logging must never break the app
 * or the IPC call it describes, so every failure here is swallowed.
 */
export function logEvent(scope: string, message: string, detail?: unknown): void {
  const file = logFile
  if (!file) return
  const described = describe(detail)
  const line = `${new Date().toISOString()} [${scope}] ${message}${described ? ` ${described}` : ''}\n`
  try {
    rotate(file)
    appendFileSync(file, redact(line), 'utf8')
  } catch { /* logging must never break the app */ }
}
