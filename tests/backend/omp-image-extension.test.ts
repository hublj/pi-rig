import { afterEach, describe, expect, it, vi } from 'vitest'
import ompWorkImage, { type OmpExtensionApi } from '../../assets/extensions/omp-work-image'

interface RegisteredTool {
  name: string
  execute(toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<{ content: Array<{ text: string }>; details: Record<string, unknown> }>
}

const Type = {
  Object: (properties: Record<string, unknown>) => ({ type: 'object', properties }),
  String: (options?: Record<string, unknown>) => ({ type: 'string', ...(options ?? {}) }),
  Number: (options?: Record<string, unknown>) => ({ type: 'number', ...(options ?? {}) }),
}

function register(configured = true): RegisteredTool | undefined {
  if (configured) {
    process.env.PIRIG_MEDIA_URL = 'http://127.0.0.1:9/v1/call'
    process.env.PIRIG_MEDIA_TOKEN = 'inert-token'
  }
  let tool: RegisteredTool | undefined
  const api = {
    typebox: { Type },
    registerTool: (definition: RegisteredTool) => { tool = definition },
  } as unknown as OmpExtensionApi
  ompWorkImage(api)
  return tool
}

afterEach(() => {
  delete process.env.PIRIG_MEDIA_URL
  delete process.env.PIRIG_MEDIA_TOKEN
  delete process.env.PIRIG_MEDIA_MODEL
  delete process.env.PIRIG_MEDIA_PROTOCOL
  vi.unstubAllGlobals()
})

describe('OMP image generation tool', () => {
  it('registers nothing when the host did not inject a broker', () => {
    expect(register(false)).toBeUndefined()
  })

  it('posts the prompt to the broker with the runtime token and reports the saved path', async () => {
    const tool = register()!
    expect(tool.name).toBe('pirig_image_generate')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      result: { path: 'D:\\work\\pirig-images\\fox.png', model: 'sensenova-u1-fast', endpoint: '日日新', bytes: 2048, size: '1024x1024' },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await tool.execute('call-1', { prompt: 'a red fox', size: '1536x1024', count: 2 })

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:9/v1/call')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer inert-token')
    expect(JSON.parse(String(init.body))).toEqual({ method: 'generate', params: { prompt: 'a red fox', size: '1536x1024', count: 2 } })
    expect(result.content[0].text).toContain('D:\\work\\pirig-images\\fox.png')
    expect(result.details).toMatchObject({ path: 'D:\\work\\pirig-images\\fox.png', model: 'sensenova-u1-fast' })
  })

  it('lists every saved path when the broker returns several variants', async () => {
    const tool = register()!
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      result: {
        path: 'D:\\work\\pirig-images\\fox.png',
        paths: ['D:\\work\\pirig-images\\fox.png', 'D:\\work\\pirig-images\\fox-2.png'],
        model: 'sensenova-u1-fast',
        endpoint: '日日新',
        bytes: 2048,
        size: '1024x1024',
      },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await tool.execute('call-many', { prompt: 'a red fox', count: 2 })

    expect(result.content[0].text).toContain('D:\\work\\pirig-images\\fox.png')
    expect(result.content[0].text).toContain('D:\\work\\pirig-images\\fox-2.png')
    expect(result.details.paths).toEqual(['D:\\work\\pirig-images\\fox.png', 'D:\\work\\pirig-images\\fox-2.png'])
  })

  it('forwards provider-specific extra fields to the broker', async () => {
    const tool = register()!
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      result: { path: 'D:\\work\\pirig-images\\fox.png', model: 'doubao-seedream-4-0-250828', endpoint: '火山方舟 Seedream', bytes: 2048, size: '2K' },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await tool.execute('call-extra', { prompt: 'a red fox', extra: { watermark: false, seed: 42 } })

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      method: 'generate',
      params: { prompt: 'a red fox', extra: { watermark: false, seed: 42 } },
    })
  })

  it('describes the configured model and protocol in the tool description', () => {
    process.env.PIRIG_MEDIA_URL = 'http://127.0.0.1:9/v1/call'
    process.env.PIRIG_MEDIA_TOKEN = 'inert-token'
    process.env.PIRIG_MEDIA_MODEL = 'doubao-seedream-4-0-250828'
    process.env.PIRIG_MEDIA_PROTOCOL = 'openai-images'
    let description = ''
    let tool: RegisteredTool | undefined
    const api = {
      typebox: { Type },
      registerTool: (definition: RegisteredTool & { description?: string }) => { tool = definition; description = definition.description ?? '' },
    } as unknown as OmpExtensionApi
    ompWorkImage(api)
    expect(tool?.name).toBe('pirig_image_generate')
    expect(description).toContain('model doubao-seedream-4-0-250828, protocol openai-images')
    expect(description).toContain('watermark')
  })

  it('returns the broker error as text instead of throwing', async () => {
    const tool = register()!
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'No API key stored' }), { status: 200 })))
    const result = await tool.execute('call-2', { prompt: 'x' })
    expect(result.content[0].text).toBe('Image generation failed: No API key stored')
    expect(result.details).toEqual({ ok: false })
  })
})
