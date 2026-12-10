import { stripAnsi } from '../validation'

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0)
    return code <= 0x1f || code === 0x7f
  })
}

export function sanitizedDetail(value: string): string {
  return [...value].filter((character) => !hasControlCharacter(character)).join('').trim().slice(0, 200)
}

export function lastNonEmptyLine(value: string): string | undefined {
  return value.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).at(-1)
}

export function redactedStderrTail(stderr: string): string {
  const lines = stripAnsi(stderr).split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
  const last = lines.at(-1)
  if (!last) return ''
  // A harness that dies on a bad --extension argument prints the failing path on
  // an earlier line and only its generic "start without extensions" hint last.
  // Keep both so the reported reason names what actually broke.
  const failure = [...lines].reverse().find((line) => /error|failed|cannot|exception|does not exist/iu.test(line))
  const selected = failure && failure !== last ? [failure, last] : [last]
  const redacted = selected
    .join(' | ')
    .replace(/\b(?:sk|ghp|gho|ghu|ghs|xox[a-z]|AKIA|Bearer\s+)[A-Za-z0-9_\-.]{8,}/gu, '[redacted]')
    .replace(/[A-Za-z0-9_-]{32,}/gu, '[redacted]')
  return sanitizedDetail(redacted)
}
