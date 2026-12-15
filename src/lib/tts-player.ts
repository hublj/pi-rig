import type { TtsSpeechResult } from '@/types/api'

/**
 * One shared audio element for all read-aloud playback.
 *
 * Starting a new clip always stops the previous one: two replies overlapping is
 * never what the click meant. The tiny store below lets the speaker buttons
 * render their own state without threading props through the transcript.
 */
interface SpeakingState {
  speaking: boolean
  /** Message whose audio is playing, so its button can show a stop icon. */
  messageId: string | null
}

let audio: HTMLAudioElement | null = null
let objectUrl = ''
let state: SpeakingState = { speaking: false, messageId: null }
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeSpeaking(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function speakingSnapshot(): SpeakingState {
  return state
}

function setState(next: SpeakingState): void {
  state = next
  emit()
}

export function stopSpeech(): void {
  const element = audio
  audio = null
  if (element) {
    element.onended = null
    element.onerror = null
    element.pause()
    element.src = ''
  }
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl)
    objectUrl = ''
  }
  if (state.speaking) setState({ speaking: false, messageId: null })
}

export async function playSpeech(result: TtsSpeechResult, messageId: string): Promise<void> {
  stopSpeech()
  const binary = atob(result.audio)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  objectUrl = URL.createObjectURL(new Blob([bytes], { type: result.mime }))
  const element = new Audio(objectUrl)
  element.onended = () => {
    stopSpeech()
  }
  element.onerror = () => {
    stopSpeech()
  }
  audio = element
  setState({ speaking: true, messageId })
  await element.play()
}
