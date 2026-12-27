import { resultText } from './events/parse'
import { pathLabel } from './local-paths'
import { extractImagePaths } from './turn-artifacts'
import type { TranscriptMessage } from '../types/api'

export interface GeneratedImage {
  path: string
  name: string
}

/** Image generation tool names across harness extensions (e.g. pirig_image_generate). */
export function isImageGenerationTool(name: string): boolean {
  return /(?:image|img).*(?:gen|create|draw|render)|(?:gen|create|draw|render).*(?:image|img)/i.test(name)
}

function normalizedPath(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
}

/** Successful generated-image paths from one tool execution_end event. */
export function eventGeneratedImagePaths(event: Record<string, unknown>): string[] {
  if (event.type !== 'tool_execution_end' || event.isError === true) return []
  const name = typeof event.toolName === 'string' ? event.toolName : ''
  if (!isImageGenerationTool(name)) return []
  return extractImagePaths(resultText(event.result))
}

/** Every image this session generated through an image tool, oldest first. */
export function collectGeneratedImages(messages: readonly TranscriptMessage[]): GeneratedImage[] {
  const seen = new Set<string>()
  const images: GeneratedImage[] = []
  const add = (path: string) => {
    const key = normalizedPath(path)
    if (seen.has(key)) return
    seen.add(key)
    images.push({ path, name: pathLabel(path) })
  }
  for (const message of messages) {
    let pendingImageTool = false
    for (const part of message.parts) {
      if (part.type === 'toolCall') {
        pendingImageTool = isImageGenerationTool(part.name)
        continue
      }
      if (part.type !== 'toolResult') continue
      if (pendingImageTool && part.isError !== true) {
        for (const path of extractImagePaths(part.text)) add(path)
      }
      pendingImageTool = false
    }
  }
  return images
}