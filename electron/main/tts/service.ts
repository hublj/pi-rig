import { randomUUID } from 'node:crypto'
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts'
import { type TtsEndpoint, type TtsSettings, type TtsSpeechResult, ttsCredentialFields } from '../../../src/types/api'
import type { MediaCredentials } from '../media/credentials'
import type { SettingsService } from '../settings'
import { speechText, splitForSpeech } from './clean'
import { localeForVoice } from './voices'

const ENDPOINT_TIMEOUT_MS = 60_000
/** Volcengine's V1 cluster for the standard voice library. */
const VOLC_CLUSTER = 'volcano_tts'
/** OpenAI's speed field is a multiplier; the slider is a percentage. */
const SPEED_MIN = 0.25
const SPEED_MAX = 4

/**
 * Turns one reply into MP3 bytes.
 *
 * The renderer never sees a voice key and never talks to a provider: it sends
 * text over IPC and gets back a base64 payload it can play from a blob URL.
 *
 * Three of the four endpoint protocols exist because the provider's docs say so,
 * not by preference — only `openai-speech` returns audio straight from the
 * request that asked for it.
 */
export class TtsService {
  constructor(
    private readonly settings: SettingsService,
    private readonly credentials: MediaCredentials,
  ) {}

  async speak(rawText: string): Promise<TtsSpeechResult> {
    const started = Date.now()
    const text = speechText(rawText)
    if (!text) throw new Error('这条回复里没有可朗读的文字')
    const tts = this.settings.get().tts
    const audio = tts.engine === 'edge' ? await this.speakEdge(text, tts) : await this.speakEndpoint(text, tts)
    if (!audio.length) throw new Error('语音服务没有返回音频')
    return {
      audio: audio.toString('base64'),
      mime: 'audio/mpeg',
      bytes: audio.length,
      elapsedMs: Date.now() - started,
    }
  }

