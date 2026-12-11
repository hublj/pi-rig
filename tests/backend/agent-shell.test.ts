import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { detectAgentShells, resolveAgentShellPath, writeAgentShellSetting, type AgentShellDeps } from '../../electron/main/agent-shell'

const roots: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pirig-agent-shell-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function deps(overrides: Partial<AgentShellDeps> = {}): AgentShellDeps {
  return {
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    exists: () => false,
    which: () => [],
    ...overrides,
  }
}

describe('detectAgentShells', () => {
  it('offers Git Bash from the standard install directory', () => {
    const found = detectAgentShells(deps({ exists: (path) => path === 'C:\\Program Files\\Git\\bin\\bash.exe' }))
    expect(found).toEqual([{ kind: 'git-bash', label: 'Git Bash', path: 'C:\\Program Files\\Git\\bin\\bash.exe' }])
  })

  it('finds a Git install that only PATH knows about', () => {
    const found = detectAgentShells(deps({
      exists: (path) => path === 'D:\\tools\\Git\\bin\\bash.exe',
      which: (name) => name === 'git.exe' ? ['D:\\tools\\Git\\cmd\\git.exe'] : [],
    }))
    expect(found.map((shell) => shell.path)).toEqual(['D:\\tools\\Git\\bin\\bash.exe'])
  })

  it('deduplicates one executable reported twice', () => {
    const found = detectAgentShells(deps({
      exists: () => true,
      which: (name) => name === 'bash.exe' ? ['C:\\Program Files\\Git\\bin\\bash.exe'] : [],
    }))
    expect(found.filter((shell) => shell.kind === 'git-bash')).toHaveLength(1)
  })

  it('lists PowerShell, PowerShell 7 and Command Prompt when installed', () => {
    const found = detectAgentShells(deps({
      exists: (path) => path === 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
        || path === 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
        || path === 'C:\\Windows\\System32\\cmd.exe',
      which: (name) => name === 'pwsh.exe' ? ['C:\\Program Files\\PowerShell\\7\\pwsh.exe'] : [],
    }))
    expect(found.map((shell) => shell.kind)).toEqual(['powershell', 'pwsh', 'cmd'])
  })

  it('offers the login shell on POSIX', () => {
    const found = detectAgentShells(deps({
      platform: 'darwin',
      env: { SHELL: '/bin/zsh' },
      exists: (path) => path === '/bin/bash' || path === '/bin/zsh',
    }))
    expect(found.map((shell) => shell.path)).toEqual(['/bin/bash', '/bin/zsh'])
  })
})

describe('resolveAgentShellPath', () => {
  it('leaves automatic discovery alone for a blank path', () => {
    expect(resolveAgentShellPath('', deps())).toBeUndefined()
    expect(resolveAgentShellPath('   ', deps())).toBeUndefined()
  })

  it('drops a path that no longer exists', () => {
    expect(resolveAgentShellPath('D:\\gone\\bash.exe', deps())).toBeUndefined()
  })

  it('returns an existing absolute path', () => {
    expect(resolveAgentShellPath('D:\\tools\\Git\\bin\\bash.exe', deps({ exists: () => true }))).toBe('D:\\tools\\Git\\bin\\bash.exe')
  })
})

describe('writeAgentShellSetting', () => {
  it('creates settings.json with only shellPath', () => {
    const dir = tempDir()
    writeAgentShellSetting(dir, 'D:\\tools\\Git\\bin\\bash.exe')
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toEqual({ shellPath: 'D:\\tools\\Git\\bin\\bash.exe' })
  })

  it('preserves unrelated settings', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', shellPath: 'old' }), 'utf8')
    writeAgentShellSetting(dir, 'new')
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toEqual({ theme: 'dark', shellPath: 'new' })
  })

  it('removes the override when the path is blank', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', shellPath: 'old' }), 'utf8')
    writeAgentShellSetting(dir, undefined)
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toEqual({ theme: 'dark' })
  })

  it('does not rewrite a file that already matches', () => {
    const dir = tempDir()
    const file = join(dir, 'settings.json')
    writeFileSync(file, '{"shellPath":"same"}', 'utf8')
    expect(existsSync(file)).toBe(true)
    writeAgentShellSetting(dir, 'same')
    expect(readFileSync(file, 'utf8')).toBe('{"shellPath":"same"}')
  })
})
