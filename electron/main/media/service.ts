import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { AppSettings, MediaEndpoint, MediaTestResult } from '../../../src/types/api'
import type { MediaCredentials } from './credentials'
import { assertUsableMediaKey } from './credentials'

export interface ImageRequest {
  prompt: string
  size?: string
  count?: number
  filename?: string
  /**
   * Provider-specific request fields the agent fills in per call (watermark,
   * seed, aspect ratio, resolution…). Forwarded untouched so a new vendor or
   * model needs no code change here.
   */
  extra?: Record<string, unknown>
}

export interface ImageResult {
  path: string
  /** Every saved file when one request drew several variants; `path` stays the first. */
  paths?: string[]
  model: string
  endpoint: string
  bytes: number
  size: string
}

interface MediaServiceOptions {
  credentials: MediaCredentials
  settings: () => AppSettings
  fetchImpl?: typeof fetch
}

const MAX_PROMPT = 4_000
const TEST_PROMPT = 'PiRig connection test: a small red square centered on a white background.'
const MAX_IMAGE_BYTES = 40 * 1024 * 1024
const MAX_EXTRA_CHARS = 8_000
const TIMEOUT_MS = 180_000
/** Fields the tool arguments already own; letting `extra` set them would fork one call into two truths. */
const RESERVED_EXTRA_KEYS = new Set(['model', 'prompt', 'n', '__proto__', 'constructor', 'prototype'])

/**
 * Image generation for one configured endpoint.
 *
 * PiRig keeps this in the main process for two reasons: the API key stays
 * there, and the generated file lands in the task's own working directory so
 * the transcript can render it as a normal local file chip.
 */
export class MediaService {
  constructor(private readonly options: MediaServiceOptions) {}

  private get fetchImpl(): typeof fetch {
    return this.options.fetchImpl ?? fetch
  }

  /** Resolved target; throws a plain message the agent can read and act on. */
  target(): { endpoint: MediaEndpoint; model: string } | null {
    const settings = this.options.settings()
    const endpoint = settings.mediaEndpoints.find((entry) => entry.id === settings.mediaImage.endpointId)
    if (!endpoint || !settings.mediaImage.model) return null
    return { endpoint, model: settings.mediaImage.model }
  }

  async generate(request: ImageRequest, cwd: string): Promise<ImageResult> {
    const target = this.target()
    if (!target) throw new Error('Image generation is not configured; pick an endpoint and model in Settings → Image generation')
    const key = await this.options.credentials.read(target.endpoint.id)
    if (!key) throw new Error(`No API key stored for ${target.endpoint.label}; add one in Settings → Image generation`)
    // A key stored before the save-time check existed can still carry a pasted
    // label; reject it here instead of failing inside fetch with a ByteString error.
    assertUsableMediaKey(key, target.endpoint.label)

    const prompt = (request.prompt ?? '').trim()
    if (!prompt) throw new Error('prompt is required')
    if (prompt.length > MAX_PROMPT) throw new Error(`prompt exceeds ${MAX_PROMPT} characters`)
    const extra = normalizeExtra(request.extra)
    const explicitSize = request.size === undefined ? undefined : normalizeMediaSize(request.size)
    const extraSize = typeof extra.size === 'string' && extra.size.trim() ? extra.size.trim() : undefined
    const size = explicitSize ?? extraSize ?? '1024x1024'
    const count = Math.min(Math.max(Math.round(request.count ?? 1), 1), 4)

    const images = target.endpoint.protocol === 'gemini'
      ? await this.gemini(target.endpoint, target.model, key, prompt, count, extra)
      : await this.openAiImages(target.endpoint, target.model, key, prompt, explicitSize, count, extra)

    const directory = resolve(join(cwd, 'pirig-images'))
    await mkdir(directory, { recursive: true })

    const saved: ImageResult[] = []
    for (const [index, bytes] of images.entries()) {
      const extension = sniffExtension(bytes)
      const name = sanitizeFilename(request.filename, index)
      const file = resolve(directory, `${name}.${extension}`)
      const relativePath = relative(directory, file)
      if (relativePath.startsWith('..') || isAbsolute(relativePath)) continue
      await writeFile(file, bytes)
      saved.push({ path: file, model: target.model, endpoint: target.endpoint.label, bytes: bytes.byteLength, size })
    }
    if (!saved.length) throw new Error('The provider returned no image data')
    return { ...saved[0], paths: saved.map((image) => image.path) }
  }

