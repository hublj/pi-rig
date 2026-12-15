import type { TtsVoiceOption } from '../../../src/types/api'

/**
 * The built-in Edge voice list.
 *
 * Microsoft exposes four hundred-odd voices; this is the curated subset that
 * matters for a Chinese-first interface plus the few English and Japanese
 * voices people actually reach for. An unknown id still works — the engine
 * passes it straight through — so this list is a convenience, not a gate.
 */
export const EDGE_VOICES: TtsVoiceOption[] = [
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔女声', locale: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 活泼女声', locale: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', label: '云希 · 年轻男声', locale: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', label: '云健 · 浑厚男声', locale: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', label: '云扬 · 播音男声', locale: 'zh-CN' },
  { id: 'zh-CN-YunxiaNeural', label: '云夏 · 少年音', locale: 'zh-CN' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北 · 东北女声', locale: 'zh-CN' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', label: '晓妮 · 陕西女声', locale: 'zh-CN' },
  { id: 'zh-HK-HiuMaanNeural', label: '曉曼 · 粤语女声', locale: 'zh-HK' },
  { id: 'zh-HK-WanLungNeural', label: '雲龍 · 粤语男声', locale: 'zh-HK' },
  { id: 'zh-TW-HsiaoChenNeural', label: '曉臻 · 台湾女声', locale: 'zh-TW' },
  { id: 'zh-TW-YunJheNeural', label: '雲哲 · 台湾男声', locale: 'zh-TW' },
  { id: 'en-US-AriaNeural', label: 'Aria · 美式女声', locale: 'en-US' },
  { id: 'en-US-GuyNeural', label: 'Guy · 美式男声', locale: 'en-US' },
  { id: 'en-US-JennyNeural', label: 'Jenny · 美式女声', locale: 'en-US' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia · 英式女声', locale: 'en-GB' },
  { id: 'ja-JP-NanamiNeural', label: '七海 · 日语女声', locale: 'ja-JP' },
  { id: 'ja-JP-KeitaNeural', label: '圭太 · 日语男声', locale: 'ja-JP' },
]

/** Voice id → locale, used to tag the SSML root language. */
export function localeForVoice(voice: string): string {
  return EDGE_VOICES.find((entry) => entry.id === voice)?.locale ?? 'zh-CN'
}
