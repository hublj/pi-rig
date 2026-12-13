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

  it('returns the broker error as text instead of throwing', async () => {
    const tool = register()!
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'No API key stored' }), { status: 200 })))
    const result = await tool.execute('call-2', { prompt: 'x' })
    expect(result.content[0].text).toBe('Image generation failed: No API key stored')
    expect(result.details).toEqual({ ok: false })
  })
})
