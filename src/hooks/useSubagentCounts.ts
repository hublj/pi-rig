import { useEffect, useMemo, useRef, useState } from 'react'
import type { PiRigApi, SessionRecord } from '@/types/api'

/**
 * Polls the main process for live child counts of the listed sessions so
 * sidebar badges include running subagents, not just background tasks.
 * Counts are keyed by session file path.
 */
export function useSubagentCounts(api: PiRigApi['subagents'] | undefined, sessions: SessionRecord[]): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({})
  const entries = useMemo(
    () => sessions.flatMap((session) => session.filePath && !session.archived
      ? [{ parent: session.filePath, harness: session.harness }]
      : []).slice(0, 200),
    [sessions],
  )
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  // Session arrays are refreshed for status changes too; polling only resets
  // when the set of parent sessions or the harness actually changes.
  const entriesKey = entries.map((entry) => `${entry.harness}\0${entry.parent}`).join('\0')
  useEffect(() => {
    const targets = entriesRef.current
    if (!api || typeof api.runningCounts !== 'function' || targets.length === 0) {
      setCounts({})
      return
    }
    let alive = true
    let pending = false
    const refresh = async () => {
      if (pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        const next = await api.runningCounts(targets)
        if (alive) setCounts(next)
      } catch { /* Sidebar badges are best-effort; the session view still works. */ }
      finally { pending = false }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 4_000)
    const onVisible = () => { if (document.visibilityState !== 'hidden') void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [api, entriesKey])
  return counts
}