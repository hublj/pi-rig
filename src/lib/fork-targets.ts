import type { TranscriptMessage } from '@/types/api'

/** Which native fork (OMP: branch) the user asked for, and where to fork. */
export type ForkMode = 'edit' | 'rewind' | 'regenerate' | 'branch'

export interface ForkRequest {
  mode: ForkMode
  /** Harness entry to fork before; always a user message. */
  entryId: string
  /** The user prompt to re-send or refill the composer with. */
  prompt?: string
}

function plainPrompt(message: TranscriptMessage): string {
  return message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

/**
 * The user turn that produced the assistant reply at `index`. The harness forks
 * before a user message, so an assistant action always targets the prompt above
 * it; a reply with no prompt above it (a sliced transcript) has no fork point.
 */
export function previousUserPrompt(messages: readonly TranscriptMessage[], index: number): { entryId: string; prompt: string } | undefined {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const message = messages[cursor]
    if (message.role !== 'user') continue
    const prompt = plainPrompt(message)
    return prompt ? { entryId: message.id, prompt } : undefined
  }
  return undefined
}

/**
 * The next user turn after the assistant reply at `index` is the branch point
 * that keeps this reply: forking before it ends the new session at the answer.
 * The last reply of a session has no such point.
 */
export function nextUserEntryId(messages: readonly TranscriptMessage[], index: number): string | undefined {
  for (let cursor = index + 1; cursor < messages.length; cursor += 1) {
    if (messages[cursor].role === 'user') return messages[cursor].id
  }
  return undefined
}
