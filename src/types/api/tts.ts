/**
 * Read-aloud (TTS) settings and wire types.
 *
 * Two engines ship in 1.1:
 *  - `edge` speaks through Microsoft's Edge Read Aloud service. It needs no
 *    key and no install, which is why it is the default.
 *  - `endpoint` points at one of the configured speech endpoints below.
 *
 * Three providers ship as presets because none of them speaks OpenAI's
 * `/audio/speech` dialect, and a URL alone cannot describe any of them:
 *  - `mimo-chat` — Xiaomi MiMo rides on `/chat/completions`; the text goes in a
 *    message and the audio comes back as base64 inside the reply.
 *  - `dashscope-tts` — Alibaba answers with a download URL that must be fetched
 *    a second time.
 *  - `volc-tts` — Volcengine wants appid + token and answers with base64.
 *  - `openai-speech` — the only one where a bare URL is enough.
 *
 * The audio never touches disk: the main process answers with one base64 payload
 * and the renderer plays it from a blob URL.
 */
export const TTS_ENGINES = ['edge', 'endpoint'] as const
export type TtsEngine = (typeof TTS_ENGINES)[number]

export const TTS_PROTOCOLS = ['openai-speech', 'mimo-chat', 'dashscope-tts', 'volc-tts'] as const
export type TtsProtocol = (typeof TTS_PROTOCOLS)[number]

/** Bounds shared by the validator, the parser, and the settings sliders. */
export const TTS_RATE_RANGE = { min: -50, max: 100 } as const
export const TTS_PITCH_RANGE = { min: -50, max: 50 } as const

/** One credential box; Volcengine needs two, everyone else needs one. */
export interface TtsCredentialField {
  key: string
  label: string
  placeholder: string
}

/**
 * Which boxes the settings page shows for a protocol. The same table drives the
 * save handler, so an unknown key can never reach the encrypted store.
 */
export function ttsCredentialFields(protocol: TtsProtocol): TtsCredentialField[] {
  if (protocol === 'volc-tts') {
    return [
      { key: 'appId', label: 'APP ID', placeholder: '控制台里的 APP ID' },
      { key: 'accessToken', label: 'Access Token', placeholder: '和 APP ID 配对的那串' },
    ]
  }
  return [{ key: 'apiKey', label: 'API Key', placeholder: '粘贴密钥' }]
}

/** Where the protocol sends the request, relative to the endpoint's root. */
export function ttsProtocolPath(protocol: TtsProtocol): string {
  switch (protocol) {
    case 'mimo-chat':
      return '/chat/completions'
    case 'dashscope-tts':
      return '/services/audio/tts/SpeechSynthesizer'
    case 'volc-tts':
      return '/api/v1/tts'
    default:
      return '/audio/speech'
  }
}

/** One speech endpoint; the presets and the user's own additions share a shape. */
export interface TtsEndpoint {
  /** Stable slug; it also keys the stored secret. */
  id: string
  label: string
  protocol: TtsProtocol
  /** API root, e.g. https://api.xiaomimimo.com/v1. The protocol appends its path. */
  baseUrl: string
  /** Voice id sent to that endpoint; providers disagree, so free text wins. */
  voice: string
  /** Model id sent to that endpoint; blank omits the field. */
  model: string
  /** Suggestions for the voice box; typing something else stays allowed. */
  voices: string[]
  /** Suggestions for the model box. */
  models: string[]
  /** Local servers usually take no key, and asking for one only adds friction. */
  needsKey: boolean
  /** Shipped presets cannot be deleted, only edited. */
  builtin: boolean
}

export interface TtsSettings {
  /** Read every finished assistant reply aloud without a click. */
  autoRead: boolean
  engine: TtsEngine
  /** Voice id for the built-in Edge engine. */
  edgeVoice: string
  /** Speaking rate in percent, -50 to +100. */
  rate: number
  /** Pitch offset in Hz, -50 to +50. */
  pitch: number
  /** Endpoint used when `engine` is `endpoint`; blank keeps it off. */
  endpointId: string
}

/** One selectable voice, already labelled for the settings dropdown. */
export interface TtsVoiceOption {
  id: string
  label: string
  locale: string
}

/** Answer to one speak request; the renderer turns `audio` into a blob URL. */
export interface TtsSpeechResult {
  /** Base64 audio payload. Never persisted. */
  audio: string
  mime: string
  bytes: number
  elapsedMs: number
}

/** Result of the Settings试听 button. */
export interface TtsTestResult {
  bytes: number
  elapsedMs: number
  voice: string
}

/** What the renderer may know about stored secrets: which boxes are filled. */
export type TtsKeyPresence = Record<string, string[]>