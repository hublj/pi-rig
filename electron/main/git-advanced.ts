import type { GitFileChange, GitRemote, GitStashEntry, GitTag, LocalGitBranch, ProcessOutcome } from '../../src/types/api'
import {
  commitIdentityOverrides,
  createAndSwitchGitBranch,
  filterOverridesFromConfig,
  hasHead,
  inspectGitWorktreeCleanAtRoot,
  listLocalGitBranches,
  processOutcome,
  requireProcessSuccess,
  runGit,
  switchGitBranch,
  validateGitBranch,
  type GitService,
} from './git'
import { requireGitPath, requireString } from './validation'

const OUTPUT_LIMIT = 1024 * 1024
const LIST_LIMIT = 1_000
const PATCH_LIMIT = 1024 * 1024
const TIMEOUT_MS = 30_000
const STASH_INDEX = /^\d{1,4}$/

function splitRecords(output: string, recordSeparator: string, fieldSeparator: string): string[][] {
  return output
    .split(recordSeparator)
    .filter((record) => record.trim().length > 0)
    .map((record) => record.split(fieldSeparator))
}

export class GitAdvancedService {
  constructor(private readonly git: GitService) {}

  async branches(cwdValue: unknown): Promise<LocalGitBranch[]> {
    const { cwd } = await this.git.repositoryContext(cwdValue, undefined, { readOnly: true })
    return listLocalGitBranches(cwd)
  }

  async createBranch(cwdValue: unknown, nameValue: unknown): Promise<ProcessOutcome> {
    const { cwd } = await this.git.repositoryContext(cwdValue)
    const name = await validateGitBranch(cwd, nameValue)
    const outcome = await createAndSwitchGitBranch(cwd, name)
    return branchOutcome('Git branch creation', name, outcome)
  }

  async switchBranch(cwdValue: unknown, nameValue: unknown): Promise<ProcessOutcome> {
    const { cwd } = await this.git.repositoryContext(cwdValue)
    const name = await validateGitBranch(cwd, nameValue)
    const outcome = await switchGitBranch(cwd, name)
    return branchOutcome('Git branch switch', name, outcome)
  }

  async deleteBranch(cwdValue: unknown, nameValue: unknown): Promise<ProcessOutcome> {
    return this.git.deleteBranch(cwdValue, nameValue)
  }

