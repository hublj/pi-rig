import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import type { PromptImage } from '@/types/api'
import { decodeTextAttachment, isTextAttachmentFile, MAX_TEXT_ATTACHMENT_BYTES } from '@/lib/file-attachments'
import { useI18n } from '@/lib/i18n'

const supportedImageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
export const MAX_COMPOSER_FILE_COUNT = 8
export const MAX_COMPOSER_IMAGE_SOURCE_BYTES = 1_350_000
export const MAX_COMPOSER_PATH_IMAGE_BYTES = 64 * 1024 * 1024

export interface ComposerImage extends PromptImage {
  id: string
  name: string
  size: number
}

/** An image over the inline budget: saved on disk by the main process and sent as a path. */
export interface ComposerPathImage {
  id: string
  name: string
  size: number
  mimeType: string
  path: string
  previewUrl: string
}

/** A text file read in full; it is sent inside the prompt rather than as an image part. */
export interface ComposerTextFile {
  id: string
  name: string
  size: number
  text: string
}

export interface ComposerUnsupportedFile {
  id: string
  name: string
  size: number
  mimeType: string
}

interface UseComposerImagesOptions {
  shortName: string
}

function base64FromBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return window.btoa(binary)
}

function isFileDrag(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

function createPreviewUrl(file: File): string {
  try {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : ''
  } catch { return '' }
}

function releasePreviewUrl(url: string): void {
  if (!url) return
  try { URL.revokeObjectURL(url) } catch { /* ignore */ }
}

export function useComposerImages({ shortName }: UseComposerImagesOptions) {
  const { t } = useI18n()
  const [images, setImages] = useState<ComposerImage[]>([])
  const [pathImages, setPathImages] = useState<ComposerPathImage[]>([])
  const [textFiles, setTextFiles] = useState<ComposerTextFile[]>([])
  const [unsupportedFiles, setUnsupportedFiles] = useState<ComposerUnsupportedFile[]>([])
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const imagesRef = useRef<ComposerImage[]>([])
  const pathImagesRef = useRef<ComposerPathImage[]>([])
  const textFilesRef = useRef<ComposerTextFile[]>([])
  const unsupportedFilesRef = useRef<ComposerUnsupportedFile[]>([])
  const pendingBatchesRef = useRef(0)
  const errorRevisionRef = useRef(0)
  const reservedCountRef = useRef(0)
  const reservedBytesRef = useRef(0)
  const dragDepthRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const updateError = useCallback((message: string) => {
    errorRevisionRef.current += 1
    setError(message)
  }, [])

  const fileName = useCallback((file: File, index: number) => file.name || t('composer.attachment.unnamedFile', { index: index + 1 }), [t])

  const addUnsupported = useCallback((files: readonly File[]) => {
    const added = files.map((file, index): ComposerUnsupportedFile => ({
      id: crypto.randomUUID(),
      name: fileName(file, index),
      size: file.size,
      mimeType: file.type.toLowerCase() || 'application/octet-stream',
    }))
    const next = [...unsupportedFilesRef.current, ...added]
    unsupportedFilesRef.current = next
    setUnsupportedFiles(next)
  }, [fileName])

  const readTextFiles = useCallback(async (files: readonly File[], startingErrorRevision: number) => {
    const oversized = files.find((file) => file.size > MAX_TEXT_ATTACHMENT_BYTES)
    if (oversized) updateError(t('composer.error.textFileTooLarge', { name: fileName(oversized, files.indexOf(oversized)) }))
    const readable = files.filter((file) => file.size <= MAX_TEXT_ATTACHMENT_BYTES)
    if (readable.length === 0) return

    reservedCountRef.current += readable.length
    pendingBatchesRef.current += 1
    setProcessing(true)
    try {
      // `text` is null for bytes that are not UTF-8 text and undefined when the read itself failed.
      const results = await Promise.all(readable.map(async (file) => {
        try {
          return { file, text: decodeTextAttachment(await file.arrayBuffer()) }
        } catch {
          return { file, text: undefined }
        }
      }))
      if (!mountedRef.current) return
      const added = results.flatMap(({ file, text }, index): ComposerTextFile[] => typeof text === 'string'
        ? [{ id: crypto.randomUUID(), name: fileName(file, index), size: file.size, text }]
        : [])
      if (added.length > 0) {
        const next = [...textFilesRef.current, ...added]
        textFilesRef.current = next
        setTextFiles(next)
      }
      const binary = results.filter(({ text }) => text === null).map(({ file }) => file)
      if (binary.length > 0) addUnsupported(binary)
      const failed = results.findIndex(({ text }) => text === undefined)
      if (failed !== -1) updateError(t('composer.error.textFileRead', { name: fileName(results[failed].file, failed) }))
      else if (errorRevisionRef.current === startingErrorRevision) setError('')
    } finally {
      reservedCountRef.current -= readable.length
      pendingBatchesRef.current -= 1
      if (mountedRef.current && pendingBatchesRef.current === 0) setProcessing(false)
    }
  }, [addUnsupported, fileName, t, updateError])

  const readImages = useCallback(async (imageFiles: readonly File[], startingErrorRevision: number) => {
    if (imageFiles.length === 0) return
    // `base64FromBuffer` is used for both inline data and oversized path saves, so both
    // branches share the same safe chunked encoding before anything crosses IPC.

    const displayName = (file: File, index: number) => file.name || t('composer.attachment.unnamedImage', { index: index + 1 })
    const oversized = imageFiles.find((file) => file.size > MAX_COMPOSER_PATH_IMAGE_BYTES)
    if (oversized) updateError(t('composer.error.imageTooLargeForPath', { name: displayName(oversized, imageFiles.indexOf(oversized)) }))
    const candidates = imageFiles.filter((file) => file.size <= MAX_COMPOSER_PATH_IMAGE_BYTES)
    if (candidates.length === 0) return

    const currentInlineBytes = imagesRef.current.reduce((sum, image) => sum + image.size, 0) + reservedBytesRef.current
    let remainingInlineBytes = Math.max(0, MAX_COMPOSER_IMAGE_SOURCE_BYTES - currentInlineBytes)
    const plans = candidates.map((file, index) => {
      const name = displayName(file, index)
      if (file.size <= remainingInlineBytes) {
        remainingInlineBytes -= file.size
        return { file, name, kind: 'inline' as const }
      }
      return { file, name, kind: 'path' as const }
    })
    const inlineBytes = plans.reduce((sum, plan) => sum + (plan.kind === 'inline' ? plan.file.size : 0), 0)

    reservedCountRef.current += candidates.length
    reservedBytesRef.current += inlineBytes
    pendingBatchesRef.current += 1
    setProcessing(true)
    try {
      type ReadResult =
        | { ok: true; kind: 'inline'; image: ComposerImage }
        | { ok: true; kind: 'path'; image: ComposerPathImage }
        | { ok: false; kind: 'inline' | 'path'; name: string }
      const results = await Promise.all(plans.map(async (plan): Promise<ReadResult> => {
        try {
          const mimeType = plan.file.type.toLowerCase()
          if (plan.kind === 'inline') {
            const data = base64FromBuffer(await plan.file.arrayBuffer())
            return {
              ok: true, kind: 'inline',
              image: { id: crypto.randomUUID(), name: plan.name, size: plan.file.size, type: 'image', mimeType, data },
            }
          }
          const attachments = window.pirig?.attachments
          if (!attachments) throw new Error('attachment bridge unavailable')
          const saved = await attachments.saveImage({
            name: plan.name,
            mimeType,
            data: base64FromBuffer(await plan.file.arrayBuffer()),
          })
          return {
            ok: true, kind: 'path',
            image: {
              id: crypto.randomUUID(), name: plan.name, size: plan.file.size, mimeType,
              path: saved.path, previewUrl: createPreviewUrl(plan.file),
            },
          }
        } catch {
          return { ok: false, kind: plan.kind, name: plan.name }
        }
      }))
      if (!mountedRef.current) {
        for (const result of results) if (result.ok && result.kind === 'path') releasePreviewUrl(result.image.previewUrl)
        return
      }
      const addedImages = results.flatMap((result) => result.ok && result.kind === 'inline' ? [result.image] : [])
      const addedPathImages = results.flatMap((result) => result.ok && result.kind === 'path' ? [result.image] : [])
      if (addedImages.length > 0) {
        const next = [...imagesRef.current, ...addedImages]
        imagesRef.current = next
        setImages(next)
      }
      if (addedPathImages.length > 0) {
        const next = [...pathImagesRef.current, ...addedPathImages]
        pathImagesRef.current = next
        setPathImages(next)
      }
      const failed = results.find((result): result is Extract<ReadResult, { ok: false }> => !result.ok)
      if (failed) {
        updateError(failed.kind === 'path'
          ? t('composer.error.imagePathSave', { name: failed.name })
          : t('composer.error.imageRead', { name: shortName }))
      } else if (errorRevisionRef.current === startingErrorRevision) setError('')
    } finally {
      reservedCountRef.current -= candidates.length
      reservedBytesRef.current -= inlineBytes
      pendingBatchesRef.current -= 1
      if (mountedRef.current && pendingBatchesRef.current === 0) setProcessing(false)
    }
  }, [shortName, t, updateError])

  const ingest = useCallback(async (files: readonly File[]) => {
    if (files.length === 0) return
    const startingErrorRevision = errorRevisionRef.current
    if (imagesRef.current.length + pathImagesRef.current.length + textFilesRef.current.length + unsupportedFilesRef.current.length + reservedCountRef.current + files.length > MAX_COMPOSER_FILE_COUNT) {
      updateError(t('composer.error.tooManyFiles', { count: MAX_COMPOSER_FILE_COUNT }))
      return
    }

    const isImage = (file: File) => supportedImageTypes.has(file.type.toLowerCase())
    const imageFiles = files.filter(isImage)
    const textFileCandidates = files.filter((file) => !isImage(file) && isTextAttachmentFile(file))
    const otherFiles = files.filter((file) => !isImage(file) && !isTextAttachmentFile(file))
    if (otherFiles.length > 0) {
      addUnsupported(otherFiles)
      setError('')
    }
    await Promise.all([readTextFiles(textFileCandidates, startingErrorRevision), readImages(imageFiles, startingErrorRevision)])
  }, [addUnsupported, readImages, readTextFiles, t, updateError])

  const clear = useCallback(() => {
    for (const image of pathImagesRef.current) releasePreviewUrl(image.previewUrl)
    imagesRef.current = []
    pathImagesRef.current = []
    textFilesRef.current = []
    unsupportedFilesRef.current = []
    setImages([])
    setPathImages([])
    setTextFiles([])
    setUnsupportedFiles([])
  }, [])

  const remove = useCallback((id: string) => {
    const removedPathImage = pathImagesRef.current.find((image) => image.id === id)
    if (removedPathImage) releasePreviewUrl(removedPathImage.previewUrl)
    const nextImages = imagesRef.current.filter((image) => image.id !== id)
    const nextPathImages = pathImagesRef.current.filter((image) => image.id !== id)
    const nextTextFiles = textFilesRef.current.filter((file) => file.id !== id)
    const nextFiles = unsupportedFilesRef.current.filter((file) => file.id !== id)
    imagesRef.current = nextImages
    pathImagesRef.current = nextPathImages
    textFilesRef.current = nextTextFiles
    unsupportedFilesRef.current = nextFiles
    setImages(nextImages)
    setPathImages(nextPathImages)
    setTextFiles(nextTextFiles)
    setUnsupportedFiles(nextFiles)
    updateError('')
  }, [updateError])

  const restoreWithinLimits = useCallback((restored: ComposerImage[], restoredTextFiles: readonly ComposerTextFile[] = [], restoredPathImages: readonly ComposerPathImage[] = []) => {
    const current = imagesRef.current
    const currentIds = new Set(current.map((image) => image.id))
    let count = current.length + pathImagesRef.current.length + textFilesRef.current.length + unsupportedFilesRef.current.length + reservedCountRef.current
    let bytes = current.reduce((sum, image) => sum + image.size, 0) + reservedBytesRef.current
    const accepted: ComposerImage[] = []
    let omitted = 0
    for (const image of restored) {
      if (currentIds.has(image.id)) continue
      if (count >= MAX_COMPOSER_FILE_COUNT || bytes + image.size > MAX_COMPOSER_IMAGE_SOURCE_BYTES) {
        omitted += 1
        continue
      }
      accepted.push(image)
      currentIds.add(image.id)
      count += 1
      bytes += image.size
    }
    if (accepted.length > 0) {
      const next = [...accepted, ...current]
      imagesRef.current = next
      setImages(next)
    }
    const currentTextFileIds = new Set(textFilesRef.current.map((file) => file.id))
    const acceptedTextFiles: ComposerTextFile[] = []
    for (const file of restoredTextFiles) {
      if (currentTextFileIds.has(file.id)) continue
      if (count >= MAX_COMPOSER_FILE_COUNT) {
        omitted += 1
        continue
      }
      acceptedTextFiles.push(file)
      count += 1
    }
    if (acceptedTextFiles.length > 0) {
      const next = [...acceptedTextFiles, ...textFilesRef.current]
      textFilesRef.current = next
      setTextFiles(next)
    }
    const currentPathIds = new Set(pathImagesRef.current.map((image) => image.id))
    const acceptedPathImages: ComposerPathImage[] = []
    for (const image of restoredPathImages) {
      if (currentPathIds.has(image.id)) continue
      if (count >= MAX_COMPOSER_FILE_COUNT) {
        omitted += 1
        releasePreviewUrl(image.previewUrl)
        continue
      }
      acceptedPathImages.push(image)
      currentPathIds.add(image.id)
      count += 1
    }
    if (acceptedPathImages.length > 0) {
      const next = [...acceptedPathImages, ...pathImagesRef.current]
      pathImagesRef.current = next
      setPathImages(next)
    }
    return { restored: accepted.length + acceptedTextFiles.length + acceptedPathImages.length, omitted }
  }, [])

  const onDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragging(true)
  }, [])

  const onDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }, [])

  const onDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (dragDepthRef.current === 0) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragging(false)
  }, [])

  const onDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    dragDepthRef.current = 0
    setDragging(false)
    void ingest(Array.from(event.dataTransfer.files))
  }, [ingest])

  return {
    images,
    imagesRef,
    pathImages,
    pathImagesRef,
    textFiles,
    textFilesRef,
    unsupportedFiles,
    unsupportedFilesRef,
    error,
    setError: updateError,
    processing,
    hasPending: () => pendingBatchesRef.current > 0,
    dragging,
    ingest,
    clear,
    remove,
    restoreWithinLimits,
    dragHandlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  }
}
