import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PluginService } from '../../electron/main/plugins'

const roots: string[] = []

function workspace(): { agentDir: string; skill: string } {
  const root = mkdtempSync(join(tmpdir(), 'prime-work-skills-'))
  roots.push(root)
  const agentDir = join(root, '.pi', 'agent')
  const skill = join(agentDir, 'skills', 'demo-skill')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill\n---\nBody')
  return { agentDir, skill }
}

function service(agentDir: string): PluginService {
  return new PluginService(null, async (path) => path, { harness: 'pi', agentDir })
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('skill files can be switched off and removed', () => {
  it('disables a skill by renaming SKILL.md and keeps its id and name', async () => {
    const { agentDir, skill } = workspace()
    const plugins = service(agentDir)
    const before = (await plugins.list()).skills.find((item) => item.name === 'demo-skill')
    expect(before?.enabled).toBe(true)

    const response = await plugins.setSkillEnabled(before?.path, false)
    expect(response.ok).toBe(true)
    expect(existsSync(join(skill, 'SKILL.md.disabled'))).toBe(true)
    expect(existsSync(join(skill, 'SKILL.md'))).toBe(false)

    const after = (await plugins.list()).skills.find((item) => item.name === 'demo-skill')
    expect(after?.id).toBe(before?.id)
    expect(after?.enabled).toBe(false)

    await plugins.setSkillEnabled(after?.path, true)
    expect(existsSync(join(skill, 'SKILL.md'))).toBe(true)
    expect((await plugins.list()).skills.find((item) => item.name === 'demo-skill')?.enabled).toBe(true)
  })

  it('removes an external skill folder into the app trash instead of deleting it', async () => {
    const { agentDir, skill } = workspace()
    const plugins = service(agentDir)
    const record = (await plugins.list()).skills.find((item) => item.name === 'demo-skill')

    const response = await plugins.removeSkill(record?.path)
    expect(response.ok).toBe(true)
    expect(existsSync(skill)).toBe(false)
    expect((await plugins.list()).skills.some((item) => item.name === 'demo-skill')).toBe(false)
    expect(existsSync(join(agentDir, '.pirig-removed'))).toBe(true)
  })

  it('refuses a path that was never discovered', async () => {
    const { agentDir } = workspace()
    const stray = join(agentDir, 'stray.md')
    writeFileSync(stray, 'not discovered by the catalogue')
    const plugins = service(agentDir)
    await plugins.list()
    await expect(plugins.removeSkill(stray)).rejects.toThrow(/was not discovered/)
  })
})
