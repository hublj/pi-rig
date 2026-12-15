// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../src/lib/i18n'
import { KernelSettings } from '../../src/pages/settings/KernelSettings'
import type { KernelHealth } from '../../src/types/api'

const report: KernelHealth = {
  id: 'omp',
  productName: 'OMP',
  agentName: 'OMP',
  found: true,
  path: 'D:\\OMP\\omp.exe',
  version: '1.2.3',
  checks: [
    { id: 'discovery', ok: true, detail: 'D:\\OMP\\omp.exe' },
    { id: 'version', ok: true, detail: '1.2.3' },
    { id: 'flags', ok: false, detail: 'missing adapter flags: --resume' },
    { id: 'handshake', ok: true, detail: 'response frame received' },
  ],
  detail: 'OMP 1.2.3; RPC handshake ok.',
}

describe('kernel settings section', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('loads reports on mount and renders path, version and each check', async () => {
    const onHealth = vi.fn(async () => [report])
    await act(async () => { root.render(<I18nProvider preference="en"><KernelSettings onHealth={onHealth} /></I18nProvider>) })
    expect(onHealth).toHaveBeenCalledWith(false)
    expect(container.textContent).toContain('Kernel health')
    expect(container.textContent).toContain('D:\\OMP\\omp.exe')
    expect(container.textContent).toContain('1.2.3')
    expect(container.textContent).toContain('missing adapter flags: --resume')
    expect(container.textContent).toContain('Needs attention')
    expect(container.querySelectorAll('.kernel-check.is-bad')).toHaveLength(1)
  })

  it('forces a fresh report from the re-check button', async () => {
    const onHealth = vi.fn(async () => [report])
    await act(async () => { root.render(<I18nProvider preference="en"><KernelSettings onHealth={onHealth} /></I18nProvider>) })
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Re-check'))!
    await act(async () => { button.click() })
    expect(onHealth).toHaveBeenLastCalledWith(true)
  })

  it('explains the desktop-only boundary when no bridge call is provided', async () => {
    await act(async () => { root.render(<I18nProvider preference="en"><KernelSettings /></I18nProvider>) })
    expect(container.textContent).toContain('desktop app')
    expect(container.querySelector('.kernel-list')).toBeNull()
  })

  it('surfaces a failed report inline without dropping the section', async () => {
    const onHealth = vi.fn(async () => { throw new Error('kernel probe exploded') })
    await act(async () => { root.render(<I18nProvider preference="en"><KernelSettings onHealth={onHealth} /></I18nProvider>) })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('kernel probe exploded')
    expect(container.textContent).toContain('Kernel health')
  })
})