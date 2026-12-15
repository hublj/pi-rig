import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The context-prefix reporter is the only harness-neutral source of the prompt
 * split: no RPC command exposes it on every kernel, so the extension measures
 * the exact `systemPrompt` each harness is about to send. These cases pin the
 * split arithmetic against the shapes the three kernels actually produce.
 */

interface PrefixSection { kind: string; chars: number }
interface Captured { customType: string; data: { version: number; sections: PrefixSection[] } }

interface HostApi {
  on(event: string, handler: (event: { systemPrompt?: unknown }) => unknown): void
  getAllTools(): Array<{ name: string; description: string; parameters: unknown }>
  appendEntry(customType: string, data?: unknown): void
}

async function loadReporter() {
  const url = pathToFileURL(join(process.cwd(), 'assets', 'extensions', 'omp-work-context-prefix.ts')).href
  const factory = (await import(url)).default as (api: HostApi) => void
  const entries: Captured[] = []
  const handlers: Array<(event: { systemPrompt?: unknown }) => unknown> = []
  let tools: HostApi['getAllTools'] = () => []
  const api: HostApi = {
    on: (_event, handler) => { handlers.push(handler) },
    getAllTools: () => tools(),
    appendEntry: (customType, data) => { entries.push({ customType, data: data as Captured['data'] }) },
  }
  factory(api)
  return {
    entries,
    setTools: (next: HostApi['getAllTools']) => { tools = next },
    send: async (systemPrompt: unknown) => { for (const handler of handlers) await handler({ systemPrompt }) },
  }
}

describe('context-prefix reporter', () => {
  it('splits an OMP prompt by its block markers and adds the loadout', async () => {
    const reporter = await loadReporter()
    reporter.setTools(() => [{ name: 'read', description: 'Read a file.', parameters: { type: 'object' } }])
    const prompt = [
      'You are a coding agent.',
      '<skills><skill name="a">alpha</skill></skills>',
      '<project-context><repo-rules>rules</repo-rules></project-context>',
    ].join('\n')
    await reporter.send(prompt)

    expect(reporter.entries).toHaveLength(1)
    const { customType, data } = reporter.entries[0]
    expect(customType).toBe('pirig-context-prefix')
    expect(data.version).toBe(1)
    const byKind = new Map(data.sections.map((section) => [section.kind, section.chars]))
    const skills = '<skills><skill name="a">alpha</skill></skills>'.length
    const instructions = '<project-context><repo-rules>rules</repo-rules></project-context>'.length
    expect(byKind.get('skills')).toBe(skills)
    expect(byKind.get('instructions')).toBe(instructions)
    // Everything the harness did not mark stays in the preamble, so the prompt
    // pieces always add back up to the exact prompt that was sent.
    expect(byKind.get('prompt')).toBe(prompt.length - skills - instructions)
    expect(byKind.get('tools')).toBeGreaterThan(0)
  })

  it('splits a harness prompt by its Markdown headings', async () => {
    const reporter = await loadReporter()
    const prompt = [
      'Base instructions.',
      '<available_skills><skill>one</skill></available_skills>',
      '# Project Context',
      'AGENTS.md body',
      'Current date: 2026-12-10',
      'Trailing note.',
    ].join('\n')
    await reporter.send(prompt)

    const byKind = new Map(reporter.entries[0].data.sections.map((section) => [section.kind, section.chars]))
    expect(byKind.get('skills')).toBe('<available_skills><skill>one</skill></available_skills>'.length)
    // The headed section stops at the harness's own terminator, not at EOF.
    expect(byKind.get('instructions')).toBe('# Project Context\nAGENTS.md body\n'.length)
    expect(byKind.get('tools')).toBeUndefined()
  })

  it('counts a nested <available_skills> block once', async () => {
    const reporter = await loadReporter()
    const block = '<skills>\n<available_skills><skill>one</skill></available_skills>\n</skills>'
    const prompt = ['Base instructions.', block, 'Trailing note.'].join('\n')
    await reporter.send(prompt)

    const byKind = new Map(reporter.entries[0].data.sections.map((section) => [section.kind, section.chars]))
    expect(byKind.get('skills')).toBe(block.length)
    expect(byKind.get('prompt')).toBe(prompt.length - block.length)
  })

  it('records nothing for a prompt it cannot measure, and repeats no identical reading', async () => {
    const reporter = await loadReporter()
    await reporter.send(undefined)
    await reporter.send('')
    expect(reporter.entries).toHaveLength(0)

    await reporter.send('Only a preamble.')
    await reporter.send('Only a preamble.')
    expect(reporter.entries).toHaveLength(1)

    await reporter.send('A different preamble.')
    expect(reporter.entries).toHaveLength(2)
  })

  it('accepts the array form OMP reports and joins it the way the wire does', async () => {
    const reporter = await loadReporter()
    await reporter.send(['First part.', '<skills>x</skills>'])
    const byKind = new Map(reporter.entries[0].data.sections.map((section) => [section.kind, section.chars]))
    expect(byKind.get('skills')).toBe('<skills>x</skills>'.length)
    expect(byKind.get('prompt')).toBe('First part.'.length)
  })
})
