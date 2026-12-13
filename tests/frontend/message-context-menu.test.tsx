// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageContextMenu } from '../../src/components/transcript/MessageContextMenu'
import { COMPOSER_INSERT_EVENT } from '../../src/lib/composer-insert'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let inserts: string[]
let listener: (event: Event) => void

beforeEach(() => {
  inserts = []
  listener = (event) => {
    inserts.push((event as CustomEvent<{ text: string }>).detail.text)
  }
  window.addEventListener(COMPOSER_INSERT_EVENT, listener)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  window.removeEventListener(COMPOSER_INSERT_EVENT, listener)
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

function renderMenu(text: string, onClose: () => void): { content: HTMLDivElement; close: () => void } {
  const content = document.createElement('div')
  content.textContent = text
  document.body.append(content)
  act(() => root.render(<MessageContextMenu menu={{ x: 12, y: 24, text, content }} onClose={onClose} />))
  return { content, close: onClose }
}

function item(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('.message-menu button')].find((candidate) => candidate.textContent?.trim() === label)
  if (!button) throw new Error(`menu item not rendered: ${label}`)
  return button
}

describe('message context menu', () => {
  it('quotes the menu text into the composer and closes', () => {
    const onClose = vi.fn()
    renderMenu('First line\nSecond line', onClose)

    act(() => item('Quote').click())

    expect(inserts).toEqual(['> First line\n> Second line'])
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('copies the menu text through the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    renderMenu('copy me', vi.fn())

    await act(async () => {
      item('Copy').click()
    })

    expect(writeText).toHaveBeenCalledWith('copy me')
  })

  it('selects the message content for Select All', () => {
    const { content } = renderMenu('select me', vi.fn())
    document.body.append(content)
    act(() => item('Select All').click())

    expect(window.getSelection()?.toString()).toBe('select me')
  })
})
