/**
 * PiRig context-prefix reporter.
 *
 * The context breakdown needs to know how much of the window the prompt prefix
 * takes, split into the pieces a user can act on: the preamble, the tool
 * definitions, the skill listing, and the instruction files. No harness
 * exposes that split as a command — the runtime event stream carries no
 * system prompt, and the RPC surface differs per harness (the legacy harness's RPC mode has
 * no get_system_prompt at all). The one kernel-neutral source is the extension
 * hook `before_agent_start`, which every harness calls with the exact
 * `systemPrompt` it is about to send, and `getAllTools`, which reports the
 * loadout.
 *
 * The measurement is written with `appendEntry` as a custom record, so the
 * desktop reads it through the session file it already parses. `appendEntry`
 * stores only `data`: no `content`, no `display`, so the record never enters
 * the model context and costs nothing.
 *
 * Loaded by the legacy harness, OMP, and pi alike, so it must stay self-contained:
 * no imports from the app, and no assumption that a harness provides a hook.
 */

interface PrefixSection {
  kind: 'prompt' | 'tools' | 'skills' | 'instructions'
  chars: number
}

interface ToolInfo {
  name?: unknown
  description?: unknown
  parameters?: unknown
}

interface PrefixApi {
  on?(event: string, handler: (event: { systemPrompt?: unknown }) => unknown): void
  getAllTools?(): ToolInfo[]
  appendEntry?(customType: string, data?: unknown): void
}

const CUSTOM_TYPE = 'pirig-context-prefix'
const VERSION = 1

/** Block tags each harness wraps its own extra prompt sections in. */
const SKILL_BLOCKS = [['<skills>', '</skills>'], ['<available_skills>', '</available_skills>']]
const INSTRUCTION_BLOCKS = [['<project-context>', '</project-context>']]
const INSTRUCTION_HEADING = '# Project Context'
const INSTRUCTION_END = 'Current date:'

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  let joined = ''
  for (const part of value) if (typeof part === 'string') joined += part
  return joined
}

function blockChars(text: string, open: string, close: string): number {
  const start = text.indexOf(open)
  if (start < 0) return 0
  const end = text.indexOf(close, start + open.length)
  // A missing close tag means the prompt shape changed. Counting everything to
  // the end of the prompt as one section reports a wildly inflated number and
  // hides the rest of the split, so leave it out instead.
  if (end < 0) return 0
  return end + close.length - start
}

/**
 * A Markdown-headed section: from the heading to the first marker after it,
 * or to the end when the harness appends nothing else.
 */
function headingChars(text: string, heading: string, terminator: string): number {
  const start = text.indexOf(heading)
  if (start < 0) return 0
  const end = text.indexOf(terminator, start + heading.length)
  return (end < 0 ? text.length : end) - start
}

function toolsChars(tools: ToolInfo[] | undefined): number {
  if (!Array.isArray(tools)) return 0
  let total = 0
  for (const tool of tools) {
    if (typeof tool?.name === 'string') total += tool.name.length
    if (typeof tool.description === 'string') total += tool.description.length
    if (tool.parameters !== undefined) {
      try {
        const serialized = JSON.stringify(tool.parameters)
        if (typeof serialized === 'string') total += serialized.length
      } catch { /* a schema that cannot serialize contributes its name only */ }
    }
  }
  return total
}

/**
 * Splits the wire prompt into the pieces a user can act on. Anything the
 * harness did not mark stays in `prompt`, so the sections always add up to the
 * prompt the model actually received.
 */
function sectionsFor(prompt: string, tools: ToolInfo[] | undefined): PrefixSection[] {
  let skills = 0
  // One harness wraps the skill list in <skills> and the next in
  // <available_skills>, and some emit the second inside the first. Count the
  // outer block once instead of summing overlapping ranges.
  for (const [open, close] of SKILL_BLOCKS) {
    const chars = blockChars(prompt, open, close)
    if (chars > 0) { skills = chars; break }
  }
  let instructions = 0
  for (const [open, close] of INSTRUCTION_BLOCKS) instructions += blockChars(prompt, open, close)
  if (instructions === 0) instructions = headingChars(prompt, INSTRUCTION_HEADING, INSTRUCTION_END)
  const sections: PrefixSection[] = []
  const preamble = prompt.length - skills - instructions
  if (preamble > 0) sections.push({ kind: 'prompt', chars: preamble })
  const toolChars = toolsChars(tools)
  if (toolChars > 0) sections.push({ kind: 'tools', chars: toolChars })
  if (skills > 0) sections.push({ kind: 'skills', chars: skills })
  if (instructions > 0) sections.push({ kind: 'instructions', chars: instructions })
  return sections
}

function fingerprint(sections: PrefixSection[]): string {
  return sections.map((section) => `${section.kind}:${section.chars}`).join('|')
}

export default function (pi: PrefixApi): void {
  if (typeof pi.on !== 'function' || typeof pi.appendEntry !== 'function') return
  // The prefix is stable for a session; only a real change is worth a record.
  let lastKey = ''
  pi.on('before_agent_start', (event) => {
    try {
      const prompt = textOf(event?.systemPrompt)
      if (!prompt) return undefined
      let tools: ToolInfo[] | undefined
      try { tools = typeof pi.getAllTools === 'function' ? pi.getAllTools() : undefined } catch { tools = undefined }
      const sections = sectionsFor(prompt, tools)
      if (sections.length === 0) return undefined
      const key = fingerprint(sections)
      if (key === lastKey) return undefined
      lastKey = key
      pi.appendEntry?.(CUSTOM_TYPE, { version: VERSION, sections })
    } catch { /* a reporting failure must never disturb the turn */ }
    return undefined
  })
}
