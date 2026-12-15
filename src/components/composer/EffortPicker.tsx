import { useDismissableLayer } from '@/hooks/useDismissableLayer'
import { Check, ChevronDown, Gauge } from 'lucide-react'
import { memo, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { AgentThinkingLevel } from '@/types/api'
import { useI18n } from '@/lib/i18n'
import { THINKING_LEVEL_KEYS } from '@/lib/thinking-levels'

/** Relative depth of each level; drives the six-bar meter in the menu. */
const LEVEL_INTENSITY: Record<AgentThinkingLevel, number> = {
  off: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
}

interface EffortPickerProps {
  value: AgentThinkingLevel
  /** The current model's supported levels, in canonical order. */
  levels: readonly AgentThinkingLevel[]
  disabled?: boolean
  onChange(value: AgentThinkingLevel): void
}

/**
 * Composer reasoning-level picker. It replaces the native <select> here because
 * Chromium's popup is drawn as an OS menu: on a low composer it can land in the
 * middle of the window, clip the last levels, and ignore the app's theme. This
 * popover is anchored to the trigger and lists every level the model reports.
 */
export const EffortPicker = memo(function EffortPicker({ value, levels, disabled = false, onChange }: EffortPickerProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<AgentThinkingLevel>(value)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const selected = levels.includes(value) ? value : levels[0] ?? 'off'
  const activeIndex = Math.max(0, levels.indexOf(active))

  const close = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus())
  }
  const choose = (level: AgentThinkingLevel) => {
    onChange(level)
    close(true)
  }
  const moveActive = (direction: 1 | -1) => {
    if (!levels.length) return
    const next = (activeIndex + direction + levels.length) % levels.length
    setActive(levels[next])
  }

  useEffect(() => {
    if (!open) return
    setActive(selected)
    requestAnimationFrame(() => popoverRef.current?.focus())
  }, [open, selected])

  useEffect(() => {
    if (!open) return
    document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active, listId, open])

  // Escape stays on the popover so it can restore the trigger's focus.
  useDismissableLayer(open, (target) => target instanceof Node && Boolean(rootRef.current?.contains(target)), () => close(), { escape: false })

  const onPopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(true); return }
    if (!levels.length) return
    if (event.key === 'ArrowDown') { event.preventDefault(); moveActive(1) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); moveActive(-1) }
    else if (event.key === 'Home') { event.preventDefault(); setActive(levels[0]) }
    else if (event.key === 'End') { event.preventDefault(); setActive(levels.at(-1) ?? levels[0]) }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(levels[activeIndex]) }
  }

  return (
    <div className="effort-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="effort-picker__trigger"
        aria-label={t('composer.effort.label')}
        title={t('composer.effort.label')}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled || !levels.length}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Gauge size={12} aria-hidden="true" />
        <span className="effort-picker__label">{t(THINKING_LEVEL_KEYS[selected])}</span>
        <ChevronDown className="effort-picker__chevron" size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={popoverRef}
          className="effort-picker__popover"
          tabIndex={-1}
          onKeyDown={onPopoverKeyDown}
          onBlur={(event) => {
            const next = event.relatedTarget
            if (next instanceof Node && !rootRef.current?.contains(next)) close()
          }}
        >
          <div className="effort-picker__heading">
            <strong>{t('composer.effort.menuTitle')}</strong>
            <small>{t('composer.effort.menuHint', { count: levels.length })}</small>
          </div>
          <div className="effort-picker__list" id={listId} role="listbox" aria-label={t('composer.effort.label')} aria-activedescendant={`${listId}-${active}`} tabIndex={0}>
            {levels.map((level) => {
              const isSelected = level === selected
              const isActive = level === active
              const intensity = LEVEL_INTENSITY[level]
              return (
                <button
                  type="button"
                  key={level}
                  id={`${listId}-${level}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={isSelected}
                  className={`effort-picker__option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                  onMouseMove={() => setActive(level)}
                  onClick={() => choose(level)}
                >
                  <span className="effort-picker__check">{isSelected ? <Check size={13} /> : null}</span>
                  <span className="effort-picker__option-label">{t(THINKING_LEVEL_KEYS[level])}</span>
                  <span className="effort-picker__meter" aria-hidden="true">
                    {Array.from({ length: 6 }, (_, index) => (
                      <span key={index} className={index < intensity ? 'is-on' : ''} style={{ height: `${3 + index}px` }} />
                    ))}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
})
