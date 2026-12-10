import { describe, expect, it } from 'vitest'
import { parseCommitLog } from '../../electron/main/git'

const SEP = '\x1f'
const END = '\x1e'

function record(hash: string, short: string, author: string, date: string, subject: string): string {
  return [hash, short, author, date, subject].join(SEP) + END
}

describe('parseCommitLog', () => {
  it('reads the fields of each record in order', () => {
    const output = record('a'.repeat(40), 'aaaaaaa', 'Ada Lovelace', '2026-12-09 22:40', 'feat: 克隆仓库') + record('b'.repeat(40), 'bbbbbbb', 'Ada Lovelace', '2026-12-08 10:00', 'fix: 远端同步')
    expect(parseCommitLog(output).commits).toEqual([
      { hash: 'a'.repeat(40), shortHash: 'aaaaaaa', author: 'Ada Lovelace', date: '2026-12-09 22:40', subject: 'feat: 克隆仓库' },
      { hash: 'b'.repeat(40), shortHash: 'bbbbbbb', author: 'Ada Lovelace', date: '2026-12-08 10:00', subject: 'fix: 远端同步' },
    ])
  })

  it('ignores truncated records and non-hex object ids', () => {
    const output = record('not-a-hash', 'zzz', 'x', 'd', 's') + `${'c'.repeat(40)}${SEP}ccccccc\n`
    expect(parseCommitLog(output).commits).toEqual([])
  })

  it('returns an empty log for empty output', () => {
    expect(parseCommitLog('')).toEqual({ commits: [], truncated: false })
  })
})
