import { createPortal } from 'react-dom'
import { DatabaseZap, Minimize2 } from 'lucide-react'
import { useDismissableLayer } from '@/hooks/useDismissableLayer'
import { cacheHitRate, cacheTurns, sessionCacheTokens } from '@/lib/cache-stats'
import { useI18n } from '@/lib/i18n'
import type { SessionUsage, SessionUsageTokens, TranscriptMessage } from '@/types/api'
import { useAnchoredPanel } from './useAnchoredPanel'

const PANEL_WIDTH = 312
const PANEL_ESTIMATED_HEIGHT = 300
const RECENT_TURN_LIMIT = 6

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

function percentText(rate: number | null): string {
  return rate === null ? '—' : `${(rate * 100).toFixed(1)}%`
}

function promptTokens(tokens: SessionUsageTokens): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite
}

function TokenGrid({ tokens }: { tokens: SessionUsageTokens }) {
  const { t } = useI18n()
  return (
    <dl className="cache-panel__stats">
      <div><dt>{t('composer.cache.read')}</dt><dd>{formatTokens(tokens.cacheRead)}</dd></div>
      <div><dt>{t('composer.cache.write')}</dt><dd>{formatTokens(tokens.cacheWrite)}</dd></div>
      <div><dt>{t('composer.cache.input')}</dt><dd>{formatTokens(tokens.input)}</dd></div>
      <div><dt>{t('composer.cache.output')}</dt><dd>{formatTokens(tokens.output)}</dd></div>
    </dl>
  )
}

/**
 * Prompt-cache readout for the composer: a chip that shows the session's cache
 * hit share, and a panel with the live session totals, the last few turns, and
 * the compaction action. Figures come from what each harness recorded per
 * response; the live session reading wins when the runtime reports one.
 */
export function CachePanel({
  messages,
  sessionUsage,
  onCompact,
  compacting = false,
  disabled = false,
}: {
  messages: readonly TranscriptMessage[]
  sessionUsage?: SessionUsage
  onCompact?(): void
  compacting?: boolean
  disabled?: boolean
}) {
  const { t } = useI18n()
  const { open, anchor, style, triggerRef, panelRef, reveal, dismiss, cancelClose, scheduleClose } = useAnchoredPanel<HTMLButtonElement>({
    width: PANEL_WIDTH,
    estimatedHeight: PANEL_ESTIMATED_HEIGHT,
  })

  const sessionTokens = sessionCacheTokens(sessionUsage, messages)
  const sessionRate = cacheHitRate(sessionTokens)
  const turns = cacheTurns(messages, RECENT_TURN_LIMIT)
  const latest = turns[0]

  useDismissableLayer(
    open,
    (target) => panelRef.current?.contains(target as Node) === true || triggerRef.current?.contains(target as Node) === true,
    dismiss,
  )

  const chipLabel = t('composer.cache.chip', { rate: percentText(sessionRate) })

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`composer-cache ${open ? 'is-open' : ''}`}
        aria-label={chipLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={sessionTokens ? t('composer.cache.titleWithTotals', { read: formatTokens(sessionTokens.cacheRead), prompt: formatTokens(promptTokens(sessionTokens)) }) : t('composer.cache.empty')}
        onClick={() => (open ? dismiss() : reveal())}
      >
        <DatabaseZap size={13} aria-hidden="true" />
        <span>{t('composer.cache.label')}</span>
        <strong>{percentText(sessionRate)}</strong>
      </button>
      {open && anchor && style
        ? createPortal(
            <div
              ref={panelRef}
              role="dialog"
              aria-label={t('composer.cache.title')}
              className="cache-panel"
              style={style}
              onMouseEnter={cancelClose}
              onMouseLeave={scheduleClose}
            >
              <div className="cache-panel__head">
                <span>{t('composer.cache.session')}</span>
                <strong>{percentText(sessionRate)}</strong>
                <span className="cache-panel__head-meta">
                  {sessionTokens ? t('composer.cache.tokens', { read: formatTokens(sessionTokens.cacheRead), prompt: formatTokens(promptTokens(sessionTokens)) }) : '—'}
                </span>
              </div>
              {sessionTokens ? <TokenGrid tokens={sessionTokens} /> : <p className="cache-panel__empty">{t('composer.cache.empty')}</p>}

              <div className="cache-panel__section">
                <span>{t('composer.cache.turns')}</span>
                {latest ? <span className="cache-panel__latest">{t('composer.cache.latest', { rate: percentText(latest.hitRate) })}</span> : null}
              </div>
              {turns.length === 0
                ? <p className="cache-panel__empty">{t('composer.cache.empty')}</p>
                : (
                  <ul className="cache-panel__turns">
                    {turns.map((turn) => (
                      <li key={turn.id} className="cache-panel__turn">
                        <div className="cache-panel__turn-head">
                          <span className="cache-panel__turn-index">{t('composer.cache.turn', { count: turn.turn })} · {t('composer.cache.calls', { count: turn.responses })}</span>
                          <span className="cache-panel__turn-rate">{percentText(turn.hitRate)}</span>
                        </div>
                        <div className="cache-panel__turn-body">
                          <span className="cache-panel__turn-label" title={turn.label}>{turn.label ?? '—'}</span>
                          <span className="cache-panel__turn-tokens">
                            {t('composer.cache.tokens', { read: formatTokens(turn.tokens.cacheRead), prompt: formatTokens(promptTokens(turn.tokens)) })}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

              <p className="cache-panel__note">{t('composer.cache.note')}</p>

              {onCompact ? (
                <button
                  type="button"
                  className="cache-panel__compact"
                  disabled={disabled || compacting}
                  onClick={() => { dismiss(); onCompact() }}
                >
                  <Minimize2 size={13} aria-hidden="true" /> {t('composer.compact')}
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
