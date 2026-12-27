// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GalleryPanel } from '../../src/components/inspector/GalleryPanel'
import { collectGeneratedImages, eventGeneratedImagePaths } from '../../src/lib/generated-images'
import type { TranscriptMessage } from '../../src/types/api'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const messages: TranscriptMessage[] = [
  {
    id: 'turn-1',
    role: 'assistant',
    parts: [
      { type: 'toolCall', id: 'call-1', name: 'pirig_image_generate' },
      { type: 'toolResult', name: 'pirig_image_generate', text: 'Saved 1024x1024 image (12 KB) with model from endpoint:\nC:\\work\\pirig-images\\first.png' },
      { type: 'toolCall', id: 'call-2', name: 'pirig_image_generate' },
      { type: 'toolResult', name: 'pirig_image_generate', isError: true, text: 'Image generation failed: C:\\work\\pirig-images\\broken.png' },
    ],
  },
  {
    id: 'turn-2',
    role: 'assistant',
    parts: [
      { type: 'toolCall', id: 'call-3', name: 'pirig_image_generate' },
      { type: 'toolResult', name: 'pirig_image_generate', text: 'Saved 2 images with model from endpoint:\nC:\\Users\\Jane Doe\\work\\pirig-images\\second.png\nC:\\work\\pirig-images\\third.jpg' },
    ],
  },
]

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1 })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  container = document.createElement('div')
  container.className = 'app-shell'
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  delete (window as { pirig?: unknown }).pirig
  vi.unstubAllGlobals()
})

function mockImages(readImage: (path: string) => Promise<unknown>) {
  Object.defineProperty(window, 'pirig', { configurable: true, value: { media: { readImage } } })
}

describe('generated image collection', () => {
  it('collects successful image-tool output from every turn and ignores failed calls', () => {
    expect(collectGeneratedImages(messages).map((image) => image.path)).toEqual([
      'C:\\work\\pirig-images\\first.png',
      'C:\\Users\\Jane Doe\\work\\pirig-images\\second.png',
      'C:\\work\\pirig-images\\third.jpg',
    ])
  })

  it('recognises a finished image-generation event only when it succeeded', () => {
    const result = { content: [{ type: 'text', text: 'Saved image:\nC:\\work\\pirig-images\\new.png' }] }
    expect(eventGeneratedImagePaths({ type: 'tool_execution_end', toolName: 'pirig_image_generate', result })).toEqual(['C:\\work\\pirig-images\\new.png'])
    expect(eventGeneratedImagePaths({ type: 'tool_execution_end', toolName: 'pirig_image_generate', isError: true, result })).toEqual([])
    expect(eventGeneratedImagePaths({ type: 'tool_execution_end', toolName: 'read_files', result })).toEqual([])
  })
})

describe('GalleryPanel', () => {
  it('shows the newest generated image and switches with wheel or arrows', async () => {
    const readImage = vi.fn(async (path: string) => ({
      name: path.split('\\').at(-1),
      dataUrl: `data:image/png;base64,${path.split('\\').at(-1)}`,
      width: 1024,
      height: 1024,
    }))
    mockImages(readImage)

    await act(async () => { root.render(<GalleryPanel messages={messages} onRevealPath={() => undefined}/>) })
    await act(async () => { await Promise.resolve() })

    expect(container.textContent).toContain('third.jpg')
    expect(container.textContent).toContain('3 / 3')
    expect((container.querySelector('.gallery-stage__image') as HTMLImageElement).src).toContain('third.jpg')

    const stage = container.querySelector('.gallery-stage') as HTMLDivElement
    await act(async () => { stage.dispatchEvent(new WheelEvent('wheel', { deltaY: -80, bubbles: true, cancelable: true })) })
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toContain('second.png')
    expect(container.textContent).toContain('2 / 3')

    await act(async () => { (container.querySelector('[aria-label="Next image"]') as HTMLButtonElement).click() })
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toContain('third.jpg')

    const previous = container.querySelector('[aria-label="Previous image"]') as HTMLButtonElement
    await act(async () => { previous.click() })
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toContain('second.png')
  })

  it('opens a lightbox with zoom controls and reports missing files', async () => {
    mockImages(vi.fn(async (path: string) => path.includes('first') ? null : {
      name: path.split('\\').at(-1),
      dataUrl: 'data:image/png;base64,AAAA',
      width: 800,
      height: 600,
    }))

    await act(async () => { root.render(<GalleryPanel messages={messages} onRevealPath={() => undefined}/>) })
    await act(async () => { await Promise.resolve() })

    await act(async () => { (container.querySelector('.gallery-stage__preview') as HTMLButtonElement).click() })
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).not.toBeNull()
    await act(async () => { (dialog.querySelector('[aria-label="Zoom in"]') as HTMLButtonElement).click() })
    expect((dialog.querySelector('.gallery-lightbox__zoom') as HTMLSpanElement).textContent).toBe('125%')
    expect((dialog.querySelector('.gallery-lightbox__image') as HTMLImageElement).style.width).toBe('1000px')

    let previousInLightbox = dialog.querySelector('.gallery-lightbox__nav.is-previous') as HTMLButtonElement
    await act(async () => { previousInLightbox.click() })
    await act(async () => { await Promise.resolve() })
    previousInLightbox = document.querySelector('.gallery-lightbox__nav.is-previous') as HTMLButtonElement
    await act(async () => { previousInLightbox.click() })
    await act(async () => { await Promise.resolve() })
    expect(container.textContent).toContain('first.png')
    expect(container.textContent).toContain('could not be read')
  })
})