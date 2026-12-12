import { isValidElement, memo, useEffect, useMemo, useRef, useState, type JSX, type MouseEvent, type ReactNode } from 'react'
import { FileText, Image as ImageIcon } from 'lucide-react'
import type { Components, ExtraProps } from 'react-markdown'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { openExternalUrl } from '@/lib/desktop-actions'
import { useI18n } from '@/lib/i18n'
import { useTranscriptActions } from './transcript/actions'

interface MarkdownTextProps {
  text: string
  /** Actively streaming text throttles Markdown re-parses to a coherent committed snapshot. */
  streaming?: boolean
}

const WINDOWS_ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/

/** Resolve a Markdown href/src to an absolute local path, including file URLs. */
function localPathFromValue(value?: string): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (WINDOWS_ABSOLUTE_PATH.test(trimmed)) return trimmed
  if (/^file:/i.test(trimmed)) {
    try {
      const url = new URL(trimmed)
      if (url.protocol !== 'file:') return null
      let path = decodeURIComponent(url.pathname)
      if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1)
      if (url.hostname) path = `//${url.hostname}${path}`
      return path
    } catch {
      return null
    }
  }
  try {
    const decoded = decodeURIComponent(trimmed)
    return WINDOWS_ABSOLUTE_PATH.test(decoded) ? decoded : null
  } catch {
    return null
  }
}

function pathLabel(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || path
}

function plainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(plainText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return plainText(node.props.children)
  return ''
}

/** Open a local path in its default app; this mirrors the transcript's clickable file chip. */
function LocalPathChip({ path, label, image = false }: { path: string; label?: string; image?: boolean }) {
  const actions = useTranscriptActions()
  if (!actions?.openPath) return null
  const Icon = image ? ImageIcon : FileText
  return <button
    type="button"
    className={`markdown-local-file${image ? ' markdown-local-file--image' : ''}`}
    title={path}
    onClick={() => actions.openPath?.(path)}
  >
    <Icon size={12} aria-hidden="true" />
    <span className="markdown-local-file__label">{label || pathLabel(path)}</span>
  </button>
}

function openMarkdownLink(event: MouseEvent<HTMLAnchorElement>, href?: string): void {
  if (!href) return
  event.preventDefault()
  if (href.startsWith('#')) {
    try { document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ block: 'start' }) } catch { /* malformed fragment */ }
    return
  }
  if (!/^(https?:|mailto:)/i.test(href)) return
  if (window.pirig) {
    void openExternalUrl(window.pirig.app, href).then((failure) => {
      // Transcript links have no toast surface of their own; the refusal still
      // has to leave a trace instead of looking like a dead link.
      if (failure) console.error('Opening a transcript link failed:', failure)
    })
    return
  }
  window.open(href, '_blank', 'noopener,noreferrer')
}

const markdownPlugins = [remarkGfm]

/**
 * Links and images carry user-visible text (a title and a placeholder), so they
 * live in named components instead of the module-level map: react-markdown
 * renders every entry as a component, which is what lets these read the locale.
 */
