import { Check, Copy, Quote, Type } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { requestComposerInsert } from '@/lib/composer-insert'
import { useI18n } from '@/lib/i18n'
import { quoteBlock } from '@/lib/quote'

export interface MessageMenuRequest {
  x: number
  y: number
  /** Selected passage, or the whole message when nothing is selected. */
  text: string
  /** Element selected by "Select All"; keeps action buttons out of the range. */
  content: HTMLElement
}

/**
 * Small localized menu for transcript messages. The native menu stays in charge
 * of editable fields, spellcheck and images; this one adds "Quote" to chat text
 * without leaking the app language into Chromium's English role labels.
 */
export function MessageContextMenu({ menu, onClose }: { menu: MessageMenuRequest; onClose(): void }) {
  const { t } = useI18n()
  const menuRef = useRef<HTMLDivElement | null>(null)
  const firstItemRef = useRef<HTMLButtonElement | null>(null)
  const closeTimer = useRef<number | null>(null)
  const [position, setPosition] = useState({ x: menu.x, y: menu.y })
  const [copied, setCopied] = useState(false)

  useLayoutEffect(() => {
    const element = menuRef.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    const margin = 8
    setPosition({
      x: Math.max(margin, Math.min(menu.x, window.innerWidth - rect.width - margin)),
      y: Math.max(margin, Math.min(menu.y, window.innerHeight - rect.height - margin)),
    })
  }, [menu.x, menu.y])

  useEffect(() => {
    firstItemRef.current?.focus()
    const pointer = (event: Event): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      onClose()
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    const dismiss = (): void => onClose()
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismiss, true)
    return () => {
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismiss, true)
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    }
  }, [onClose])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(menu.text)
      setCopied(true)
      closeTimer.current = window.setTimeout(onClose, 700)
    } catch {
      onClose()
    }
  }

  const quote = (): void => {
    requestComposerInsert(quoteBlock(menu.text))
    onClose()
  }

  const selectAll = (): void => {
    const selection = window.getSelection()
    if (selection) {
      const range = document.createRange()
      range.selectNodeContents(menu.content)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    onClose()
  }

  return createPortal(
    <div ref={menuRef} className="message-menu" role="menu" style={{ left: position.x, top: position.y }} onContextMenu={(event) => event.preventDefault()}>
      <button ref={firstItemRef} type="button" role="menuitem" onClick={() => void copy()}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
        <span>{t(copied ? 'transcript.copyAction.copied' : 'transcript.copyAction.copy')}</span>
      </button>
      <button type="button" role="menuitem" onClick={quote}>
        <Quote size={14} />
        <span>{t('transcript.quote')}</span>
      </button>
      <button type="button" role="menuitem" onClick={selectAll}>
        <Type size={14} />
        <span>{t('transcript.selectAll')}</span>
      </button>
    </div>,
    document.body,
  )
}
