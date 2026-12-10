import type { HarnessId } from './harness'

/** The streaming APIs a models config may name; the same set Prime/Pi/OMP accept. */
export const CUSTOM_PROVIDER_APIS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const
export type CustomProviderApi = (typeof CUSTOM_PROVIDER_APIS)[number]

/** One model row of a provider entry as the app can edit it. */
export interface CustomModelEntry {
  id: string
  name?: string
  reasoning?: boolean
  input?: Array<'text' | 'image'>
  contextWindow?: number
  maxTokens?: number
}

/** How the harness authenticates to a provider; `none` is what keyless local servers need. */
export type CustomProviderAuth = 'apiKey' | 'none' | 'oauth'

/** A provider already present in one or more harnesses' own models files. */
export interface CustomProviderView {
  id: string
  name?: string
  api: CustomProviderApi
  baseUrl: string
  hasApiKey: boolean
  apiKeyPreview?: string
  auth?: CustomProviderAuth
  models: CustomModelEntry[]
  /** Harnesses whose models file defines this provider. */
  sources: HarnessId[]
}

/** The provider file behind the active harness, plus its entries and fan-out targets. */
export interface CustomProvidersSnapshot {
  harness: HarnessId
  /** The active harness's own models file. */
  path: string
  providers: CustomProviderView[]
  /** Harnesses a save can write: installed ones plus the active harness. */
  targets: HarnessId[]
}

/** An add/edit submission; an empty or absent `apiKey` keeps the stored key. */
export interface CustomProviderSaveInput {
  id: string
  name?: string
  api?: CustomProviderApi
  baseUrl: string
  apiKey?: string
  clearApiKey?: boolean
  auth?: CustomProviderAuth
  models: CustomModelEntry[]
  /** Harnesses to write; omitted means every installed harness. */
  targets?: HarnessId[]
}

/** Ask a provider endpoint for its model list before saving. */
export interface CustomModelProbeRequest {
  api: CustomProviderApi
  baseUrl: string
  apiKey?: string
}

export interface CustomModelProbeResult {
  models: Array<{ id: string; name?: string; contextWindow?: number; maxTokens?: number }>
}
