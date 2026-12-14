/**
 * PiRig subagent prompt trimming for OMP.
 *
 * OMP always appends the parent's full default prompt to every `task` child and
 * exposes no setting to turn that off, so a child inherits the whole preamble,
 * the skill listing and the project rules on every launch. On a 36k-character
 * prompt that is the bulk of the input bill for a child that usually runs one
 * short errand.
 *
 * `before_agent_start` carries `ctx.agent.kind`, which is `"sub"` inside a
 * child and `"main"` in the parent, so the replacement can be scoped exactly to
 * children. The returned `systemPrompt` replaces the prompt for that turn; tool
 * definitions and the assignment arrive separately and stay intact.
 *
 * Registered unconditionally so the host surface stays stable; the handler is a
 * no-op unless PiRig turns trimming on.
 */

import { readFileSync } from 'node:fs'

interface PromptApi {
  on?(event: string, handler: (payload: unknown, context: unknown) => unknown): void
}

/**
 * Enough for a child to know what it is and when to stop. Deliberately says
 * nothing about tools, skills or project conventions: those live in the
 * assignment and in the tool definitions the harness always sends.
 *
 * This is only the fallback: PiRig points PIRIG_OMP_SUBAGENT_PROMPT_FILE at an
 * editable copy in the user data directory, and that file wins whenever it has
 * any text. Reading it per launch means edits land without restarting anything.
 */
const MINIMAL_PROMPT = [
  'You are a subagent launched by a parent session.',
  'Complete the task in your assignment using the tools you have, then reply with a short result.',
  'Nobody reads anything except that result: do not ask questions, do not narrate.',
].join(' ')

function promptForThisChild(): string {
  const path = process.env.PIRIG_OMP_SUBAGENT_PROMPT_FILE
  if (path) {
    try {
      const text = readFileSync(path, 'utf8').trim()
      if (text) return text
    } catch {
      // A missing or unreadable file falls back to the built-in text.
    }
  }
  return MINIMAL_PROMPT
}

export default function ompWorkSubagentPrompt(pi: PromptApi): void {
  pi.on?.('before_agent_start', (_payload, context) => {
    if (process.env.PIRIG_OMP_SUBAGENT_MINIMAL_PROMPT !== '1') return undefined
    const agent = (context as { agent?: { kind?: unknown } } | undefined)?.agent
    if (agent?.kind !== 'sub') return undefined
    return { systemPrompt: promptForThisChild() }
  })
}