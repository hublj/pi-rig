import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { GitService } from '../../electron/main/git'
import { GitAdvancedService } from '../../electron/main/git-advanced'
import { splitDiffHunks } from '../../src/lib/diff-hunks'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const git = (cwd: string, ...args: string[]) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout
}
const repository = () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pirig-git-advanced-'))
  dirs.push(cwd)
  git(cwd, 'init', '-q', '-b', 'master')
  git(cwd, 'config', 'user.name', 'PiRig Test')
  git(cwd, 'config', 'user.email', 'test@example.com')
  git(cwd, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(cwd, 'file.txt'), `${Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n')}\n`)
  git(cwd, 'add', 'file.txt')
  git(cwd, 'commit', '-qm', 'base')
  return cwd
}
const advanced = () => new GitAdvancedService(new GitService(async (path) => realpathSync(path)))

describe('GitAdvancedService', () => {
  it('creates, switches, merges, and deletes branches', async () => {
    const cwd = repository()
    const service = advanced()
    await expect(service.createBranch(cwd, 'feature')).resolves.toMatchObject({ ok: true })
    writeFileSync(join(cwd, 'feature.txt'), 'feature\n')
    git(cwd, 'add', 'feature.txt')
    git(cwd, 'commit', '-qm', 'feature work')
    await expect(service.switchBranch(cwd, 'master')).resolves.toMatchObject({ ok: true })
    await expect(service.mergeBranch(cwd, 'feature')).resolves.toMatchObject({ ok: true })
    expect(readFileSync(join(cwd, 'feature.txt'), 'utf8')).toBe('feature\n')
    await expect(service.deleteBranch(cwd, 'feature')).resolves.toMatchObject({ ok: true })
    expect((await service.branches(cwd)).some((branch) => branch.name === 'feature')).toBe(false)
  })

  it('stashes, applies, pops, and drops worktree changes', async () => {
    const cwd = repository()
    const service = advanced()
    writeFileSync(join(cwd, 'file.txt'), 'changed\n')
    writeFileSync(join(cwd, 'notes.txt'), 'notes\n')
    await expect(service.stashSave(cwd, 'wip')).resolves.toMatchObject({ ok: true })
    expect(git(cwd, 'status', '--porcelain')).toBe('')
    const stashes = await service.stashList(cwd)
    expect(stashes).toHaveLength(1)
    expect(stashes[0].message).toContain('wip')
    await expect(service.stashPop(cwd, stashes[0].index)).resolves.toMatchObject({ ok: true })
    expect(readFileSync(join(cwd, 'file.txt'), 'utf8')).toBe('changed\n')
    await expect(service.stashSave(cwd, 'again')).resolves.toMatchObject({ ok: true })
    const second = await service.stashList(cwd)
    await expect(service.stashDrop(cwd, second[0].index)).resolves.toMatchObject({ ok: true })
    expect(await service.stashList(cwd)).toHaveLength(0)
  })

  it('manages tags and remotes, and amends the latest commit', async () => {
    const cwd = repository()
    const service = advanced()
    await expect(service.createTag(cwd, 'v1.0.0', 'first')).resolves.toMatchObject({ ok: true })
    expect(await service.tags(cwd)).toMatchObject([{ name: 'v1.0.0' }])
    await expect(service.addRemote(cwd, 'origin', 'https://example.com/repo.git')).resolves.toMatchObject({ ok: true })
    expect(await service.remotes(cwd)).toEqual([{ name: 'origin', url: 'https://example.com/repo.git' }])
    await expect(service.amendCommit(cwd, 'base amended')).resolves.toMatchObject({ ok: true })
    expect(git(cwd, 'log', '-1', '--pretty=%s')).toBe('base amended\n')
    await expect(service.deleteTag(cwd, 'v1.0.0')).resolves.toMatchObject({ ok: true })
    await expect(service.removeRemote(cwd, 'origin')).resolves.toMatchObject({ ok: true })
  })

  it('stages and unstages a single hunk', async () => {
    const cwd = repository()
    const service = new GitService(async (path) => realpathSync(path))
    const extras = new GitAdvancedService(service)
    writeFileSync(join(cwd, 'file.txt'), `${['LINE 1', ...Array.from({ length: 18 }, (_, index) => `line ${index + 2}`), 'LINE 20'].join('\n')}\n`)
    const diff = await service.diff(cwd, 'file.txt', false)
    const hunks = splitDiffHunks(diff.text)
    expect(hunks).toHaveLength(2)
    await expect(extras.stagePatch(cwd, hunks[0].patch, false)).resolves.toMatchObject({ ok: true })
    const staged = git(cwd, 'diff', '--cached')
    expect(staged).toContain('+LINE 1')
    expect(staged).not.toContain('+LINE 20')
    expect(git(cwd, 'diff')).toContain('+LINE 20')
    await expect(extras.stagePatch(cwd, hunks[0].patch, true)).resolves.toMatchObject({ ok: true })
    expect(git(cwd, 'diff', '--cached')).toBe('')
  })

  it('reports conflicts and aborts a conflicted merge', async () => {
    const cwd = repository()
    const service = advanced()
    git(cwd, 'switch', '-qc', 'feature')
    writeFileSync(join(cwd, 'file.txt'), 'feature\n')
    git(cwd, 'commit', '-qam', 'feature edit')
    git(cwd, 'switch', '-q', 'master')
    writeFileSync(join(cwd, 'file.txt'), 'master\n')
    git(cwd, 'commit', '-qam', 'master edit')
    const merge = await service.mergeBranch(cwd, 'feature')
    expect(merge.ok).toBe(false)
    const status = await new GitService(async (path) => realpathSync(path)).status(cwd)
    expect(status.mergeInProgress).toBe(true)
    expect(status.files.some((file) => file.conflicted)).toBe(true)
    await expect(service.abortMerge(cwd)).resolves.toMatchObject({ ok: true })
    const after = await new GitService(async (path) => realpathSync(path)).status(cwd)
    expect(after.mergeInProgress).toBe(false)
    expect(after.files.filter((file) => file.conflicted)).toHaveLength(0)
    expect(readFileSync(join(cwd, 'file.txt'), 'utf8')).toBe('master\n')
  })

  it('rejects a patch for an unchanged path or an invalid patch shape', async () => {
    const cwd = repository()
    const service = advanced()
    const patch = 'diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n@@ -1 +1 @@\n-one\n+ONE\n'
    await expect(service.stagePatch(cwd, patch, false)).resolves.toMatchObject({ ok: false })
    await expect(service.stagePatch(cwd, 'not a patch', false)).rejects.toThrow(/hunk/i)
    const mixed = patch.replace('+++ b/file.txt', '+++ b/other.txt')
    await expect(service.stagePatch(cwd, mixed, false)).rejects.toThrow(/patch paths/i)
  })
})