  /**
   * One real, minimal image request from Settings. Unlike `generate`, it writes
   * no file: the caller only needs to know whether the endpoint, key, model and
   * request shape work together, and what the provider says when they do not.
   */
  async testEndpoint(endpointId: string, requestedModel?: string): Promise<MediaTestResult> {
    const settings = this.options.settings()
    const endpoint = settings.mediaEndpoints.find((entry) => entry.id === endpointId)
    if (!endpoint) throw new Error(`Unknown image endpoint ${endpointId}`)

    const models = endpoint.models.map((entry) => entry.trim()).filter(Boolean)
    const requested = (requestedModel ?? '').trim()
    if (requested && !models.includes(requested)) {
      throw new Error(`Model ${requested} is not listed for ${endpoint.label}; add it to Models first`)
    }
    const routed = settings.mediaImage.endpointId === endpoint.id ? settings.mediaImage.model.trim() : ''
    const model = requested || (models.includes(routed) ? routed : models[0])
    if (!model) throw new Error(`Add a model to ${endpoint.label} before testing`)

    const key = await this.options.credentials.read(endpoint.id)
    if (!key) throw new Error(`No API key stored for ${endpoint.label}; save one before testing`)
    assertUsableMediaKey(key, endpoint.label)

    const start = Date.now()
    const images = endpoint.protocol === 'gemini'
      ? await this.gemini(endpoint, model, key, TEST_PROMPT, 1, {})
      : await this.openAiImages(endpoint, model, key, TEST_PROMPT, '1024x1024', 1, {})
    const image = images[0]
    if (!image) throw new Error('The provider returned no image data')
    return {
      endpoint: endpoint.label,
      model,
      protocol: endpoint.protocol,
      bytes: image.byteLength,
      elapsedMs: Date.now() - start,
    }
  }

  private async openAiImages(endpoint: MediaEndpoint, model: string, key: string, prompt: string, size: string | undefined, count: number, extra: Record<string, unknown>): Promise<Buffer[]> {
    const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/images/generations`
    // `response_format` is deliberately omitted by default: GPT Image models
    // reject it outright, while most other OpenAI-compatible providers default
    // to a URL that this code downloads anyway. Both reply shapes are accepted
    // below, and a caller can still set it through `extra`.
    //
    // `extra` is spread first and the core fields are applied after it, so
    // model/prompt/n stay authoritative. When the caller passes no `size` but
    // `extra` carries one (e.g. a provider-only value this app would not
    // normalize), the provider value goes through untouched; otherwise the
    // historical 1024x1024 default applies.
    const body: Record<string, unknown> = { ...extra, model, prompt, n: count }
    if (size !== undefined) body.size = size
    else if (!('size' in body)) body.size = '1024x1024'
    const payload = await this.post(url, { Authorization: `Bearer ${key}` }, body)
    const entries = (payload as { data?: Array<{ b64_json?: unknown; url?: unknown }> }).data
    if (!Array.isArray(entries) || !entries.length) throw new Error('The provider returned no image data')
    const images: Buffer[] = []
    for (const entry of entries.slice(0, count)) {
      if (typeof entry?.b64_json === 'string' && entry.b64_json) {
        images.push(assertSize(decodeImage(entry.b64_json)))
        continue
      }
      if (typeof entry?.url === 'string' && entry.url) {
        if (entry.url.startsWith('data:')) {
          images.push(assertSize(decodeImage(entry.url)))
          continue
        }
        const response = await this.fetchImpl(entry.url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
        if (!response.ok) throw new Error(`Image download failed (${response.status})`)
        images.push(assertSize(Buffer.from(await response.arrayBuffer())))
        continue
      }
      throw new Error('The provider returned neither base64 data nor a URL')
    }
    return images
  }

  private async gemini(endpoint: MediaEndpoint, model: string, key: string, prompt: string, count: number, extra: Record<string, unknown>): Promise<Buffer[]> {
    const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
    const images: Buffer[] = []
    for (let index = 0; index < count; index += 1) {
      const payload = await this.post(url, {}, {
        contents: [{ parts: [{ text: prompt }] }],
        // Gemini image models reject image-only output; TEXT must stay in the
        // modality list even when only the inline image is used. `extra` is
        // merged into generationConfig (e.g. imageConfig.aspectRatio).
        generationConfig: { ...extra, responseModalities: ['TEXT', 'IMAGE'] },
      })
      const parts = (payload as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: unknown } }> } }> }).candidates?.[0]?.content?.parts
      const encoded = Array.isArray(parts) ? parts.find((part) => typeof part?.inlineData?.data === 'string')?.inlineData?.data : undefined
      if (typeof encoded !== 'string' || !encoded) throw new Error('Gemini returned no image data')
      images.push(assertSize(Buffer.from(encoded, 'base64')))
    }
    return images
  }

  private async post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Image provider refused the request (${response.status}): ${bounded(text)}`)
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`Image provider returned a non-JSON body: ${bounded(text)}`)
    }
  }
}

