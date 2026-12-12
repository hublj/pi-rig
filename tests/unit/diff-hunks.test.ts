import { describe, expect, it } from 'vitest'
import { splitDiffHunks } from '../../src/lib/diff-hunks'

const DIFF = `diff --git a/file.txt b/file.txt
index 1111111..2222222 100644
--- a/file.txt
+++ b/file.txt
@@ -1,2 +1,2 @@
-old first
+new first
 context
@@ -20,2 +20,2 @@
-old last
+new last
 context
`

describe('splitDiffHunks', () => {
  it('repeats the file header for every hunk', () => {
    const hunks = splitDiffHunks(DIFF)
    expect(hunks).toHaveLength(2)
    expect(hunks[0].line).toBe(4)
    expect(hunks[0].patch).toContain('diff --git a/file.txt b/file.txt')
    expect(hunks[0].patch).toContain('+new first')
    expect(hunks[0].patch).not.toContain('+new last')
    expect(hunks[1].patch).toContain('+new last')
    expect(hunks[1].patch.endsWith('\n')).toBe(true)
  })

  it('returns no hunks for text without an @@ header', () => {
    expect(splitDiffHunks('')).toEqual([])
    expect(splitDiffHunks('Binary files a/x and b/x differ\n')).toEqual([])
  })
})
