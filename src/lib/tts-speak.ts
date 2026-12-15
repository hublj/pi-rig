import type { TranscriptMessage } from '@/types/api'
import { playSpeech, speakingSnapshot, stopSpeech } from './tts-player'

/** The text an assistant message should say: its narrative parts, nothing else. */
export function messageSpeechText(message: TranscriptMessage): string {
  return message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

/**
 * Speak one message, or stop it when that same message is already playing.
 * Returns false when there was nothing to read.
 */
export async function speakMessage(message: TranscriptMessage): Promise<boolean> {
  const text = messageSpeechText(message)
  if (!text) return false
  if (speakingSnapshot().messageId === message.id) {
    stopSpeech()
    return true
  }
  const bridge = window.pirig?.tts
  if (!bridge) throw new Error('当前环境没有语音服务')
  const result = await bridge.speak(text)
  await playSpeech(result, message.id)
  return true
}
