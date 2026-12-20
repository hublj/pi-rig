import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SavedComposerImage } from '../../src/types/api/attachments'
import { rejectUnknownKeys, requireRecord, requireString } from './validation'

/** A path attachment is not inlined into the RPC frame, but it still lands in the user's data folder. */
export const MAX_COMPOSER_PATH_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_NAME_CHARS = 255
const MAX_BASE64_CHARS = Math.ceil(MAX_COMPOSER_PATH_IMAGE_BYTES / 3) * 4

const MIME_EXTENSIONS: Record<string, string> = {
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

function safeStem(name: string): string {
  const withoutExtension = basename(name).replace(/\.[^.]*$/, '')
  const cleaned = withoutExtension.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  return cleaned || 'image'
}

function requireImageBytes(value: unknown): Buffer {
  const encoded = requireString(value, 'attachment.data', { min: 1, max: MAX_BASE64_CHARS })
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new TypeError('attachment.data must be base64')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.byteLength === 0) throw new TypeError('image data must not be empty')
  if (bytes.byteLength > MAX_COMPOSER_PATH_IMAGE_BYTES) throw new TypeError('image exceeds the 64 MB path-attachment limit')
  return bytes
}

/**
 * Saves an oversized composer image under the app's attachments directory and
 * returns its absolute path. The renderer sends only the path to the harness in
 * the prompt; the harness's read tool opens the image locally.
 */
export async function saveComposerImage(directory: string, raw: unknown): Promise<SavedComposerImage> {
  const record = requireRecord(raw, 'attachment')
  rejectUnknownKeys(record, ['name', 'mimeType', 'data'], 'attachment')
  const name = requireString(record.name, 'attachment.name', { min: 1, max: MAX_NAME_CHARS, trim: true })
  const mimeType = requireString(record.mimeType, 'attachment.mimeType', { min: 1, max: 64, trim: true }).toLowerCase()
  const extension = MIME_EXTENSIONS[mimeType]
  if (!extension) throw new TypeError('attachment must be a PNG, JPEG, GIF, or WebP image')
  const bytes = requireImageBytes(record.data)
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  const filename = `${safeStem(name)}-${digest}.${extension}`
  await mkdir(directory, { recursive: true })
  const path = join(directory, filename)
  await writeFile(path, bytes)
  return { path, name: basename(name), size: bytes.byteLength }
}