import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import type { AgentShellCandidate, AgentShellKind } from '../../src/types/api'

/**
 * The Pi harness runs its command tool through whatever shell `shellPath`
 * names in `<agentDir>/settings.json`; without one it only looks in
 * `%ProgramFiles%`, then `where bash.exe`. A Git install elsewhere (a tools
 * drive, a portable copy) is therefore invisible to the agent. This module
 * finds the shells that actually exist on the machine so the settings UI can
 * offer them, and syncs the chosen one into the harness settings file.
 */

export interface AgentShellDeps {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  exists(path: string): boolean
  /** Absolute matches for an executable name on PATH; empty when it is absent. */
  which(name: string): string[]
}

const WINDOWS_GIT_TAILS = [
  ['ProgramFiles', ['Git', 'bin', 'bash.exe']],
  ['ProgramFiles(x86)', ['Git', 'bin', 'bash.exe']],
  ['LOCALAPPDATA', ['Programs', 'Git', 'bin', 'bash.exe']],
] as const

function pushCandidate(list: AgentShellCandidate[], seen: Set<string>, kind: AgentShellKind, label: string, path: string, deps: AgentShellDeps): void {
  // The host may differ from the platform being inspected (tests run POSIX
  // expectations on Windows), so normalize with the target platform's rules.
  const api = deps.platform === 'win32' ? win32 : posix
  const absolute = api.resolve(api.normalize(path))
  const key = deps.platform === 'win32' ? absolute.toLowerCase() : absolute
  if (seen.has(key) || !deps.exists(absolute)) return
  seen.add(key)
  list.push({ kind, label, path: absolute })
}

/** Every shell this machine can hand to the agent, in picker order. */
export function detectAgentShells(deps: AgentShellDeps): AgentShellCandidate[] {
  const candidates: AgentShellCandidate[] = []
  const seen = new Set<string>()
  const api = deps.platform === 'win32' ? win32 : posix
  if (deps.platform === 'win32') {
    for (const [envKey, segments] of WINDOWS_GIT_TAILS) {
      const root = deps.env[envKey]
      if (root) pushCandidate(candidates, seen, 'git-bash', 'Git Bash', api.join(root, ...segments), deps)
    }
    // A git.exe anywhere on PATH implies bash.exe two levels up from cmd/git.exe.
    for (const git of deps.which('git.exe')) {
      pushCandidate(candidates, seen, 'git-bash', 'Git Bash', api.join(api.dirname(git), '..', 'bin', 'bash.exe'), deps)
    }
    for (const bash of deps.which('bash.exe')) {
      pushCandidate(candidates, seen, 'git-bash', 'Git Bash', bash, deps)
    }
    const systemRoot = deps.env.SystemRoot ?? deps.env.windir ?? 'C:\\Windows'
    pushCandidate(candidates, seen, 'powershell', 'Windows PowerShell', api.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), deps)
    for (const pwsh of deps.which('pwsh.exe')) {
      pushCandidate(candidates, seen, 'pwsh', 'PowerShell 7', pwsh, deps)
    }
    if (deps.env.ComSpec) pushCandidate(candidates, seen, 'cmd', 'Command Prompt', deps.env.ComSpec, deps)
    return candidates
  }
  pushCandidate(candidates, seen, 'sh', 'Bash', '/bin/bash', deps)
  for (const bash of deps.which('bash')) pushCandidate(candidates, seen, 'sh', 'Bash', bash, deps)
  pushCandidate(candidates, seen, 'sh', 'Zsh', '/bin/zsh', deps)
  if (deps.env.SHELL) pushCandidate(candidates, seen, 'sh', 'Login shell', deps.env.SHELL, deps)
  return candidates
}

export const DEFAULT_AGENT_SHELL_DEPS: AgentShellDeps = {
  platform: process.platform,
  env: process.env,
  exists: existsSync,
  which: (name) => {
    const command = process.platform === 'win32' ? 'where' : 'which'
    try {
      const result = spawnSync(command, [name], { encoding: 'utf8', timeout: 5_000, windowsHide: true })
      if (result.status !== 0 || !result.stdout) return []
      return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
        .filter((line) => line.startsWith('/') || /^[A-Za-z]:[\\/]/.test(line))
    } catch {
      return []
    }
  },
}

/**
 * The absolute path to write as `shellPath`; blank leaves the harness's own
 * discovery in charge. A path that no longer exists resolves to undefined so a
 * stale setting cannot brick every session.
 */
export function resolveAgentShellPath(path: string, deps: AgentShellDeps = DEFAULT_AGENT_SHELL_DEPS): string | undefined {
  const trimmed = path.trim()
  if (!trimmed) return undefined
  return deps.exists(trimmed) ? trimmed : undefined
}

/**
 * Merges `shellPath` into the harness settings file, preserving every other
 * key. Undefined removes the override (the harness discovers its own shell).
 * The write goes through a temporary file so a crash cannot truncate settings.
 */
export function writeAgentShellSetting(agentDir: string, shellPath: string | undefined): void {
  const file = join(agentDir, 'settings.json')
  let settings: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) settings = parsed as Record<string, unknown>
  } catch { /* missing or malformed: start from an empty document */ }
  if (shellPath === undefined) {
    if (!('shellPath' in settings)) return
    delete settings.shellPath
  } else {
    if (settings.shellPath === shellPath) return
    settings.shellPath = shellPath
  }
  mkdirSync(agentDir, { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
}
