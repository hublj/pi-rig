import type { MediaPreset } from '../types/api'

/**
 * Providers offered as starting points. Every entry speaks the OpenAI
 * `images/generations` shape except Gemini, whose native image model returns
 * inline data instead. Anything else the user runs (a gateway, a relay) can
 * still be added as a custom OpenAI-compatible endpoint, so this list is a
 * convenience layer rather than a closed set.
 *
 * Model ids are defaults, not a claim that the endpoint rejects others: the
 * edit field stays free text because providers add revisions faster than an
 * app can ship.
 */
export const MEDIA_PRESETS: readonly MediaPreset[] = [
  {
    id: 'sensenova',
    label: '日日新 SenseNova',
    protocol: 'openai-images',
    baseUrl: 'https://token.sensenova.cn/v1',
    models: ['sensenova-u1.6-lite', 'sensenova-u1.5-lite', 'sensenova-u1-fast', 'sensenova-u1-pro'],
    docsUrl: 'https://platform.sensenova.cn/docs',
  },
  {
    id: 'ark',
    label: '火山方舟 Seedream',
    protocol: 'openai-images',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seedream-4-0-250828', 'doubao-seedream-5-0-lite'],
    docsUrl: 'https://www.volcengine.com/docs/82379',
  },
  {
    id: 'openai',
    label: 'OpenAI Images',
    protocol: 'openai-images',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-image-1', 'gpt-image-1-mini'],
    docsUrl: 'https://platform.openai.com/docs/guides/images',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview'],
    docsUrl: 'https://ai.google.dev/gemini-api/docs/image-generation',
  },
  // Protocol templates: start empty so the user fills in whatever endpoint they
  // run. A brand preset is only a shortcut; nothing here assumes a vendor.
  {
    id: 'custom-openai',
    label: '',
    protocol: 'openai-images',
    baseUrl: '',
    models: [],
  },
  {
    id: 'custom-gemini',
    label: '',
    protocol: 'gemini',
    baseUrl: '',
    models: [],
  },
]

/** Human name for a preset: brand presets carry one, protocol templates get a localized label. */
export function mediaPresetLabel(preset: MediaPreset, labels: { openai: string; gemini: string }): string {
  if (preset.label) return preset.label
  return preset.protocol === 'gemini' ? labels.gemini : labels.openai
}

/** Aspect ratios each protocol accepts; the tool clamps to the nearest one. */
export const MEDIA_SIZES = ['1024x1024', '1536x1024', '1024x1536', '2048x2048'] as const
export type MediaSize = (typeof MEDIA_SIZES)[number]

export function isMediaSize(value: unknown): value is MediaSize {
  return typeof value === 'string' && (MEDIA_SIZES as readonly string[]).includes(value)
}
