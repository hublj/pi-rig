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

describe('settings schema surface opacity', () => {
  it('keeps a bounded integer and falls back otherwise', () => {
    expect(parseSettings({ surfaceOpacity: 0 }).surfaceOpacity).toBe(0)
    expect(parseSettings({ surfaceOpacity: 37 }).surfaceOpacity).toBe(37)
    expect(parseSettings({ surfaceOpacity: 101 }).surfaceOpacity).toBe(DEFAULT_SETTINGS.surfaceOpacity)
    expect(parseSettings({ surfaceOpacity: 12.5 }).surfaceOpacity).toBe(DEFAULT_SETTINGS.surfaceOpacity)
    expect(parseSettings({ surfaceOpacity: '40' }).surfaceOpacity).toBe(DEFAULT_SETTINGS.surfaceOpacity)
    expect(parseSettings({}).surfaceOpacity).toBe(100)
  })
})

describe('settings schema compaction token cap', () => {
  it('accepts the offered caps and falls back to 20K otherwise', () => {
    expect(parseSettings({ compactTokenCap: 10_000 }).compactTokenCap).toBe(10_000)
    expect(parseSettings({ compactTokenCap: 20_000 }).compactTokenCap).toBe(20_000)
    expect(parseSettings({ compactTokenCap: 30_000 }).compactTokenCap).toBe(30_000)
    expect(parseSettings({ compactTokenCap: 15_000 }).compactTokenCap).toBe(DEFAULT_SETTINGS.compactTokenCap)
    expect(parseSettings({ compactTokenCap: '20000' }).compactTokenCap).toBe(DEFAULT_SETTINGS.compactTokenCap)
    expect(parseSettings({}).compactTokenCap).toBe(20_000)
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

describe('settings schema image endpoints', () => {
  const good = { id: 'sensenova', label: '日日新', protocol: 'openai-images', baseUrl: 'https://token.sensenova.cn/v1', models: ['sensenova-u1-fast'] }

  it('keeps well-formed endpoints and normalizes model lists', () => {
    const settings = parseSettings({
      mediaEndpoints: [good, { ...good, id: 'ark', models: [' sensenova-u1-pro ', 'sensenova-u1-pro', ''] }],
    })
    expect(settings.mediaEndpoints).toEqual([
      { ...good, models: ['sensenova-u1-fast'] },
      { ...good, id: 'ark', models: ['sensenova-u1-pro'] },
    ])
  })

  it('drops unsupported protocols, duplicate ids, and non-http endpoints', () => {
    const settings = parseSettings({
      mediaEndpoints: [
        good,
        { ...good, id: 'SENSENOVA' },
        { ...good, id: 'other', protocol: 'midjourney' },
        { ...good, id: 'file-one', baseUrl: 'file:///tmp/key' },
      ],
    })
    expect(settings.mediaEndpoints).toEqual([{ ...good, models: ['sensenova-u1-fast'] }])
  })

  it('keeps custom protocol templates whose base URL is still blank', () => {
    const settings = parseSettings({
      mediaEndpoints: [
        good,
        { id: 'custom-openai', label: '自定义', protocol: 'openai-images', baseUrl: '', models: [] },
        { id: 'custom-gemini', label: '自定义', protocol: 'gemini', baseUrl: '', models: [] },
      ],
    })
    expect(settings.mediaEndpoints.map((entry) => entry.id)).toEqual(['sensenova', 'custom-openai', 'custom-gemini'])
  })

  it('clears a target that no longer matches the surviving endpoint', () => {
    expect(parseSettings({ mediaEndpoints: [good], mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' } }).mediaImage)
      .toEqual({ endpointId: 'sensenova', model: 'sensenova-u1-fast' })
    expect(parseSettings({ mediaEndpoints: [good], mediaImage: { endpointId: 'sensenova', model: 'gpt-image-1' } }).mediaImage)
      .toEqual({ endpointId: '', model: '' })
    expect(parseSettings({ mediaImage: { endpointId: 'ghost', model: 'x' } }).mediaImage).toEqual({ endpointId: '', model: '' })
  })
})
