import { ChevronLeft, ChevronRight, FolderOpen, Image as ImageIcon, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { collectGeneratedImages } from '@/lib/generated-images'
import { useI18n } from '@/lib/i18n'
import type { MediaImagePreview, TranscriptMessage } from '@/types/api'
import { IconButton, useAppShellOverlay, useFocusTrap } from '../ui'

interface GalleryPanelProps {
  messages: TranscriptMessage[]
  onRevealPath(path: string): void
}

const MIN_ZOOM = 1
const MAX_ZOOM = 6
const ZOOM_STEP = 0.25
const WHEEL_THRESHOLD = 24
const WHEEL_COOLDOWN_MS = 140

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100))
}

/** Read generated images from disk once per path and hand back a renderer-safe data URL. */
function useImagePreview(path?: string): { preview: MediaImagePreview | null; loading: boolean; failed: boolean } {
  const cache = useRef(new Map<string, MediaImagePreview>())
  const [state, setState] = useState<{ path?: string; preview: MediaImagePreview | null; loading: boolean; failed: boolean }>({ path, preview: null, loading: false, failed: false })

  useEffect(() => {
    if (!path) {
      setState({ path, preview: null, loading: false, failed: false })
      return
    }
    const cached = cache.current.get(path)
    if (cached) {
      setState({ path, preview: cached, loading: false, failed: false })
      return
    }
    const readImage = window.pirig?.media?.readImage
    if (!readImage) {
      setState({ path, preview: null, loading: false, failed: true })
      return
    }
    let cancelled = false
    setState({ path, preview: null, loading: true, failed: false })
    void Promise.resolve(readImage(path)).then((result) => {
      if (cancelled) return
      if (result) {
        cache.current.set(path, result)
        setState({ path, preview: result, loading: false, failed: false })
      } else {
        setState({ path, preview: null, loading: false, failed: true })
      }
    }).catch(() => {
      if (!cancelled) setState({ path, preview: null, loading: false, failed: true })
    })
    return () => { cancelled = true }
  }, [path])

  return { preview: state.path === path ? state.preview : null, loading: state.path === path ? state.loading : false, failed: state.path === path ? state.failed : false }
}

