import { describe, expect, it } from 'vitest'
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
