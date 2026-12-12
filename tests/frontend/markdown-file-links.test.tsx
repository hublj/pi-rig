// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownText } from '../../src/components/MarkdownText'
import { TranscriptActionsProvider, type TranscriptActions } from '../../src/components/transcript/actions'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement | null = null

afterEach(() => {
  host?.remove()
  host = null
})

function render(text: string, actions: TranscriptActions): HTMLDivElement {
  host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => {
    root.render(createElement(TranscriptActionsProvider, { value: actions }, createElement(MarkdownText, { text })))
  })
  return host
}

function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

describe('Markdown transcript links', () => {
  it('turns an absolute file path in inline code into a clickable file chip', () => {
    const openPath = vi.fn()
    const element = render('Output: `D:\\reports\\summary.pdf`', { openPath })

    const chip = element.querySelector('.markdown-local-file')
    expect(chip?.textContent).toContain('summary.pdf')
    click(chip!)
    expect(openPath).toHaveBeenCalledWith('D:\\reports\\summary.pdf')
  })

  it('opens a local Markdown link instead of rendering it as unsupported', () => {
    const openPath = vi.fn()
    const element = render('[report](file:///D:/reports/summary.pdf)', { openPath })

    const chip = element.querySelector('.markdown-local-file')
    expect(chip?.textContent).toContain('report')
    click(chip!)
    expect(openPath).toHaveBeenCalledWith('D:/reports/summary.pdf')
  })

  it('opens a web link through the transcript browser action', () => {
    const openLink = vi.fn()
    const element = render('[docs](https://example.com/guide)', { openLink })

    const link = element.querySelector('a')!
    click(link)
    expect(openLink).toHaveBeenCalledWith('https://example.com/guide')
  })

  it('turns an absolute image path into a clickable image chip', () => {
    const openPath = vi.fn()
    const element = render('![shot](D:/tmp/shot.png)', { openPath })

    const chip = element.querySelector('.markdown-local-file--image')
    expect(chip?.textContent).toContain('shot')
    click(chip!)
    expect(openPath).toHaveBeenCalledWith('D:/tmp/shot.png')
  })
})
