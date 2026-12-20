import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { saveComposerImage } from '../../electron/main/composer-attachments'

const PNG_BYTES = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString('base64')

describe('composer path attachments', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'pirig-attachments-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it('writes the image into the attachments directory and returns its absolute path', async () => {
    const saved = await saveComposerImage(directory, { name: '大图 1.png', mimeType: 'image/png', data: PNG_BASE64 })
    expect(saved).toMatchObject({ name: '大图 1.png', size: PNG_BYTES.byteLength })
    expect(saved.path.startsWith(directory)).toBe(true)
    expect(saved.path.endsWith('.png')).toBe(true)
    expect(new Uint8Array(await readFile(saved.path))).toEqual(PNG_BYTES)
    expect((await stat(saved.path)).isFile()).toBe(true)
  })

  it('uses the MIME type for the extension and hashes identical bytes to the same path', async () => {
    const first = await saveComposerImage(directory, { name: '../../photo.jpeg', mimeType: 'image/webp', data: PNG_BASE64 })
    const second = await saveComposerImage(directory, { name: 'photo.txt', mimeType: 'image/webp', data: PNG_BASE64 })
    expect(first.path.endsWith('.webp')).toBe(true)
    expect(first.path).toBe(second.path)
    expect(first.name).toBe('photo.jpeg')
    expect(first.path.startsWith(directory)).toBe(true)
  })

  it('falls back to a generic stem when the filename has no usable characters', async () => {
    const saved = await saveComposerImage(directory, { name: '!!!.png', mimeType: 'image/png', data: PNG_BASE64 })
    expect(saved.path).toMatch(/[\\/]image-[0-9a-f]{16}\.png$/)
  })

  it('rejects non-image types, empty data, bad base64, and unknown fields', async () => {
    await expect(saveComposerImage(directory, { name: 'x.txt', mimeType: 'text/plain', data: PNG_BASE64 })).rejects.toThrow('PNG, JPEG, GIF, or WebP')
    await expect(saveComposerImage(directory, { name: 'x.png', mimeType: 'image/png', data: '' })).rejects.toThrow('too short')
    await expect(saveComposerImage(directory, { name: 'x.png', mimeType: 'image/png', data: 'not base64!' })).rejects.toThrow('must be base64')
    await expect(saveComposerImage(directory, { name: 'x.png', mimeType: 'image/png', data: PNG_BASE64, extra: true })).rejects.toThrow('extra is not supported')
  })
})