import { dialog, nativeImage, type BrowserWindow, type OpenDialogOptions } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import { basename, dirname, extname, isAbsolute } from 'node:path'
import type { CustomSkinImage } from '../../src/types/api'

/** Keep the renderer bridge bounded; a skin is a background, not an asset pipeline. */
export const MAX_CUSTOM_SKIN_BYTES = 16 * 1024 * 1024

const IMAGE_MIME: Record<string, string> = {
  '.avif': 'image/avif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

/** Paths the user picked through the native dialog (plus the persisted one at boot). */
const approvedSkinPaths = new Set<string>()
const approvalKey = (path: string): string => process.platform === 'win32' ? path.toLowerCase() : path

export function approveCustomSkinPath(path: string): void {
  if (path) approvedSkinPaths.add(approvalKey(path))
}

export function isApprovedCustomSkinPath(path: string): boolean {
  return approvedSkinPaths.has(approvalKey(path))
}

/** Prefer the renderer's just-picked path over the store write still in flight. */
export function customSkinReadPath(requested: unknown, persisted: string): string {
  return typeof requested === 'string' && requested ? requested : persisted
}

export function customSkinMime(path: string): string | null {
  return IMAGE_MIME[extname(path).toLowerCase()] ?? null
}

/** Read a picked skin into the one renderer-safe shape. The path stays the persisted authority. */
export async function readCustomSkinFile(path: string): Promise<CustomSkinImage> {
  if (!isAbsolute(path) || path.includes('\0')) throw new TypeError('Custom skin path must be absolute')
  const mime = customSkinMime(path)
  if (!mime) throw new TypeError('Custom skin must be a PNG, JPEG, WebP, or AVIF image')
  const info = await stat(path)
  if (!info.isFile()) throw new TypeError('Custom skin path must be a file')
  if (info.size > MAX_CUSTOM_SKIN_BYTES) throw new TypeError('Custom skin must be 16 MB or smaller')
  const image = nativeImage.createFromPath(path)
  if (image.isEmpty()) throw new TypeError('Custom skin image could not be decoded')
  const { width, height } = image.getSize()
  if (!width || !height) throw new TypeError('Custom skin image has no pixels')
  const body = await readFile(path)
  return {
    path,
    name: basename(path),
    dataUrl: `data:${mime};base64,${body.toString('base64')}`,
    width,
    height,
  }
}

/** Opens the native picker; returns null when the user cancels. */
export async function chooseCustomSkin(window: BrowserWindow | null): Promise<CustomSkinImage | null> {
  const result = window
    ? await dialog.showOpenDialog(window, customSkinDialogOptions())
    : await dialog.showOpenDialog(customSkinDialogOptions())
  if (result.canceled || !result.filePaths[0]) return null
  const image = await readCustomSkinFile(result.filePaths[0])
  approveCustomSkinPath(image.path)
  return image
}

function customSkinDialogOptions(): OpenDialogOptions {
  return {
    title: 'Choose a custom skin image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif'] }],
  }
}

/**
 * Watch the selected file's folder and refresh when that same file is replaced.
 * The folder is watched rather than the file so an editor's atomic save (rename
 * over the target) does not silently end the watch on Windows.
 */
export function watchCustomSkin(path: string, onChange: () => void): () => void {
  if (!isAbsolute(path)) return () => undefined
  const target = basename(path)
  let timer: NodeJS.Timeout | null = null
  let watcher: FSWatcher
  try {
    watcher = watch(dirname(path), { persistent: false }, (_event, filename) => {
      if (filename && String(filename).toLowerCase() !== target.toLowerCase()) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        onChange()
      }, 250)
    })
    watcher.on('error', () => undefined)
  } catch {
    return () => undefined
  }
  return () => {
    if (timer) clearTimeout(timer)
    watcher.close()
  }
}
