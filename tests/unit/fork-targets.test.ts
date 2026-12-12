import { describe, expect, it } from 'vitest'
import { nextUserEntryId, previousUserPrompt } from '../../src/lib/fork-targets'
import type { TranscriptMessage } from '../../src/types/api'

function user(id: string, ...texts: string[]): TranscriptMessage {
  return { id, role: 'user', parts: texts.map((text) => ({ type: 'text', text })) }
}

function assistant(id: string): TranscriptMessage {
  return { id, role: 'assistant', parts: [{ type: 'text', text: `reply ${id}` }] }
}

const messages: TranscriptMessage[] = [user('u1', 'first prompt'), assistant('a1'), user('u2', 'second', 'prompt'), assistant('a2')]

describe('fork targets', () => {
  it('finds the user turn above a reply', () => {
    expect(previousUserPrompt(messages, 1)).toEqual({ entryId: 'u1', prompt: 'first prompt' })
    expect(previousUserPrompt(messages, 3)).toEqual({ entryId: 'u2', prompt: 'second\nprompt' })
  })

  it('has no fork point above the first reply of a sliced transcript', () => {
    expect(previousUserPrompt([assistant('a0')], 0)).toBeUndefined()
    expect(previousUserPrompt(messages, 0)).toBeUndefined()
  })

  it('branches a reply before the next user turn', () => {
    expect(nextUserEntryId(messages, 1)).toBe('u2')
  })

  it('has no branch point after the last reply', () => {
    expect(nextUserEntryId(messages, 3)).toBeUndefined()
  })

  it('skips a prompt with no text, since there is nothing to refill', () => {
    const imageOnly: TranscriptMessage[] = [{ id: 'u1', role: 'user', parts: [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }] }, assistant('a1')]
    expect(previousUserPrompt(imageOnly, 1)).toBeUndefined()
  })
})
