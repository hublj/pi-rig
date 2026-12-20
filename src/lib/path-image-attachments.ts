// Oversized composer images are stored on disk by the main process. The harness
// receives only their absolute paths and reads them through its own read tool.

export interface PathImageAttachment {
  name: string
  path: string
}

export function appendPathImagesToPrompt(prompt: string, images: readonly PathImageAttachment[]): string {
  if (images.length === 0) return prompt
  const header = images.length === 1
    ? '[Attached image saved to disk because it is too large to inline. Use the read tool to view this file:]'
    : `[${images.length} attached images saved to disk because they are too large to inline. Use the read tool to view these files:]`
  return `${prompt}\n\n${header}\n${images.map((image) => `- ${image.path}`).join('\n')}`
}