import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writePiSubagentSettings } from '../../electron/main/pi-subagents-settings'

const roots: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pirig-pi-subagents-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function read(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>
}

describe('writePiSubagentSettings', () => {
  it('preserves unrelated settings and switches delegate between replace and append', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({
      shellPath: 'D:\\Git\\bin\\bash.exe',
      packages: ['npm:pi-subagents'],
      subagents: { defaultModel: 'openai/gpt', agentOverrides: { scout: { model: 'openai/fast' } } },
    }))

    writePiSubagentSettings(dir, 'economy')
    expect(read(dir)).toMatchObject({
      shellPath: 'D:\\Git\\bin\\bash.exe',
      packages: ['npm:pi-subagents'],
      subagents: {
        defaultModel: 'inherit',
        modelScope: { enforce: true, strict: true, allow: ['inherit'] },
        disableBuiltins: false,
        agentOverrides: {
          scout: { model: 'openai/fast' },
          delegate: { systemPromptMode: 'replace' },
        },
      },
    })

    writePiSubagentSettings(dir, 'full')
    expect(read(dir)).toMatchObject({
      subagents: {
        defaultModel: 'inherit',
        modelScope: { enforce: true, strict: true, allow: ['inherit'] },
        disableBuiltins: false,
        agentOverrides: { delegate: { systemPromptMode: 'append' } },
      },
    })
  })

  it('pins an explicit subagent model and rejects out-of-scope children', () => {
    const dir = tempDir()
    writePiSubagentSettings(dir, 'economy', 'openai/gpt-5.6-luna')
    expect(read(dir)).toMatchObject({
      subagents: {
        defaultModel: 'openai/gpt-5.6-luna',
        modelScope: { enforce: true, strict: true, allow: ['openai/gpt-5.6-luna'] },
      },
    })
  })

  it('turns every built-in agent off in disabled mode and recovers cleanly', () => {
    const dir = tempDir()
    writePiSubagentSettings(dir, 'disabled')
    expect(read(dir)).toMatchObject({
      subagents: { disableBuiltins: true, agentOverrides: { delegate: { disabled: true } } },
    })

    writePiSubagentSettings(dir, 'economy')
    const settings = read(dir) as { subagents: { disableBuiltins: boolean; agentOverrides: { delegate: Record<string, unknown> } } }
    expect(settings.subagents.disableBuiltins).toBe(false)
    expect(settings.subagents.agentOverrides.delegate).toEqual({ systemPromptMode: 'replace' })
  })

  it('starts from an empty document when the file is malformed', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'settings.json'), '{not json')
    expect(() => writePiSubagentSettings(dir, 'economy')).not.toThrow()
    expect(read(dir)).toMatchObject({ subagents: { agentOverrides: { delegate: { systemPromptMode: 'replace' } } } })
  })
})