function MarkdownAnchor({ node: _node, href, children, ...props }: JSX.IntrinsicElements['a'] & ExtraProps) {
  const { t } = useI18n()
  const actions = useTranscriptActions()
  const localPath = localPathFromValue(href)
  if (localPath) {
    return actions?.openPath
      ? <LocalPathChip path={localPath} label={plainText(children) || undefined} />
      : <span className="markdown-link-unsupported" title={localPath}>{children}</span>
  }
  if (!href || !/^(https?:|mailto:|#)/i.test(href)) {
    return <span className="markdown-link-unsupported" title={href ? t('markdown.projectRelativeLink', { href }) : undefined}>{children}</span>
  }
  return <a {...props} href={href} rel="noreferrer" onClick={(event) => {
    // A plain web click should stay inside PiRig; modifier-click keeps the
    // system browser escape hatch that power users expect. Fragments and
    // mailto keep their normal behavior below.
    if (actions?.openLink && /^https?:/i.test(href) && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      actions.openLink(href)
      return
    }
    openMarkdownLink(event, href)
  }}><bdi>{children}</bdi></a>
}

function MarkdownImage({ alt, src }: JSX.IntrinsicElements['img'] & ExtraProps) {
  const { t } = useI18n()
  const actions = useTranscriptActions()
  const localPath = localPathFromValue(src)
  if (localPath && actions?.openPath) {
    return <LocalPathChip path={localPath} label={alt || pathLabel(localPath)} image />
  }
  return <span className="markdown-image-placeholder">{t('markdown.imagePlaceholder', { alt: alt || t('markdown.imageFallbackAlt') })}</span>
}

function MarkdownCode({ node: _node, className, children, ...props }: JSX.IntrinsicElements['code'] & ExtraProps) {
  const actions = useTranscriptActions()
  const raw = Array.isArray(children) ? children.join('') : String(children ?? '')
  const localPath = !className ? localPathFromValue(raw) : null
  if (localPath && actions?.openPath) {
    return <LocalPathChip path={localPath} label={pathLabel(localPath)} />
  }
  return <code {...props} className={className} dir="ltr">{children}</code>
}

function markdownUrlTransform(url: string): string {
  // Preserve an absolute Windows path or file URL so the components above can
  // turn it into a clickable chip instead of dropping it as an unknown scheme.
  return localPathFromValue(url) ? url : defaultUrlTransform(url)
}

/**
 * Each block resolves its own base direction from its first strong character.
 * The browser skips descendants that carry their own `dir`, so a paragraph
 * opening with LTR code still lays out RTL prose correctly.
 */
const markdownComponents: Components = {
  a: MarkdownAnchor,
  blockquote: ({ node: _node, ...props }) => <blockquote {...props} dir="auto" />,
  code: MarkdownCode,
  h1: ({ node: _node, ...props }) => <h1 {...props} dir="auto" />,
  h2: ({ node: _node, ...props }) => <h2 {...props} dir="auto" />,
  h3: ({ node: _node, ...props }) => <h3 {...props} dir="auto" />,
  h4: ({ node: _node, ...props }) => <h4 {...props} dir="auto" />,
  h5: ({ node: _node, ...props }) => <h5 {...props} dir="auto" />,
  h6: ({ node: _node, ...props }) => <h6 {...props} dir="auto" />,
  img: MarkdownImage,
  li: ({ node: _node, ...props }) => <li {...props} dir="auto" />,
  ol: ({ node: _node, ...props }) => <ol {...props} dir="auto" />,
  p: ({ node: _node, ...props }) => <p {...props} dir="auto" />,
  pre: ({ node: _node, children, ...props }) => <pre {...props} dir="ltr">{children}</pre>,
  td: ({ node: _node, ...props }) => <td {...props} dir="auto" />,
  th: ({ node: _node, ...props }) => <th {...props} dir="auto" />,
  ul: ({ node: _node, ...props }) => <ul {...props} dir="auto" />,
}

export const STREAMING_PARSE_INTERVAL_MS = 100

export interface StreamingParseState {
  /** How much of the text is committed to the Markdown parser. */
  boundary: number
  lastParseAt: number
}

/**
 * Decides how much of a streaming message to hand to the Markdown parser: the
 * boundary advances at most every STREAMING_PARSE_INTERVAL_MS, or immediately
 * when the unparsed tail crossed a newline; otherwise the caller keeps the
 * previous coherent snapshot visible and retries after `delayMs`.
 */
export function advanceStreamingParse(
  state: StreamingParseState,
  textLength: number,
  newlineInTail: boolean,
  now: number,
): { state: StreamingParseState; delayMs?: number } {
  if (state.boundary >= textLength) {
    return state.boundary === textLength ? { state } : { state: { boundary: textLength, lastParseAt: now } }
  }
  const elapsed = now - state.lastParseAt
  if (newlineInTail || elapsed >= STREAMING_PARSE_INTERVAL_MS) {
    return { state: { boundary: textLength, lastParseAt: now } }
  }
  return { state, delayMs: STREAMING_PARSE_INTERVAL_MS - elapsed }
}

/** Render model-authored Markdown without enabling raw HTML or remote images. */
export const MarkdownText = memo(function MarkdownText({ text, streaming = false }: MarkdownTextProps) {
  const parseStateRef = useRef<StreamingParseState>({ boundary: text.length, lastParseAt: 0 })
  const [, setParseRevision] = useState(0)

  useEffect(() => {
    if (!streaming) {
      if (parseStateRef.current.boundary !== text.length) {
        parseStateRef.current = { boundary: text.length, lastParseAt: parseStateRef.current.lastParseAt }
        setParseRevision((revision) => revision + 1)
      }
      return
    }
    const decide = (): number | undefined => {
      const current = parseStateRef.current
      const newlineInTail = text.indexOf('\n', Math.min(current.boundary, text.length)) !== -1
      const result = advanceStreamingParse(current, text.length, newlineInTail, Date.now())
      if (result.state !== current) {
        parseStateRef.current = result.state
        setParseRevision((revision) => revision + 1)
      }
      return result.delayMs
    }
    const delayMs = decide()
    if (delayMs === undefined) return
    const timer = window.setTimeout(() => { decide() }, delayMs)
    return () => window.clearTimeout(timer)
  }, [streaming, text])

  const boundary = streaming ? Math.min(parseStateRef.current.boundary, text.length) : text.length
  const parsedText = boundary === text.length ? text : text.slice(0, boundary)
  // Keep the committed Markdown subtree intact between parses. Rendering the
  // unparsed suffix as a sibling block makes punctuation and partial words
  // jump onto separate lines while tokens are still arriving.
  const markdown = useMemo(
    () => <ReactMarkdown remarkPlugins={markdownPlugins} skipHtml components={markdownComponents} urlTransform={markdownUrlTransform}>{parsedText}</ReactMarkdown>,
    [parsedText],
  )
  return <div className="prose">{markdown}</div>
})