  async mergeBranch(cwdValue: unknown, nameValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides, config } = await this.git.repositoryContext(cwdValue)
    const name = await validateGitBranch(cwd, nameValue)
    const branches = await listLocalGitBranches(cwd)
    const target = branches.find((branch) => branch.name === name)
    if (!target) return { ok: false, reason: 'blocked', output: `Branch ${name} does not exist.` }
    if (target.current) return { ok: false, reason: 'blocked', output: `Branch ${name} is already checked out.` }
    if (filterOverridesFromConfig(config).length) {
      throw new Error('Git merge is blocked because this repository configures clean/smudge filters. Use a trusted Git client with the required filter support.')
    }
    const cleanliness = await inspectGitWorktreeCleanAtRoot(cwd, overrides)
    if (cleanliness.kind === 'dirty') {
      const count = cleanliness.changedPaths.length
      return { ok: false, reason: 'blocked', output: `Merge requires a clean worktree.${count ? ` ${count} changed path${count === 1 ? '' : 's'} must be committed or stashed first.` : ''}` }
    }
    const result = await runGit(cwd, ['merge', '--no-edit', '--no-verify', name], { timeoutMs: 2 * 60_000, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git merge', result)
  }

  async abortMerge(cwdValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const status = await this.git.status(cwd)
    if (!status.mergeInProgress) return { ok: false, reason: 'blocked', output: 'No merge is in progress.' }
    const result = await runGit(cwd, ['merge', '--abort'], { timeoutMs: 2 * 60_000, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git merge abort', result)
  }

  async stashList(cwdValue: unknown): Promise<GitStashEntry[]> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue, undefined, { readOnly: true })
    const result = await runGit(cwd, ['stash', 'list', '--format=%gd%x1f%gs%x1f%ci%x1e'], { timeoutMs: 10_000, maxBytes: OUTPUT_LIMIT }, overrides)
    requireProcessSuccess('Git stash list', result)
    return splitRecords(result.stdout, '\x1e', '\x1f').flatMap((fields) => {
      const reference = fields[0]?.trim() ?? ''
      const index = reference.startsWith('stash@{') && reference.endsWith('}') ? reference.slice(7, -1) : ''
      if (!STASH_INDEX.test(index)) return []
      const message = (fields[1] ?? '').replace(/[\0\r\n]/g, ' ').slice(0, 500)
      const date = (fields[2] ?? '').trim().slice(0, 100)
      return [{ index: Number(index), message, ...(date ? { date } : {}) }]
    }).slice(0, LIST_LIMIT)
  }

  async stashSave(cwdValue: unknown, messageValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const message = messageValue === undefined || messageValue === ''
      ? `PiRig ${new Date().toISOString()}`
      : requireString(messageValue, 'stash message', { min: 1, max: 500, trim: true })
    const result = await runGit(cwd, ['stash', 'push', '--include-untracked', '--message', message], { timeoutMs: 2 * 60_000, maxBytes: OUTPUT_LIMIT, env: { GIT_LITERAL_PATHSPECS: '0' } }, overrides)
    return processOutcome('Git stash save', result)
  }

  async stashApply(cwdValue: unknown, indexValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const index = this.stashIndex(indexValue, 'apply')
    const result = await runGit(cwd, ['stash', 'apply', `stash@{${index}}`], { timeoutMs: 2 * 60_000, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git stash apply', result)
  }

  async stashPop(cwdValue: unknown, indexValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const index = this.stashIndex(indexValue, 'pop')
    const result = await runGit(cwd, ['stash', 'pop', `stash@{${index}}`], { timeoutMs: 2 * 60_000, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git stash pop', result)
  }

  async stashDrop(cwdValue: unknown, indexValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const index = this.stashIndex(indexValue, 'drop')
    const result = await runGit(cwd, ['stash', 'drop', `stash@{${index}}`], { timeoutMs: 30_000, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git stash drop', result)
  }

  async tags(cwdValue: unknown): Promise<GitTag[]> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue, undefined, { readOnly: true })
    const result = await runGit(cwd, ['tag', '--list', '--format=%(refname:short)%1f%(objectname:short)%1f%(creatordate:iso8601)%1e'], { timeoutMs: 10_000, maxBytes: OUTPUT_LIMIT }, overrides)
    requireProcessSuccess('Git tag list', result)
    return splitRecords(result.stdout, '\x1e', '\x1f').flatMap((fields) => {
      const name = (fields[0] ?? '').trim()
      if (!name) return []
      const hash = (fields[1] ?? '').trim().slice(0, 64)
      const date = (fields[2] ?? '').trim().slice(0, 100)
      return [{ name, ...(hash ? { hash } : {}), ...(date ? { date } : {}) }]
    }).slice(0, LIST_LIMIT)
  }

  async createTag(cwdValue: unknown, nameValue: unknown, messageValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides, config } = await this.git.repositoryContext(cwdValue)
    const name = await this.validateRefName(cwd, nameValue, 'refs/tags/', 'tag')
    const message = messageValue === undefined || messageValue === ''
      ? undefined
      : requireString(messageValue, 'tag message', { min: 1, max: 500, trim: true })
    const args = message ? ['tag', '--annotate', '--message', message, name] : ['tag', name]
    const identity = message ? await commitIdentityOverrides(cwd, config) : []
    const result = await runGit(cwd, args, { timeoutMs: TIMEOUT_MS, maxBytes: OUTPUT_LIMIT }, [...overrides, ...identity])
    return processOutcome('Git tag creation', result)
  }

  async deleteTag(cwdValue: unknown, nameValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const name = await this.validateRefName(cwd, nameValue, 'refs/tags/', 'tag')
    const result = await runGit(cwd, ['tag', '--delete', name], { timeoutMs: TIMEOUT_MS, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git tag deletion', result)
  }

  async remotes(cwdValue: unknown): Promise<GitRemote[]> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue, undefined, { readOnly: true })
    const result = await runGit(cwd, ['remote', '-v'], { timeoutMs: 10_000, maxBytes: OUTPUT_LIMIT }, overrides)
    requireProcessSuccess('Git remote list', result)
    const seen = new Set<string>()
    const remotes: GitRemote[] = []
    for (const line of result.stdout.split('\n')) {
      const match = line.match(/^(\S+)\s+(.+?)\s+\((fetch|push)\)$/)
      if (!match || seen.has(match[1])) continue
      seen.add(match[1])
      remotes.push({ name: match[1], url: match[2] })
      if (remotes.length > LIST_LIMIT) throw new Error('Git remote list exceeded the safety limit')
    }
    return remotes
  }

  async addRemote(cwdValue: unknown, nameValue: unknown, urlValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const name = requireString(nameValue, 'remote name', { min: 1, max: 100, trim: true })
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith('-')) throw new TypeError('remote name contains unsupported characters')
    const url = requireString(urlValue, 'remote URL', { min: 1, max: 2_048, trim: true })
    if (url.startsWith('-') || /[\0\r\n]/.test(url)) throw new TypeError('remote URL must not start with "-" or contain control characters')
    const result = await runGit(cwd, ['remote', 'add', name, '--', url], { timeoutMs: TIMEOUT_MS, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git remote add', result)
  }

  async removeRemote(cwdValue: unknown, nameValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const name = requireString(nameValue, 'remote name', { min: 1, max: 100, trim: true })
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith('-')) throw new TypeError('remote name contains unsupported characters')
    const result = await runGit(cwd, ['remote', 'remove', name], { timeoutMs: TIMEOUT_MS, maxBytes: OUTPUT_LIMIT }, overrides)
    return processOutcome('Git remote remove', result)
  }

  async amendCommit(cwdValue: unknown, messageValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides, config } = await this.git.repositoryContext(cwdValue)
    if (!await hasHead(cwd, overrides)) return { ok: false, reason: 'blocked', output: 'There is no commit to amend.' }
    const message = requireString(messageValue, 'commit message', { min: 1, max: 20_000, trim: true })
    const identity = await commitIdentityOverrides(cwd, config)
    const result = await runGit(cwd, ['commit', '--amend', '--no-verify', '--no-gpg-sign', '--no-status', '--message', message], {
      timeoutMs: 2 * 60_000,
      maxBytes: OUTPUT_LIMIT,
    }, [...overrides, ...identity])
    return processOutcome('Git commit amend', result)
  }

  async stagePatch(cwdValue: unknown, patchValue: unknown, reverseValue: unknown): Promise<ProcessOutcome> {
    const { cwd, overrides } = await this.git.repositoryContext(cwdValue)
    const patch = requireString(patchValue, 'patch', { min: 1, max: PATCH_LIMIT })
    const reverse = reverseValue === true
    if (!/^@@ /m.test(patch)) throw new TypeError('patch does not contain a hunk')
    if (/^(rename|copy) (from|to) /m.test(patch) || /^GIT binary patch$/m.test(patch) || /^Binary files /m.test(patch)) {
      throw new TypeError('patch cannot represent renames or binary files')
    }
    const headers = [...patch.matchAll(/^diff --git a\/(.+) b\/(.+)$/gm)]
    if (headers.length !== 1) throw new TypeError('patch must contain exactly one file')
    const [oldHeader, newHeader] = [headers[0][1], headers[0][2]]
    if (oldHeader !== newHeader) throw new TypeError('patch renames are not supported')
    if (newHeader.startsWith('"') || newHeader.includes('"')) throw new TypeError('quoted patch paths are not supported')
    const path = requireGitPath(newHeader, 'patch path')
    const minus = patch.match(/^--- (?:a\/)?(.+)$/m)
    const plus = patch.match(/^\+\+\+ (?:b\/)?(.+)$/m)
    if (!minus || !plus) throw new TypeError('patch is missing file headers')
    const oldPath = minus[1] === '/dev/null' ? '/dev/null' : requireGitPath(minus[1], 'patch old path')
    const newPath = plus[1] === '/dev/null' ? '/dev/null' : requireGitPath(plus[1], 'patch new path')
    if ((oldPath !== '/dev/null' && oldPath !== path) || (newPath !== '/dev/null' && newPath !== path)) {
      throw new TypeError('patch paths do not match the diff header')
    }
    const status = await this.git.status(cwd)
    const changed: GitFileChange | undefined = status.files.find((file) => file.path === path)
    if (!changed) return { ok: false, reason: 'blocked', output: `${path} is not a changed path.` }
    if (changed.conflicted) return { ok: false, reason: 'blocked', output: `${path} has unresolved conflicts.` }
    const args = ['apply', '--cached', '--whitespace=nowarn', ...(reverse ? ['--reverse'] : [])]
    const result = await runGit(cwd, args, { timeoutMs: TIMEOUT_MS, maxBytes: OUTPUT_LIMIT, input: patch }, overrides)
    return processOutcome(reverse ? 'Git hunk unstage' : 'Git hunk stage', result)
  }

  private stashIndex(value: unknown, operation: string): number {
    const index = typeof value === 'number' ? value : Number(value)
    if (!Number.isInteger(index) || index < 0 || index > 9_999) throw new TypeError(`stash index for ${operation} is invalid`)
    return index
  }

  private async validateRefName(cwd: string, value: unknown, prefix: string, label: string): Promise<string> {
    const name = requireString(value, `${label} name`, { min: 1, max: 255, trim: true })
    if (name.startsWith('-') || /[\0\r\n]/.test(name)) throw new TypeError(`${label} name must not start with "-" or contain control characters`)
    const result = await runGit(cwd, ['check-ref-format', `${prefix}${name}`], { timeoutMs: 5_000, maxBytes: 64 * 1024 })
    if (result.code !== 0) throw new TypeError(`${label} name is not a valid Git ref`)
    return name
  }
}

function branchOutcome(operation: string, name: string, outcome: Awaited<ReturnType<typeof switchGitBranch>>): ProcessOutcome {
  if (outcome.kind === 'applied' || outcome.kind === 'unchanged') return { ok: true, output: outcome.kind === 'applied' ? `${operation} succeeded.` : `Already on ${name}.` }
  if (outcome.kind === 'not-found') return { ok: false, reason: 'blocked', output: `Branch ${name} does not exist.` }
  if (outcome.kind === 'already-exists') return { ok: false, reason: 'blocked', output: `Branch ${name} already exists.` }
  if (outcome.kind === 'dirty') {
    const count = outcome.changedPaths.length
    return { ok: false, reason: 'blocked', output: `Branch ${name} requires a clean worktree.${count ? ` ${count} changed path${count === 1 ? '' : 's'} must be committed or stashed first.` : ''}` }
  }
  return { ok: false, reason: 'blocked', output: `${operation} failed.` }
}
