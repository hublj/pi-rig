// @vitest-environment jsdom

import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PIRIG_MASCOT_SRC } from '../../src/lib/assets'
import { PiRigMark } from '../../src/components/ui'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('renderer asset paths', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })
  afterEach(() => { act(() => root.unmount()); container.remove() })

  async function renderedMascotUrl(element: ReactElement): Promise<string> {
    await act(async () => { root.render(element) })
    const src = container.querySelector('img[src$="pirig-mascot.png"]')?.getAttribute('src') ?? ''
    return src
  }

  it('uses the bundled mascot import for the app mark', async () => {
    expect(await renderedMascotUrl(<PiRigMark size={48} />)).toBe(PIRIG_MASCOT_SRC)
  })
})
