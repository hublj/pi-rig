import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ session: { fromPartition: vi.fn(), defaultSession: {} } }))

import { SettingsService } from '../../electron/main/settings'
import { JsonStateStore } from '../../electron/main/store'
import { parseSettings } from '../../electron/main/store/settings-schema'
import { BUILTIN_TTS_ENDPOINTS, DEFAULT_SETTINGS } from '../../src/lib/default-settings'

const presetCopy = (): typeof BUILTIN_TTS_ENDPOINTS =>
  BUILTIN_TTS_ENDPOINTS.map((entry) => ({ ...entry, voices: [...entry.voices], models: [...entry.models] }))

describe('settings schema speech', () => {
  const endpoint = {
    id: 'local',
    label: '本地语音',
    protocol: 'openai-speech',
    baseUrl: 'http://127.0.0.1:8880/v1',
    voice: 'zh-CN-XiaoxiaoNeural',
    model: '',
    voices: [],
    models: [],
    needsKey: false,
    builtin: false,
  }

  it('defaults to the built-in Microsoft engine with auto-read off', () => {
    const settings = parseSettings({})
    expect(settings.tts).toEqual(DEFAULT_SETTINGS.tts)
    expect(settings.tts.engine).toBe('edge')
    expect(settings.tts.autoRead).toBe(false)
  })

  it('ships the three provider presets even from an empty file', () => {
    const settings = parseSettings({})
    expect(settings.ttsEndpoints.map((entry) => entry.id)).toEqual(['mimo', 'dashscope', 'volc'])
    expect(settings.ttsEndpoints.every((entry) => entry.builtin)).toBe(true)
    expect(settings.ttsEndpoints.map((entry) => entry.protocol)).toEqual(['mimo-chat', 'dashscope-tts', 'volc-tts'])
  })

  it('keeps a bounded rate and pitch', () => {
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, rate: 50, pitch: -30 } }).tts.rate).toBe(50)
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, rate: 50, pitch: -30 } }).tts.pitch).toBe(-30)
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, rate: 500 } }).tts.rate).toBe(DEFAULT_SETTINGS.tts.rate)
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, pitch: -51 } }).tts.pitch).toBe(DEFAULT_SETTINGS.tts.pitch)
  })

  it('rejects an unknown engine and falls back', () => {
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, engine: 'espeak' } }).tts.engine).toBe('edge')
  })

  // 1.1 named this engine after one protocol; the file on disk may still say so.
  it('upgrades the old openai-speech engine name to endpoint', () => {
    const stored = { ttsEndpoints: [endpoint], tts: { ...DEFAULT_SETTINGS.tts, engine: 'openai-speech', endpointId: 'local' } }
    expect(parseSettings(stored).tts.engine).toBe('endpoint')
  })

  // Reaching for an endpoint that is gone would only fail at speak time.
  it('falls back to Edge when the endpoint engine has no endpoint', () => {
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, engine: 'endpoint', endpointId: '' } }).tts.engine).toBe('edge')
    expect(parseSettings({ tts: { ...DEFAULT_SETTINGS.tts, engine: 'endpoint', endpointId: 'gone' } }).tts.engine).toBe('edge')
  })

  it('keeps a well-formed endpoint and drops a malformed one', () => {
    const settings = parseSettings({ ttsEndpoints: [endpoint, { ...endpoint, id: 'Bad Id', baseUrl: 'not a url' }] })
    const added = settings.ttsEndpoints.filter((entry) => !entry.builtin)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ id: 'local', baseUrl: 'http://127.0.0.1:8880/v1', needsKey: false })
  })

  it('restores a preset that the stored file dropped', () => {
    const settings = parseSettings({ ttsEndpoints: [endpoint] })
    expect(settings.ttsEndpoints.some((entry) => entry.id === 'mimo')).toBe(true)
    expect(settings.ttsEndpoints.every((entry) => entry.builtin === (entry.id !== 'local'))).toBe(true)
  })

  it('allows an endpoint whose URL is not filled in yet', () => {
    const settings = parseSettings({ ttsEndpoints: [{ ...endpoint, baseUrl: '' }] })
    expect(settings.ttsEndpoints.find((entry) => entry.id === 'local')?.baseUrl).toBe('')
  })

  it('clears an endpoint id that no longer exists', () => {
    const settings = parseSettings({ ttsEndpoints: [endpoint], tts: { ...DEFAULT_SETTINGS.tts, endpointId: 'gone' } })
    expect(settings.tts.endpointId).toBe('')
    const kept = parseSettings({ ttsEndpoints: [endpoint], tts: { ...DEFAULT_SETTINGS.tts, endpointId: 'local' } })
    expect(kept.tts.endpointId).toBe('local')
  })
})

describe('settings update speech endpoints', () => {
  const draft = {
    id: 'speech-1',
    label: '语音服务 1',
    protocol: 'openai-speech',
    baseUrl: '',
    voice: '',
    model: '',
    voices: [],
    models: [],
    needsKey: true,
    builtin: false,
  }
  function makeService(): { service: SettingsService; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pirig-tts-'))
    return { service: new SettingsService(new JsonStateStore(join(dir, 'state.json')), () => '/bin/zsh'), dir }
  }

  // The settings page adds a service and selects it in one write; the endpoint
  // is new, so a check against only the stored list rejects a legal patch.
  it('accepts an endpoint that the same patch adds and selects', async () => {
    const { service, dir } = makeService()
    try {
      const next = await service.update({
        ttsEndpoints: [...presetCopy(), draft],
        tts: { ...DEFAULT_SETTINGS.tts, engine: 'endpoint', endpointId: 'speech-1' },
      })
      expect(next.tts.endpointId).toBe('speech-1')
      expect(next.ttsEndpoints.map((entry) => entry.id)).toEqual(['mimo', 'dashscope', 'volc', 'speech-1'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('still rejects an endpoint id that exists nowhere', async () => {
    const { service, dir } = makeService()
    try {
      await expect(service.update({ tts: { ...DEFAULT_SETTINGS.tts, engine: 'endpoint', endpointId: 'ghost' } })).rejects.toThrow(/not configured/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a patch that deletes a preset', async () => {
    const { service, dir } = makeService()
    try {
      await expect(service.update({ ttsEndpoints: [draft] })).rejects.toThrow(/built-in mimo/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})