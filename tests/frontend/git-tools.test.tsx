// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitToolsModal } from '../../src/components/inspector/GitToolsModal'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
const refresh = vi.fn()

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  refresh.mockReset()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
  delete (window as unknown as { pirig?: unknown }).pirig
})

function button(label: string, scope: ParentNode = document.body): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent?.trim() === label)
}

describe('GitToolsModal', () => {
  it('lists branches, switches one, and refreshes the panel', async () => {
    const branches = vi.fn()
      .mockResolvedValueOnce([{ name: 'main', current: true }, { name: 'dev', current: false }])
      .mockResolvedValueOnce([{ name: 'main', current: false }, { name: 'dev', current: true }])
    const switchBranch = vi.fn().mockResolvedValue({ ok: true, output: 'switched' })
    ;(window as unknown as { pirig: unknown }).pirig = { git: { branches, switchBranch } }

    await act(async () => { root.render(<GitToolsModal cwd="C:/repo" onClose={() => undefined} onRefreshGit={refresh} />) })
    expect(document.body.textContent).toContain('dev')

    await act(async () => { button('Switch')?.click() })
    expect(switchBranch).toHaveBeenCalledWith('C:/repo', 'dev')
    expect(refresh).toHaveBeenCalled()
    expect(branches).toHaveBeenCalledTimes(2)
  })

  it('saves and lists stashes', async () => {
    const stashList = vi.fn().mockResolvedValue([{ index: 0, message: 'wip', date: '2026-12-12' }])
    const stashSave = vi.fn().mockResolvedValue({ ok: true, output: 'saved' })
    ;(window as unknown as { pirig: unknown }).pirig = {
      git: { branches: vi.fn().mockResolvedValue([]), stashList, stashSave },
    }

    await act(async () => { root.render(<GitToolsModal cwd="C:/repo" onClose={() => undefined} onRefreshGit={refresh} />) })
    await act(async () => { button('Stash')?.click() })
    expect(stashList).toHaveBeenCalledWith('C:/repo')
    expect(document.body.textContent).toContain('wip')

    await act(async () => { button('Stash changes')?.click() })
    expect(stashSave).toHaveBeenCalledWith('C:/repo', undefined)
    expect(refresh).toHaveBeenCalled()
  })
})
