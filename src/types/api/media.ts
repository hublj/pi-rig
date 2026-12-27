/**
 * Image-generation endpoints PiRig owns directly.
 *
 * Harness catalogs only describe chat models: `input: ['image']` means a model
 * can read an image, never that it can draw one. Image work therefore needs its
 * own endpoint list instead of a selection from the chat catalog.
 *
 * A key never travels to a renderer or a child process. Settings keep endpoint
 * metadata only; the main process stores the secret and the injected
 * `image_generate` tool calls back through the capability broker.
 */
export const MEDIA_PROTOCOLS = ['openai-images', 'gemini'] as const
export type MediaProtocol = (typeof MEDIA_PROTOCOLS)[number]

/** One endpoint the user added; `models` are the image model ids that endpoint accepts. */
export interface MediaEndpoint {
  /** Stable user-chosen slug; it also keys the stored secret. */
  id: string
  label: string
  protocol: MediaProtocol
  /** API root, e.g. https://token.sensenova.cn/v1. `/images/generations` is appended. */
  baseUrl: string
  models: string[]
}

/** Which endpoint and model an agent uses for image work; blank ids mean image generation is off. */
export interface MediaRouting {
  endpointId: string
  model: string
}

/** Result of one real image request from Settings; no file is written for a test. */
export interface MediaTestResult {
  endpoint: string
  model: string
  protocol: MediaProtocol
  bytes: number
  elapsedMs: number
}

/** A generated image read back for the inspector gallery; stays renderer-safe as a data URL. */
export interface MediaImagePreview {
  name: string
  dataUrl: string
  width: number
  height: number
}

/** A directory entry offered in Settings; adding one copies its fields into a MediaEndpoint. */
export interface MediaPreset {
  id: string
  label: string
  protocol: MediaProtocol
  baseUrl: string
  models: string[]
  docsUrl?: string
}
