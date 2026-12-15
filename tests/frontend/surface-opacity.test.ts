import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The transparency knob is one CSS variable. Every participating surface must
// derive from it so 0% leaves only text over the wallpaper and 100% keeps the
// solid theme. These assertions pin the wiring in the source stylesheets.
describe('shared surface opacity', () => {
  const base = readFileSync('src/styles/base.css', 'utf8')
  const transcript = readFileSync('src/styles/transcript.css', 'utf8')
  const composer = readFileSync('src/styles/composer.css', 'utf8')
  const fleet = readFileSync('src/styles/child-history.css', 'utf8')

  const token = (name: string) => base.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1] ?? ''

  it('keeps bubbles, the composer and the footer on the one opacity knob', () => {
    for (const name of ['chat-user-surface', 'chat-assistant-surface', 'chat-assistant-border', 'composer-surface', 'composer-border', 'composer-note-surface']) {
      expect(token(name), name).toContain('var(--surface-opacity)')
    }
    expect(transcript).toContain('background: var(--chat-user-surface)')
    expect(transcript).toContain('background: var(--chat-assistant-surface)')
    expect(composer).toContain('background: var(--composer-surface)')
    expect(composer).toContain('background: var(--composer-note-surface)')
  })

  it('fades the child agent fleet with the same knob', () => {
    for (const name of ['child-agents-surface', 'child-agent-surface', 'child-agent-border', 'child-agent-line']) {
      expect(token(name), name).toContain('var(--surface-opacity)')
    }
    // The block rests on the subtle layer; tiles, root chip and badges are raised.
    expect(token('child-agents-surface')).toContain('var(--surface-subtle)')
    expect(token('child-agent-surface')).toContain('var(--surface-raised)')
    expect(fleet).toMatch(/\.child-agents\s*\{[^}]*background:\s*var\(--child-agents-surface\)/)
    expect(fleet).toMatch(/\.child-agent\s*\{[^}]*background:\s*var\(--child-agent-surface\)/)
    expect(fleet).toMatch(/\.child-agents__root\s*\{[^}]*background:\s*var\(--child-agent-surface\)/)
    expect(fleet).toMatch(/\.child-agent-badge\s*\{[^}]*background:\s*var\(--child-agent-surface\)/)
    // Connectors and the idle ring fade too, so 0% leaves no stray grey bars.
    expect(fleet).toContain('background: var(--child-agent-line)')
    expect(fleet).toContain('border: 2px solid var(--child-agent-line)')
  })
})