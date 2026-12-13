import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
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
    expect(JSON.parse(String(init.body))).toMatchObject({ model: 'sensenova-u1-fast', prompt: 'a red fox', size: '1024x1024', response_format: 'b64_json' })
    expect(result.path.startsWith(join(directory, 'pirig-images'))).toBe(true)
    expect(result.bytes).toBe(PNG.byteLength)
    expect(readdirSync(join(directory, 'pirig-images'))).toEqual(['fox.png'])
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
})