function bounded(text: string): string {
  const trimmed = text.replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]').trim()
  return trimmed.length > 300 ? `${trimmed.slice(0, 300)}…` : trimmed
}

const DATA_URL_PREFIX = /^data:[^,]*;base64,/i
const SIZE_CONSTANTS = new Set(['2k', '4k'])

/** A few providers wrap the payload in a data URL, in either `b64_json` or `url`. */
function decodeImage(value: string): Buffer {
  return Buffer.from(value.replace(DATA_URL_PREFIX, ''), 'base64')
}

/**
 * Canvas sizes are provider-specific: GPT Image accepts 1024–1536 widths,
 * SenseNova U1 Fast only its own 11 ratios, Ark also takes `2K`/`4K`. Pass
 * through anything shaped like a size instead of silently forcing 1024x1024,
 * and keep `auto`/`2K`/`4K` because those are literal API values.
 */
function normalizeMediaSize(value: unknown): string {
  if (typeof value === 'string') {
    const candidate = value.trim()
    if (/^auto$/i.test(candidate)) return 'auto'
    if (SIZE_CONSTANTS.has(candidate.toLowerCase())) return candidate.toUpperCase()
    const match = /^(\d{2,4})x(\d{2,4})$/i.exec(candidate)
    if (match) {
      const width = Number(match[1])
      const height = Number(match[2])
      if (width >= 64 && width <= 8192 && height >= 64 && height <= 8192) return `${width}x${height}`
    }
  }
  return '1024x1024'
}

/**
 * Validates the free-form `extra` object. The keys and values are the
 * provider's own (watermark, seed, aspect_ratio, imageConfig…), so this only
 * enforces that it is a bounded plain JSON object and cannot smuggle fields
 * the tool arguments already control.
 */
function normalizeExtra(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('extra must be a JSON object')
  const extra = value as Record<string, unknown>
  for (const key of Object.keys(extra)) {
    if (RESERVED_EXTRA_KEYS.has(key)) throw new TypeError(`extra.${key} is reserved; use the prompt, size and count arguments instead`)
  }
  let encoded = ''
  try {
    encoded = JSON.stringify(extra) ?? ''
  } catch {
    throw new TypeError('extra must be a JSON object')
  }
  if (encoded.length > MAX_EXTRA_CHARS) throw new TypeError(`extra is too large (${encoded.length} characters; max ${MAX_EXTRA_CHARS})`)
  return extra
}

function assertSize(bytes: Buffer): Buffer {
  if (!bytes.byteLength) throw new Error('The provider returned an empty image')
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('The provider returned an image larger than 40 MB')
  return bytes
}

function sniffExtension(bytes: Buffer): string {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return 'png'
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg'
  if (bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return 'png'
}

function sanitizeFilename(value: unknown, index: number): string {
  const requested = typeof value === 'string' ? value.trim().replace(/\.(png|jpg|jpeg|webp)$/i, '') : ''
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const stem = requested ? requested.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 48) : `image-${stamp}`
  return index === 0 ? stem : `${stem}-${index + 1}`
}
