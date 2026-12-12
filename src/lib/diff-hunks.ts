export interface DiffHunk {
  /** Index of the `@@` header line inside the diff text. */
  line: number
  /** A self-contained patch for just this hunk, ready for `git apply --cached`. */
  patch: string
}

/**
 * Splits a single-file unified diff into hunks that can each be applied on
 * their own. The file header (`diff --git`, mode/index lines, `---`, `+++`) is
 * repeated for every hunk, because `git apply` rejects a hunk without it.
 */
export function splitDiffHunks(text: string): DiffHunk[] {
  if (!text) return []
  const lines = text.split('\n')
  const starts: number[] = []
  for (let index = 0; index < lines.length; index++) {
    if (lines[index].startsWith('@@')) starts.push(index)
  }
  if (starts.length === 0) return []
  const header = lines.slice(0, starts[0]).join('\n')
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? lines.length
    const body = lines.slice(start, end)
    while (body.length && body[body.length - 1] === '') body.pop()
    return { line: start, patch: `${header}\n${body.join('\n')}\n` }
  })
}