export function GalleryPanel({ messages, onRevealPath }: GalleryPanelProps) {
  const { t } = useI18n()
  const images = useMemo(() => collectGeneratedImages(messages), [messages])
  const lastPath = images.at(-1)?.path ?? ''
  const [index, setIndex] = useState(() => Math.max(images.length - 1, 0))
  const previousLastPath = useRef(lastPath)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  const lightboxRef = useFocusTrap<HTMLElement>(lightboxOpen, () => setLightboxOpen(false))
  useAppShellOverlay(lightboxOpen)

  useEffect(() => {
    if (lastPath !== previousLastPath.current) {
      previousLastPath.current = lastPath
      setIndex(Math.max(images.length - 1, 0))
      return
    }
    setIndex((current) => Math.max(0, Math.min(current, Math.max(images.length - 1, 0))))
  }, [images.length, lastPath])

  const safeIndex = images.length ? Math.max(0, Math.min(index, images.length - 1)) : 0
  const current = images[safeIndex]
  const { preview, loading, failed } = useImagePreview(current?.path)

  const select = (next: number) => {
    if (!images.length) return
    setIndex(Math.max(0, Math.min(images.length - 1, next)))
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || images.length <= 1) return
    let accumulated = 0
    let lastSwitch = 0
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return
      event.preventDefault()
      const now = Date.now()
      if (now - lastSwitch < WHEEL_COOLDOWN_MS) {
        accumulated = 0
        return
      }
      accumulated += event.deltaY
      if (Math.abs(accumulated) < WHEEL_THRESHOLD) return
      lastSwitch = now
      const direction = accumulated > 0 ? 1 : -1
      accumulated = 0
      setIndex((value) => Math.max(0, Math.min(images.length - 1, value + direction)))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [images.length])

  useEffect(() => {
    if (!lightboxOpen) return
    setZoom(1)
  }, [lightboxOpen, current?.path])

  useEffect(() => {
    if (!lightboxOpen) return
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      setZoom((value) => clampZoom(value + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)))
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [lightboxOpen])

  if (!images.length) {
    return <div className="inspector-scroll scroll-area gallery-panel gallery-panel--empty">
      <span className="gallery-empty__icon"><ImageIcon size={22}/></span>
      <strong>{t('inspector.images.empty.title')}</strong>
      <p>{t('inspector.images.empty.description')}</p>
    </div>
  }

  const openLightbox = () => setLightboxOpen(true)

  return <div className="inspector-scroll scroll-area gallery-panel">
    <div
      ref={stageRef}
      className="gallery-stage"
      tabIndex={0}
      aria-label={t('inspector.images.stage')}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); select(safeIndex - 1) }
        else if (event.key === 'ArrowRight') { event.preventDefault(); select(safeIndex + 1) }
      }}
    >
      {preview ? <button type="button" className="gallery-stage__preview" aria-label={t('inspector.images.expand')} onClick={openLightbox}>
        <img className="gallery-stage__image" src={preview.dataUrl} alt={current.name}/>
      </button> : null}
      {!preview && loading ? <span className="gallery-stage__state">{t('inspector.images.loading')}</span> : null}
      {!preview && !loading && failed ? <span className="gallery-stage__state">{t('inspector.images.missing')}</span> : null}
      {images.length > 1 ? <>
        <button type="button" className="gallery-stage__nav is-previous" aria-label={t('inspector.images.previous')} title={t('inspector.images.previous')} disabled={safeIndex <= 0} onClick={() => select(safeIndex - 1)}><ChevronLeft size={20}/></button>
        <button type="button" className="gallery-stage__nav is-next" aria-label={t('inspector.images.next')} title={t('inspector.images.next')} disabled={safeIndex >= images.length - 1} onClick={() => select(safeIndex + 1)}><ChevronRight size={20}/></button>
      </> : null}
    </div>
    <div className="gallery-meta">
      <div className="gallery-meta__text">
        <strong title={current.name}>{current.name}</strong>
        <span>{t('inspector.images.position', { index: safeIndex + 1, total: images.length })}</span>
      </div>
      <div className="gallery-meta__actions">
        <IconButton label={t('inspector.images.expand')} onClick={openLightbox} disabled={!preview}><ZoomIn size={15}/></IconButton>
        <IconButton label={t('inspector.images.reveal')} onClick={() => onRevealPath(current.path)}><FolderOpen size={15}/></IconButton>
      </div>
    </div>
    {images.length > 1 ? <p className="gallery-hint">{t('inspector.images.wheelHint')}</p> : null}
    {lightboxOpen ? createPortal(
      <div className="gallery-lightbox" role="presentation" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setLightboxOpen(false)
      }}>
        <section ref={lightboxRef} className="gallery-lightbox__panel" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
          <header className="gallery-lightbox__bar">
            <h2 id={titleId} className="gallery-lightbox__title">{current.name}<span>{t('inspector.images.position', { index: safeIndex + 1, total: images.length })}</span></h2>
            <div className="gallery-lightbox__tools">
              <button type="button" aria-label={t('inspector.images.zoomOut')} title={t('inspector.images.zoomOut')} disabled={!preview || zoom <= MIN_ZOOM} onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))}><ZoomOut size={16}/></button>
              <span className="gallery-lightbox__zoom">{Math.round(zoom * 100)}%</span>
              <button type="button" aria-label={t('inspector.images.zoomIn')} title={t('inspector.images.zoomIn')} disabled={!preview || zoom >= MAX_ZOOM} onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))}><ZoomIn size={16}/></button>
              <button type="button" aria-label={t('inspector.images.zoomReset')} title={t('inspector.images.zoomReset')} disabled={!preview} onClick={() => setZoom(1)}><RotateCcw size={15}/></button>
              <button type="button" aria-label={t('inspector.images.close')} title={t('inspector.images.close')} onClick={() => setLightboxOpen(false)}><X size={18}/></button>
            </div>
          </header>
          <div ref={canvasRef} className="gallery-lightbox__canvas" onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLightboxOpen(false)
          }}>
            <div className="gallery-lightbox__content">
              {preview ? <img
                className="gallery-lightbox__image"
                src={preview.dataUrl}
                alt={current.name}
                style={zoom === 1 ? undefined : { width: preview.width * zoom, height: preview.height * zoom, maxWidth: 'none', maxHeight: 'none' }}
              /> : <span className="gallery-lightbox__state">{loading ? t('inspector.images.loading') : t('inspector.images.missing')}</span>}
            </div>
          </div>
          {images.length > 1 ? <>
            <button type="button" className="gallery-lightbox__nav is-previous" aria-label={t('inspector.images.previous')} disabled={safeIndex <= 0} onClick={() => select(safeIndex - 1)}><ChevronLeft size={24}/></button>
            <button type="button" className="gallery-lightbox__nav is-next" aria-label={t('inspector.images.next')} disabled={safeIndex >= images.length - 1} onClick={() => select(safeIndex + 1)}><ChevronRight size={24}/></button>
          </> : null}
        </section>
      </div>,
      document.body,
    ) : null}
  </div>
}