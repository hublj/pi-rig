// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { EffortPicker } from '../../src/components/composer/EffortPicker'
import type { PrimeThinkingLevel } from '../../src/types/api'

const LEVELS: PrimeThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

it('lists every level the model reports and selects one from the anchored menu', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  try {
    act(() => root.render(<EffortPicker value="medium" levels={LEVELS} onChange={onChange} />))
    const trigger = host.querySelector<HTMLButtonElement>('.effort-picker__trigger')
    if (!trigger) throw new Error('Missing effort trigger')
    expect(trigger.textContent).toContain('Standard')

    act(() => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const options = host.querySelectorAll('.effort-picker__option')
    expect(options).toHaveLength(7)
    expect(host.querySelector('.effort-picker__heading')?.textContent).toContain('7 levels')

    const max = [...options].find((option) => option.textContent?.includes('Max'))
    if (!max) throw new Error('Missing Max option')
    act(() => { max.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(onChange).toHaveBeenCalledWith('max')
    expect(host.querySelector('.effort-picker__popover')).toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('moves through levels with arrow keys and commits with Enter', () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  try {
    act(() => root.render(<EffortPicker value="medium" levels={LEVELS} onChange={onChange} />))
    const trigger = host.querySelector<HTMLButtonElement>('.effort-picker__trigger')
    if (!trigger) throw new Error('Missing effort trigger')
    act(() => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const popover = host.querySelector<HTMLDivElement>('.effort-picker__popover')
    if (!popover) throw new Error('Missing effort popover')
    act(() => { popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    act(() => { popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(onChange).toHaveBeenCalledWith('high')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
