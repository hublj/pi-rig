// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/lib/data'
import { AgentSettings } from '../../src/pages/settings/AgentSettings'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

describe('AgentSettings subagents', () => {
  it('edits the Pi mode and the OMP enable switch from one section', () => {
    const onUpdate = vi.fn()
    act(() => root.render(<AgentSettings settings={{ ...DEFAULT_SETTINGS }} onUpdate={onUpdate} onRefreshHarnesses={async () => undefined} />))

    expect(container.textContent).toContain('Subagents')
    const piSelect = container.querySelector('select[aria-label="Pi subagents"]') as HTMLSelectElement
    expect(piSelect.value).toBe('full')

    act(() => {
      piSelect.value = 'economy'
      piSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onUpdate).toHaveBeenCalledWith({ piSubagentMode: 'economy' })

    const ompLabel = [...container.querySelectorAll('label')].find((label) => label.textContent?.includes('OMP subagents'))
    const ompToggle = ompLabel?.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(ompToggle.checked).toBe(true)
    act(() => {
      ompToggle.click()
    })
    expect(onUpdate).toHaveBeenCalledWith({ ompSubagentsEnabled: false })
  })
})
