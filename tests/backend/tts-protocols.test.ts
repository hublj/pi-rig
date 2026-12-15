import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => '' },
  session: { fromPartition: vi.fn(), defaultSession: {} },
}))

import { TtsService } from '../../electron/main/tts/service'
import type { MediaCredentials } from '../../electron/main/media/credentials'
import type { SettingsService } from '../../electron/main/settings'
import type { TtsEndpoint } from '../../src/types/api'

interface Call {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

function endpoint(overrides: Partial<TtsEndpoint>): TtsEndpoint {
  return {
    id: 'probe',
    label: '探针',
    protocol: 'openai-speech',
    baseUrl: 'https://api.example.com/v1',
    voice: 'voice-1',
    model: '',
    voices: [],
    models: [],
    needsKey: true,
    builtin: false,
    ...overrides,
  }
}

function makeService(target: TtsEndpoint, secrets: Record<string, string>): TtsService {
  const settings = {
    get: () => ({
      tts: { autoRead: false, engine: 'endpoint', edgeVoice: 'zh-CN-XiaoxiaoNeural', rate: 0, pitch: 0, endpointId: target.id },
      ttsEndpoints: [target],
    }),
  } as unknown as SettingsService
  const credentials = { read: async () => JSON.stringify(secrets) } as unknown as MediaCredentials
  return new TtsService(settings, credentials)
}

/** Replaces fetch for one test and records what the service sent. */
function stubFetch(reply: (call: Call, index: number) => Response): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const call: Call = {
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {},
    }
    calls.push(call)
    return reply(call, calls.length - 1)
  })
  return calls
}

const json = (payload: unknown): Response => new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('speech provider protocols', () => {
  // Xiaomi rides on the chat endpoint: assistant message carries the text, the
  // audio comes back base64 inside the reply, and the key travels as `api-key`.
  it('speaks MiMo through chat/completions', async () => {
    const audio = Buffer.from('mimo-bytes')
    const calls = stubFetch(() => json({ choices: [{ message: { audio: { data: audio.toString('base64') } } }] }))
    const service = makeService(endpoint({ protocol: 'mimo-chat', baseUrl: 'https://api.xiaomimimo.com/v1', voice: '冰糖', model: 'mimo-v2.5-tts' }), { apiKey: 'mk-1' })
    const result = await service.speak('你好')
    expect(calls[0].url).toBe('https://api.xiaomimimo.com/v1/chat/completions')
    expect(calls[0].headers['api-key']).toBe('mk-1')
    expect(calls[0].headers.Authorization).toBeUndefined()
    expect(calls[0].body.model).toBe('mimo-v2.5-tts')
    expect(calls[0].body.messages).toEqual([
      { role: 'user', content: '' },
      { role: 'assistant', content: '你好' },
    ])
    expect(calls[0].body.audio).toEqual({ format: 'mp3', voice: '冰糖' })
    expect(result.bytes).toBe(audio.length)
  })

  // Alibaba answers with a URL, so the service has to go back for the bytes.
  it('speaks DashScope and follows the download URL', async () => {
    const audio = Buffer.from('dash-bytes')
    const calls = stubFetch((_call, index) => {
      if (index === 0) return json({ output: { audio: { url: 'https://cdn.example.com/out.mp3', data: '' } } })
      return new Response(audio, { status: 200 })
    })
    const service = makeService(endpoint({ protocol: 'dashscope-tts', baseUrl: 'https://dashscope.aliyuncs.com/api/v1', voice: 'longanyang', model: 'cosyvoice-v3-flash' }), { apiKey: 'sk-1' })
    const result = await service.speak('你好')
    expect(calls[0].url).toBe('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
    expect(calls[0].headers.Authorization).toBe('Bearer sk-1')
    expect(calls[0].body).toEqual({ model: 'cosyvoice-v3-flash', input: { text: '你好', voice: 'longanyang', format: 'mp3', sample_rate: 24000 } })
    expect(calls[1].url).toBe('https://cdn.example.com/out.mp3')
    expect(result.bytes).toBe(audio.length)
  })

  // Volcengine separates bearer from token with a semicolon, which is easy to
  // "fix" into a space and then wonder why every call 401s.
  it('speaks Volcengine with the double credential and semicolon bearer', async () => {
    const audio = Buffer.from('volc-bytes')
    const calls = stubFetch(() => json({ code: 3000, message: 'Success', data: audio.toString('base64') }))
    const service = makeService(endpoint({ protocol: 'volc-tts', baseUrl: 'https://openspeech.bytedance.com', voice: 'BV001_streaming', model: '' }), { appId: 'app-1', accessToken: 'tok-1' })
    const result = await service.speak('你好')
    expect(calls[0].url).toBe('https://openspeech.bytedance.com/api/v1/tts')
    expect(calls[0].headers.Authorization).toBe('Bearer;tok-1')
    const body = calls[0].body as { app: Record<string, unknown>; audio: Record<string, unknown>; request: Record<string, unknown> }
    expect(body.app).toMatchObject({ appid: 'app-1', token: 'tok-1', cluster: 'volcano_tts' })
    expect(body.audio).toMatchObject({ voice_type: 'BV001_streaming', encoding: 'mp3' })
    expect(body.request.text).toBe('你好')
    expect(result.bytes).toBe(audio.length)
  })

  it('reports a Volcengine error code instead of returning silence', async () => {
    stubFetch(() => json({ code: 3050, message: '音色未授权' }))
    const service = makeService(endpoint({ protocol: 'volc-tts', baseUrl: 'https://openspeech.bytedance.com' }), { appId: 'app-1', accessToken: 'tok-1' })
    await expect(service.speak('你好')).rejects.toThrow(/3050.*音色未授权/s)
  })

  it('keeps the OpenAI shape for a custom endpoint', async () => {
    const audio = Buffer.from('openai-bytes')
    const calls = stubFetch(() => new Response(audio, { status: 200 }))
    const service = makeService(endpoint({ protocol: 'openai-speech', baseUrl: 'http://127.0.0.1:8880/v1', voice: 'alloy', model: 'tts-1' }), { apiKey: 'sk-2' })
    const result = await service.speak('你好')
    expect(calls[0].url).toBe('http://127.0.0.1:8880/v1/audio/speech')
    expect(calls[0].headers.Authorization).toBe('Bearer sk-2')
    expect(calls[0].body).toMatchObject({ model: 'tts-1', input: '你好', voice: 'alloy', response_format: 'mp3' })
    expect(result.bytes).toBe(audio.length)
  })

  it('names the missing credential box instead of failing silently', async () => {
    stubFetch(() => json({}))
    const service = makeService(endpoint({ protocol: 'volc-tts' }), { appId: 'app-1' })
    await expect(service.speak('你好')).rejects.toThrow(/Access Token/)
  })
})