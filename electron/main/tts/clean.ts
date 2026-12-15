/**
 * Turns one assistant reply from Markdown into something worth hearing.
 *
 * Reading the raw transcript aloud is worse than useless: the voice spells out
 * asterisks, backticks, and URLs. Code blocks are dropped entirely — hearing
 * source code helps nobody — while inline code keeps its text.
 */

/** Upper bound on one spoken reply; longer replies are cut rather than queued forever. */
const MAX_SPEECH_CHARS = 12_000

/** One synthesis request stays small so a long reply cannot blow the service deadline. */
const CHUNK_CHARS = 500

export function speechText(markdown: string): string {
  let text = markdown
  text = text.replace(/```[\s\S]*?```/g, ' ')
  text = text.replace(/~~~[\s\S]*?~~~/g, ' ')
  text = text.replace(/`([^`]*)`/g, '$1')
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/https?:\/\/\S+/g, ' ')
  text = text.replace(/^#{1,6}\s+/gm, '')
  text = text.replace(/^>\s?/gm, '')
  text = text.replace(/^\s*[-*+]\s+/gm, '')
  text = text.replace(/^\s*\d+[.)]\s+/gm, '')
  text = text.replace(/^\|?[\s:|-]+\|[\s:|-]*$/gm, '')
  text = text.replace(/\|/g, '，')
  text = text.replace(/[*_]{1,3}([^*_\n]+)[*_]{1,3}/g, '$1')
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, '')
  text = text.replace(/<[^>]{1,200}>/g, ' ')
  text = text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
  text = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
  return text.slice(0, MAX_SPEECH_CHARS)
}

/**
 * Splits cleaned text at sentence boundaries so each request stays short.
 * Falls back to hard slicing for a single run-on sentence with no punctuation.
 */
export function splitForSpeech(text: string, limit = CHUNK_CHARS): string[] {
  if (!text) return []
  const sentences = text.split(/(?<=[。！？!?；;…\n])/u).filter((part) => part.trim())
  const chunks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > limit) {
      chunks.push(current)
      current = sentence
    } else {
      current += sentence
    }
    while (current.length > limit) {
      chunks.push(current.slice(0, limit))
      current = current.slice(limit)
    }
  }
  if (current.trim()) chunks.push(current)
  return chunks
}
