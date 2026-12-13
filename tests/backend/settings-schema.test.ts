import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/lib/default-settings'
import { parseSettings } from '../../electron/main/store/settings-schema'

describe('settings schema browser home', () => {
  it('migrates the old Google default to Bing', () => {
    expect(parseSettings({ browserHome: 'https://www.google.com/' }).browserHome).toBe('https://www.bing.com/')
    expect(parseSettings({ browserHome: 'https://www.google.com' }).browserHome).toBe('https://www.bing.com/')
  })

  it('keeps an explicit non-default home page', () => {
    expect(parseSettings({ browserHome: 'https://example.com/work' }).browserHome).toBe('https://example.com/work')
  })
})

describe('settings schema model routing', () => {
  it('keeps valid model keys and resets malformed routes per harness', () => {
    const settings = parseSettings({
      modelRouting: {
        omp: { main: 'openai/gpt-5.6-luna', subsession: '', subagent: 'not-a-model' },
        pi: 'broken',
      },
    })
    expect(settings.modelRouting.omp).toEqual({ main: 'openai/gpt-5.6-luna', subsession: '', subagent: '' })
    expect(settings.modelRouting.pi).toEqual(DEFAULT_SETTINGS.modelRouting.pi)
  })
})
