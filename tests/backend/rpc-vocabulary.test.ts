import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The recorded RPC vocabulary is the contract the renderer depends on: a kernel
 * that renames or drops one of these frame types silently stops updating the UI.
 * `npm run record:frames` refreshes the fixture from the installed kernels; this
 * test fails when a refreshed fixture loses a type the shell is built around.
 */
interface Vocabulary {
  readonly types: readonly string[]
  readonly updatedAt: string
}
interface VocabularyFile {
  readonly omp: Vocabulary
  readonly pi: Vocabulary
}

const CORE_TURN_TYPES = ['agent_start', 'message_start', 'message_end', 'turn_start', 'turn_end'] as const

const vocabulary = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'rpc-vocabulary.json'), 'utf8'),
) as VocabularyFile

describe('recorded RPC vocabulary', () => {
  it('covers both kernels', () => {
    expect(Object.keys(vocabulary).sort()).toEqual(['omp', 'pi'])
    for (const harness of ['omp', 'pi'] as const) {
      expect(vocabulary[harness].types.length).toBeGreaterThan(0)
      expect(vocabulary[harness].updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it('still carries every frame type the shell renders a turn from', () => {
    for (const harness of ['omp', 'pi'] as const) {
      for (const type of CORE_TURN_TYPES) {
        expect(vocabulary[harness].types, `${harness} lost ${type}`).toContain(type)
      }
      expect(vocabulary[harness].types).toContain('response')
    }
  })

  it('lists each type once', () => {
    for (const harness of ['omp', 'pi'] as const) {
      const types = vocabulary[harness].types
      expect(new Set(types).size).toBe(types.length)
      for (const type of types) expect(type.trim()).toBe(type)
    }
  })
})
