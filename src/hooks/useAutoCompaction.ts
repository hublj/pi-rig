import { useEffect, useRef } from 'react'
import type { PrimeContextUsage } from '@/types/api'

interface AutoCompactionOptions {
  usage?: PrimeContextUsage
  /** Compact once usage reaches this percentage; 0 disables the trigger. */
  threshold: number
  busy: boolean
  compacting: boolean
  /** Resets the "already asked" latch when the active session changes. */
  sessionKey: string
  compact(): void
}

/**
 * Compacts once when a session crosses the threshold the user chose. The latch
 * only re-arms after usage drops back below the threshold (a successful
 * compaction) or the session changes, so one long session cannot compact on
 * every token update.
 */
export function useAutoCompaction({ usage, threshold, busy, compacting, sessionKey, compact }: AutoCompactionOptions): void {
  const compactRef = useRef(compact)
  compactRef.current = compact
  const armed = useRef(true)

  useEffect(() => {
    if (!threshold || busy || compacting) return
    const percent = usage?.percent
    if (percent === null || percent === undefined) return
    if (percent < threshold) {
      armed.current = true
      return
    }
    if (!armed.current) return
    armed.current = false
    compactRef.current()
  }, [usage?.percent, threshold, busy, compacting, sessionKey])
}
