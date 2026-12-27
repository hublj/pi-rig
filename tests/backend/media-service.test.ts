import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '../../src/types/api'
import { MediaCredentials, type SecretCipher } from '../../electron/main/media/credentials'
import { MediaService } from '../../electron/main/media/service'

const roots: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pirig-media-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function cipher(available: boolean): SecretCipher {
  return {
    available: () => available,
    encrypt: (text) => Buffer.from(`enc:${text}`),
    decrypt: (buffer) => buffer.toString().replace(/^enc:/, ''),
  }
}

function settings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    mediaEndpoints: [{ id: 'sensenova', label: '日日新', protocol: 'openai-images', baseUrl: 'https://token.sensenova.cn/v1', models: ['sensenova-u1-fast'] }],
    mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' },
    ...overrides,
  } as AppSettings
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('MediaCredentials', () => {
  it('round-trips a key through the cipher and exposes only presence', async () => {
    const path = join(tempDir(), 'media-keys.json')
    const credentials = new MediaCredentials(path, cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    expect(await credentials.read('sensenova')).toBe('sk-secret')
    expect(await credentials.presence(['sensenova', 'openai'])).toEqual({ sensenova: true, openai: false })
    expect(readFileSync(path, 'utf8')).not.toContain('sk-secret')
  })

  it('falls back to an owner-only plain file when the OS keychain refuses', async () => {
    const path = join(tempDir(), 'media-keys.json')
    const credentials = new MediaCredentials(path, cipher(false))
    await credentials.set('ark', 'ark-key')
    expect(await credentials.read('ark')).toBe('ark-key')
    expect(readFileSync(path, 'utf8')).toContain('plain:ark-key')
  })

  it('prunes keys for deleted endpoints', async () => {
    const path = join(tempDir(), 'media-keys.json')
    const credentials = new MediaCredentials(path, cipher(true))
    await credentials.set('ark', 'ark-key')
    await credentials.set('sensenova', 'sk-secret')
    await credentials.prune(['sensenova'])
    expect(await credentials.read('ark')).toBeUndefined()
    expect(await credentials.read('sensenova')).toBe('sk-secret')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { keys: Record<string, string> }
    expect(Object.keys(file.keys)).toEqual(['sensenova'])
  })
})

describe('MediaService', () => {
  it('sends the stored key to the endpoint and saves the decoded image in the task folder', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }), { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.generate({ prompt: 'a red fox', filename: 'fox' }, directory)

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://token.sensenova.cn/v1/images/generations')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body).toMatchObject({ model: 'sensenova-u1-fast', prompt: 'a red fox', size: '1024x1024' })
    expect(body).not.toHaveProperty('response_format')
    expect(result.path.startsWith(join(directory, 'pirig-images'))).toBe(true)
    expect(result.bytes).toBe(PNG.byteLength)
    expect(readdirSync(join(directory, 'pirig-images'))).toEqual(['fox.png'])
  })

  it('returns every saved path when one request draws several variants', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      data: [{ b64_json: PNG.toString('base64') }, { b64_json: PNG.toString('base64') }],
    }), { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.generate({ prompt: 'a red fox', count: 2, filename: 'fox' }, directory)

    expect(result.path.endsWith('fox.png')).toBe(true)
    expect(result.paths).toHaveLength(2)
    expect(result.paths?.[1].endsWith('fox-2.png')).toBe(true)
    expect(readdirSync(join(directory, 'pirig-images'))).toEqual(['fox-2.png', 'fox.png'])
  })

  it('passes a provider-specific canvas through and decodes a data URL payload', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      data: [{ b64_json: `data:image/png;base64,${PNG.toString('base64')}` }],
    }), { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.generate({ prompt: 'a wide fox', size: '2752x1536', filename: 'wide' }, directory)

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toMatchObject({ size: '2752x1536' })
    expect(result.size).toBe('2752x1536')
    expect(result.bytes).toBe(PNG.byteLength)
    expect(readdirSync(join(directory, 'pirig-images'))).toEqual(['wide.png'])
  })

  it('merges provider-specific extra fields into the request body untouched', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }), { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    await service.generate({ prompt: 'a red fox', extra: { watermark: false, seed: 42, negative_prompt: 'blurry' } }, directory)

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'sensenova-u1-fast',
      prompt: 'a red fox',
      n: 1,
      size: '1024x1024',
      watermark: false,
      seed: 42,
      negative_prompt: 'blurry',
    })
  })

  it('lets an extra size through unchanged when the size argument is omitted', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }), { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.generate({ prompt: 'a wide fox', extra: { size: '16:9' } }, directory)

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toMatchObject({ size: '16:9' })
    expect(result.size).toBe('16:9')
  })

  it('rejects extra fields that collide with the tool arguments before any network call', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn()
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    await expect(service.generate({ prompt: 'x', extra: { prompt: 'hijack' } }, directory)).rejects.toThrow(/extra\.prompt is reserved/)
    await expect(service.generate({ prompt: 'x', extra: { model: 'other' } }, directory)).rejects.toThrow(/extra\.model is reserved/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('merges extra fields into generationConfig for Gemini', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('gemini', 'AIza-test')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { data: PNG.toString('base64') } }] } }],
    }), { status: 200 }))
    const gemini = settings({
      mediaEndpoints: [{
        id: 'gemini',
        label: 'Gemini',
        protocol: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        models: ['gemini-2.5-flash-image'],
      }],
      mediaImage: { endpointId: 'gemini', model: 'gemini-2.5-flash-image' },
    })
    const service = new MediaService({ credentials, settings: () => gemini, fetchImpl: fetchImpl as unknown as typeof fetch })

    await service.generate({ prompt: 'a red fox', extra: { imageConfig: { aspectRatio: '16:9', imageSize: '2K' } } }, directory)

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toMatchObject({
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
      },
    })
  })

  it('downloads the URL reply that most providers return by default', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async (url: string) => url === 'https://token.sensenova.cn/v1/images/generations'
      ? new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.com/fox.png' }] }), { status: 200 })
      : new Response(PNG, { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.generate({ prompt: 'a red fox', filename: 'fox' }, directory)

    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[1][0]).toBe('https://cdn.example.com/fox.png')
    expect(result.bytes).toBe(PNG.byteLength)
    expect(readdirSync(join(directory, 'pirig-images'))).toEqual(['fox.png'])
  })

  it('asks Gemini for text and image modalities', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('gemini', 'AIza-test')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { data: PNG.toString('base64') } }] } }],
    }), { status: 200 }))
    const gemini = settings({
      mediaEndpoints: [{
        id: 'gemini',
        label: 'Gemini',
        protocol: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        models: ['gemini-2.5-flash-image'],
      }],
      mediaImage: { endpointId: 'gemini', model: 'gemini-2.5-flash-image' },
    })
    const service = new MediaService({ credentials, settings: () => gemini, fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.generate({ prompt: 'a red fox' }, directory)

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/models/gemini-2.5-flash-image:generateContent?key=AIza-test')
    expect(JSON.parse(String(init.body))).toMatchObject({ generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } })
    expect(result.bytes).toBe(PNG.byteLength)
  })

  it('surfaces a readable message when the endpoint refuses', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const service = new MediaService({
      credentials,
      settings: () => settings(),
      fetchImpl: (async () => new Response('{"error":{"message":"quota exceeded"}}', { status: 429 })) as unknown as typeof fetch,
    })
    await expect(service.generate({ prompt: 'x' }, directory)).rejects.toThrow(/429.*quota exceeded/)
  })

  it('refuses before any network call when no target or key is configured', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    const fetchImpl = vi.fn()
    const service = new MediaService({ credentials, settings: () => settings({ mediaImage: { endpointId: '', model: '' } }), fetchImpl: fetchImpl as unknown as typeof fetch })
    await expect(service.generate({ prompt: 'x' }, directory)).rejects.toThrow(/not configured/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('tests an endpoint with one real request and writes no image file', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }), { status: 200 }))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.testEndpoint('sensenova')

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://token.sensenova.cn/v1/images/generations')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-secret')
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'sensenova-u1-fast',
      prompt: expect.stringContaining('connection test'),
      n: 1,
      size: '1024x1024',
    })
    expect(result).toMatchObject({
      endpoint: '日日新',
      model: 'sensenova-u1-fast',
      protocol: 'openai-images',
      bytes: PNG.byteLength,
    })
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(readdirSync(directory)).toEqual(['keys.json'])
  })

  it('tests a Gemini endpoint with one image request', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('gemini', 'AIza-test')
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { data: PNG.toString('base64') } }] } }],
    }), { status: 200 }))
    const gemini = settings({
      mediaEndpoints: [{
        id: 'gemini',
        label: 'Gemini',
        protocol: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        models: ['gemini-2.5-flash-image'],
      }],
      mediaImage: { endpointId: '', model: '' },
    })
    const service = new MediaService({ credentials, settings: () => gemini, fetchImpl: fetchImpl as unknown as typeof fetch })

    const result = await service.testEndpoint('gemini')

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/models/gemini-2.5-flash-image:generateContent?key=AIza-test')
    expect(JSON.parse(String(init.body))).toMatchObject({ generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } })
    expect(result).toMatchObject({ endpoint: 'Gemini', model: 'gemini-2.5-flash-image', protocol: 'gemini' })
  })

  it('tests a real local HTTP endpoint through fetch, not a mock', async () => {
    const requests: Array<{ method?: string; url?: string; authorization?: string; body?: string }> = []
    const server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk) => { body += chunk })
      request.on('end', () => {
        requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const port = (server.address() as AddressInfo).port
      const directory = tempDir()
      const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
      await credentials.set('local', 'sk-live')
      const localSettings = settings({
        mediaEndpoints: [{
          id: 'local',
          label: 'Local',
          protocol: 'openai-images',
          baseUrl: `http://127.0.0.1:${port}/v1`,
          models: ['test-model'],
        }],
        mediaImage: { endpointId: '', model: '' },
      })
      const service = new MediaService({ credentials, settings: () => localSettings })

      const result = await service.testEndpoint('local')

      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({
        method: 'POST',
        url: '/v1/images/generations',
        authorization: 'Bearer sk-live',
      })
      expect(JSON.parse(requests[0].body ?? '{}')).toMatchObject({
        model: 'test-model',
        n: 1,
        size: '1024x1024',
      })
      expect(result).toMatchObject({ endpoint: 'Local', model: 'test-model', bytes: PNG.byteLength })
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('refuses a model that is not listed before any network call', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    await credentials.set('sensenova', 'sk-secret')
    const fetchImpl = vi.fn()
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })

    await expect(service.testEndpoint('sensenova', 'not-listed')).rejects.toThrow(/not listed/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('asks for a key before testing', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: vi.fn() as unknown as typeof fetch })

    await expect(service.testEndpoint('sensenova')).rejects.toThrow(/No API key stored/)
  })

  it('refuses a stored key that cannot travel in an HTTP header, before any network call', async () => {
    const directory = tempDir()
    const credentials = new MediaCredentials(join(directory, 'keys.json'), cipher(true))
    // A key stored before the save-time check existed can still carry a pasted label.
    await credentials.set('sensenova', 'sk-日')
    const fetchImpl = vi.fn()
    const service = new MediaService({ credentials, settings: () => settings(), fetchImpl: fetchImpl as unknown as typeof fetch })
    await expect(service.generate({ prompt: 'x' }, directory)).rejects.toThrow(/non-ASCII character at position 4 \(U\+65E5\)/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
