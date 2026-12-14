import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'

/**
 * The trimmed prompt OMP task children start from lives in a plain file under
 * the app's user data, not in the packaged resources, so it survives a kernel
 * upgrade and can be edited by opening it in a text editor. Settings edits write
 * the same file, so both entry points stay in agreement.
 */
export function ompSubagentPromptPath(): string {
  return join(app.getPath('userData'), 'omp-subagent-prompt.md')
}

/** Null when the file is missing or blank, so callers can fall back to the built-in text. */
export async function readOmpSubagentPrompt(): Promise<string | null> {
  try {
    const text = await readFile(ompSubagentPromptPath(), 'utf8')
    return text.trim() ? text : null
  } catch {
    return null
  }
}

export async function writeOmpSubagentPrompt(text: string): Promise<void> {
  const path = ompSubagentPromptPath()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text, 'utf8')
}