  private async speakEdge(text: string, tts: TtsSettings): Promise<Buffer> {
    const chunks = splitForSpeech(text)
    const engine = new MsEdgeTTS()
    try {
      await engine.setMetadata(tts.edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
        voiceLocale: localeForVoice(tts.edgeVoice),
      })
      const buffers: Buffer[] = []
      for (const chunk of chunks) buffers.push(await synthesize(engine, chunk, tts))
      return Buffer.concat(buffers)
    } finally {
      engine.close()
    }
  }

  private async speakEndpoint(text: string, tts: TtsSettings): Promise<Buffer> {
    const endpoint = this.settings.get().ttsEndpoints.find((entry) => entry.id === tts.endpointId)
    if (!endpoint) throw new Error('还没有选择语音服务，请先到设置 → 语音里选一个')
    if (!endpoint.baseUrl) throw new Error(`语音服务「${endpoint.label}」还没有填写地址`)
    if (!endpoint.voice) throw new Error(`语音服务「${endpoint.label}」还没有填写音色`)
    const secrets = await this.readSecrets(endpoint)
    const buffers: Buffer[] = []
    for (const chunk of splitForSpeech(text)) buffers.push(await this.synthesize(endpoint, chunk, tts, secrets))
    return Buffer.concat(buffers)
  }

  /** Reads the boxes this protocol asks for; a missing one names itself. */
  private async readSecrets(endpoint: TtsEndpoint): Promise<Record<string, string>> {
    if (!endpoint.needsKey) return {}
    const fields = ttsCredentialFields(endpoint.protocol)
    const stored = await this.credentials.read(endpoint.id)
    let parsed: unknown
    try {
      parsed = stored ? JSON.parse(stored) : undefined
    } catch {
      parsed = undefined
    }
    const values = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
    const secrets: Record<string, string> = {}
    for (const field of fields) {
      const value = values[field.key]
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`语音服务「${endpoint.label}」还缺少${field.label}，在下面那一栏填上再试`)
      }
      secrets[field.key] = value.trim()
    }
    return secrets
  }

  private synthesize(
    endpoint: TtsEndpoint,
    text: string,
    tts: TtsSettings,
    secrets: Record<string, string>,
  ): Promise<Buffer> {
    switch (endpoint.protocol) {
      case 'mimo-chat':
        return this.speakMimo(endpoint, text, secrets)
      case 'dashscope-tts':
        return this.speakDashScope(endpoint, text, secrets)
      case 'volc-tts':
        return this.speakVolc(endpoint, text, tts, secrets)
      default:
        return this.speakOpenAi(endpoint, text, tts, secrets)
    }
  }

  /** OpenAI `/audio/speech`: the response body is the audio itself. */
  private async speakOpenAi(endpoint: TtsEndpoint, text: string, tts: TtsSettings, secrets: Record<string, string>): Promise<Buffer> {
    const response = await this.post(
      `${trimSlash(endpoint.baseUrl)}/audio/speech`,
      {
        'Content-Type': 'application/json',
        ...(secrets.apiKey ? { Authorization: `Bearer ${secrets.apiKey}` } : {}),
      },
      {
        ...(endpoint.model ? { model: endpoint.model } : {}),
        input: text,
        voice: endpoint.voice,
        response_format: 'mp3',
        speed: Math.min(SPEED_MAX, Math.max(SPEED_MIN, 1 + tts.rate / 100)),
      },
    )
    await this.expectOk(response, endpoint)
    return Buffer.from(await response.arrayBuffer())
  }

  /**
   * Xiaomi MiMo: TTS rides on the chat endpoint, the audio arrives base64-encoded
   * inside the reply. The assistant message carries the text to speak; an empty
   * user message is the documented shape for the preset-voice model.
   */
  private async speakMimo(endpoint: TtsEndpoint, text: string, secrets: Record<string, string>): Promise<Buffer> {
    const response = await this.post(
      `${trimSlash(endpoint.baseUrl)}/chat/completions`,
      { 'Content-Type': 'application/json', 'api-key': secrets.apiKey },
      {
        model: endpoint.model || 'mimo-v2.5-tts',
        messages: [
          { role: 'user', content: '' },
          { role: 'assistant', content: text },
        ],
        audio: { format: 'mp3', voice: endpoint.voice },
      },
    )
    await this.expectOk(response, endpoint)
    const payload = (await response.json()) as { choices?: Array<{ message?: { audio?: { data?: unknown } } }> }
    const data = payload.choices?.[0]?.message?.audio?.data
    if (typeof data !== 'string' || !data) throw new Error(`小米 MiMo 没有返回音频，检查模型「${endpoint.model}」和音色「${endpoint.voice}」是否配对`)
    return Buffer.from(data, 'base64')
  }

  /** Alibaba DashScope: the reply holds a download URL that must be fetched once more. */
  private async speakDashScope(endpoint: TtsEndpoint, text: string, secrets: Record<string, string>): Promise<Buffer> {
    const response = await this.post(
      `${trimSlash(endpoint.baseUrl)}/services/audio/tts/SpeechSynthesizer`,
      { 'Content-Type': 'application/json', Authorization: `Bearer ${secrets.apiKey}` },
      {
        model: endpoint.model || 'cosyvoice-v3-flash',
        input: { text, voice: endpoint.voice, format: 'mp3', sample_rate: 24000 },
      },
    )
    await this.expectOk(response, endpoint)
    const payload = (await response.json()) as { output?: { audio?: { data?: unknown; url?: unknown } } }
    const audio = payload.output?.audio
    if (typeof audio?.data === 'string' && audio.data) return Buffer.from(audio.data, 'base64')
    if (typeof audio?.url === 'string' && audio.url) {
      const download = await fetch(audio.url, { signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS) })
      if (!download.ok) throw new Error(`阿里百炼返回了音频地址，但下载失败（${download.status}）`)
      return Buffer.from(await download.arrayBuffer())
    }
    throw new Error(`阿里百炼没有返回音频，检查模型「${endpoint.model}」和音色「${endpoint.voice}」是否配对`)
  }

  /** Volcengine V1: appid + token, base64 in `data`, `code` 3000 means success. */
  private async speakVolc(endpoint: TtsEndpoint, text: string, tts: TtsSettings, secrets: Record<string, string>): Promise<Buffer> {
    const token = secrets.accessToken
    const response = await this.post(
      `${trimSlash(endpoint.baseUrl)}/api/v1/tts`,
      // The separator is a semicolon, not a space: that is what their docs show.
      { 'Content-Type': 'application/json', Authorization: `Bearer;${token}` },
      {
        app: { appid: secrets.appId, token, cluster: VOLC_CLUSTER },
        user: { uid: 'pirig' },
        audio: {
          voice_type: endpoint.voice,
          encoding: 'mp3',
          speed_ratio: Math.min(3, Math.max(0.2, 1 + tts.rate / 100)),
        },
        request: { reqid: randomUUID(), text, operation: 'query' },
      },
    )
    await this.expectOk(response, endpoint)
    const payload = (await response.json()) as { code?: unknown; message?: unknown; data?: unknown }
    if (payload.code !== 3000) throw new Error(`火山引擎返回 ${String(payload.code ?? '未知错误')}：${String(payload.message ?? '没有更多说明')}`)
    if (typeof payload.data !== 'string' || !payload.data) throw new Error('火山引擎没有返回音频，多半是这个音色没有授权')
    return Buffer.from(payload.data, 'base64')
  }

  private post(url: string, headers: Record<string, string>, body: unknown): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS),
    })
  }

  private async expectOk(response: Response, endpoint: TtsEndpoint): Promise<void> {
    if (response.ok) return
    const detail = await response.text().catch(() => '')
    throw new Error(`${endpoint.label} 返回 ${response.status}：${detail.slice(0, 200) || '没有更多说明'}`)
  }
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

/** One Edge request; resolves on stream end and never twice. */
function synthesize(engine: MsEdgeTTS, text: string, tts: TtsSettings): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(Buffer.concat(parts))
    }
    let stream: NodeJS.ReadableStream
    try {
      stream = engine.toStream(text, {
        rate: `${tts.rate >= 0 ? '+' : ''}${tts.rate}%`,
        pitch: `${tts.pitch >= 0 ? '+' : ''}${tts.pitch}Hz`,
      }).audioStream
    } catch (cause) {
      finish(cause instanceof Error ? cause : new Error(String(cause)))
      return
    }
    stream.on('data', (chunk: Buffer) => {
      parts.push(Buffer.from(chunk))
    })
    stream.on('end', () => finish())
    stream.on('close', () => finish())
    stream.on('error', (cause: Error) => finish(cause))
  })
}