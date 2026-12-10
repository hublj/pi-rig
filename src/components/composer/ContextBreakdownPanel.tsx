import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismissableLayer } from '@/hooks/useDismissableLayer'
import { contextBreakdown, type ContextRow } from '@/lib/context-breakdown'
import { useI18n } from '@/lib/i18n'
import type { PrimeContextUsage, PromptPrefixSection, SessionUsage, TranscriptMessage } from '@/types/api'

const PANEL_WIDTH = 320
const PREFIX_LABEL_KEYS: Partial<Record<ContextRow['kind'], Parameters<ReturnType<typeof useI18n>['t']>[0]>> = {
  'prefix-prompt': 'context.panel.prefixPrompt',
  'prefix-tools': 'context.panel.prefixTools',
  'prefix-skills': 'context.panel.prefixSkills',
  'prefix-instructions': 'context.panel.prefixInstructions',
}
const PANEL_ESTIMATED_HEIGHT = 320
const VIEWPORT_EDGE = 12

interface Anchor {
  left: number
  width: number
  top?: number
  bottom?: number
}

/** A row's display name: translated for the fixed kinds, the harness's own name otherwise. */
function rowLabel(row: ContextRow, t: ReturnType<typeof useI18n>['t']): string {
  const key = PREFIX_LABEL_KEYS[row.kind]
  if (key) return t(key)
  if (row.kind === 'unattributed') return t('context.panel.prefix')
  if (row.kind === 'free') return t('context.panel.free')
  return row.label
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

function share(tokens: number, window: number | null): string {
  if (window === null || window <= 0) return ''
  const percent = (tokens / window) * 100
  if (percent > 0 && percent < 0.1) return '<0.1%'
  return `${percent.toFixed(1)}%`
}

/**
 * The composer's context dial, made inspectable: hovering or focusing it opens
 * a panel that lists what fills the window — the prompt prefix the harness
 * builds, every tool by name, then the conversation turn by turn — and how much
 * each holds.
 *
 * The rows are an estimate over the transcript; the harness reading is the
 * authority. The difference between them is the prefix the transcript cannot
 * show, so it is listed as its own row instead of being hidden.
 */
export function ContextBreakdownPanel({
  contextUsage,
  sessionUsage,
  messages,
  contextWindow: modelContextWindow,
  promptPrefix,
}: {
  contextUsage?: PrimeContextUsage
  sessionUsage?: SessionUsage
  messages: readonly TranscriptMessage[]
  /** The selected model's window; the fallback reading when no runtime reports one. */
  contextWindow?: number
  /** Prefix pieces the harness reported at runtime; absent when it reports none. */
  promptPrefix?: PromptPrefixSection[]
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const triggerRef = useRef<HTMLSpanElement>(null)
  const dialRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)

  const breakdown = contextBreakdown(messages, contextUsage, modelContextWindow, promptPrefix)
  const usedTokens = breakdown.usedTokens
  // A session with no live runtime still has the model's window; the rows then
  // read against it instead of showing bare counts.
  const contextWindow = breakdown.contextWindow ?? modelContextWindow ?? null
  const percent = usedTokens !== null && contextWindow ? Math.min(100, (usedTokens / contextWindow) * 100) : null

  const updateAnchor = useCallback(() => {
    const rect = (dialRef.current ?? triggerRef.current)?.getBoundingClientRect()
    if (!rect) return
    const viewportWidth = Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 1024
    const viewportHeight = Number.isFinite(window.innerHeight) && window.innerHeight > 0 ? window.innerHeight : 768
    const width = Math.min(PANEL_WIDTH, viewportWidth - VIEWPORT_EDGE * 2)
    const left = Math.max(VIEWPORT_EDGE, Math.min(rect.right - width, viewportWidth - width - VIEWPORT_EDGE))
    if (rect.top >= PANEL_ESTIMATED_HEIGHT + VIEWPORT_EDGE) {
      setAnchor({ bottom: viewportHeight - rect.top + 8, left, width })
      return
    }
    setAnchor({ left, top: rect.bottom + 8, width })
  }, [])

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }, [])

  const reveal = useCallback(() => {
    cancelClose()
    updateAnchor()
    setOpen(true)
  }, [cancelClose, updateAnchor])

  const dismiss = useCallback(() => {
    cancelClose()
    setOpen(false)
  }, [cancelClose])

  const scheduleClose = useCallback(() => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => setOpen(false), 120)
  }, [cancelClose])

  useEffect(() => () => cancelClose(), [cancelClose])

  useLayoutEffect(() => {
    if (!open) return
    const reposition = () => updateAnchor()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, updateAnchor])

  useDismissableLayer(
    open,
    (target) => panelRef.current?.contains(target as Node) === true || dialRef.current?.contains(target as Node) === true,
    dismiss,
  )

  const style = anchor
    ? { left: anchor.left, width: anchor.width, ...(anchor.top === undefined ? {} : { top: anchor.top }), ...(anchor.bottom === undefined ? {} : { bottom: anchor.bottom }) }
    : undefined

  const label = usedTokens === null
    ? t('cost.contextUnavailable')
    : t('cost.tokens', { used: usedTokens.toLocaleString('en-US'), total: (contextWindow ?? 0).toLocaleString('en-US') })

  return (
    <>
      <span
        role="meter"
        tabIndex={0}
        ref={dialRef}
        aria-label={t('composer.context.usage')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent === null ? undefined : Math.round(percent)}
        aria-valuetext={label}
        title={label}
        data-tooltip={label}
        className={`context-usage-dial ${percent === null ? 'is-unavailable' : percent >= 95 ? 'is-critical' : percent >= 80 ? 'is-warning' : ''}`}
        style={{ '--context-percent': `${percent ?? 0}%` } as React.CSSProperties}
        onMouseEnter={reveal}
        onMouseLeave={scheduleClose}
        onFocus={reveal}
        onBlur={scheduleClose}
        onClick={() => (open ? dismiss() : reveal())}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          if (open) dismiss()
          else reveal()
        }}
      >
        <span>{percent === null ? '—' : Math.min(99, Math.round(percent))}</span>
      </span>
      {open && anchor && style
        ? createPortal(
            <div
              ref={panelRef}
              role="dialog"
              aria-label={t('context.panel.title')}
              className="context-panel"
              style={style}
              onMouseEnter={cancelClose}
              onMouseLeave={scheduleClose}
            >
              <div className="context-panel__head">
                <span>{t('context.panel.used')}</span>
                <strong>{percent === null ? '—' : `${Math.round(percent)}%`}</strong>
                <span className="context-panel__tokens">
                  {usedTokens === null ? '—' : formatTokens(usedTokens)}
                  {contextWindow === null ? '' : ` / ${formatTokens(contextWindow)}`}
                </span>
              </div>
              <ul className="context-panel__rows">
                {breakdown.rows.map((row) => (
                  <li key={row.key} className={`context-panel__row is-${row.kind}`}>
                    <span className="context-panel__swatch" aria-hidden="true" />
                    <span className="context-panel__label" title={row.label}>
                      {rowLabel(row, t)}
                    </span>
                    <span className="context-panel__value">{formatTokens(row.tokens)}</span>
                    <span className="context-panel__share">{share(row.tokens, contextWindow)}</span>
                  </li>
                ))}
              </ul>
              {breakdown.rows.length === 0 ? <p className="context-panel__empty">{t('context.panel.empty')}</p> : null}
              {sessionUsage?.tokens ? (
                <p className="context-panel__foot">
                  {t('cost.sessionTokens', {
                    input: sessionUsage.tokens.input.toLocaleString('en-US'),
                    output: sessionUsage.tokens.output.toLocaleString('en-US'),
                    cached: (sessionUsage.tokens.cacheRead + sessionUsage.tokens.cacheWrite).toLocaleString('en-US'),
                  })}
                </p>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
