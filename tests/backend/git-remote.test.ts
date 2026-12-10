import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GitService, cloneRepository, parseCommitLog } from '../../electron/main/git'

let root: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pirig-git-remote-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('git remote operations', () => {
  it('clones a repository, reads its log, shows a commit and deletes a branch', async () => {
    const remote = join(root, 'remote.git')
    const work = join(root, 'work')
    const copy = join(root, 'copy')
    git(root, 'init', '--bare', '--initial-branch=main', remote)
    git(root, 'init', '--initial-branch=main', work)
    git(work, 'config', 'user.email', 'test@example.com')
    git(work, 'config', 'user.name', 'Test')
    await writeFile(join(work, 'README.md'), 'hello\n')
    git(work, 'add', 'README.md')
    git(work, 'commit', '-m', 'first commit')
    git(work, 'remote', 'add', 'origin', remote)
    git(work, 'push', '-u', 'origin', 'main')

    const service = new GitService(async (path) => path)
    const branch = await service.branch(work)
    expect(branch).toBe('main')

    const fetched = await service.fetch(work)
    expect(fetched.ok).toBe(true)

    const clone = await cloneRepository(remote, copy)
    expect(clone.ok).toBe(true)

    const log = await service.log(copy)
    expect(log.commits.map((commit) => commit.subject)).toEqual(['first commit'])
    expect(parseCommitLog('').commits).toEqual([])

    const shown = await service.showCommit(copy, log.commits[0].hash)
    expect(shown.text).toContain('+hello')

    git(copy, 'branch', 'topic')
    expect((await service.deleteBranch(copy, 'main')).ok).toBe(false)
    expect((await service.deleteBranch(copy, 'topic')).ok).toBe(true)
  })
})
