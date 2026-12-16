import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { ChildRosterView } from '@/components/ChildSessionRows'
import { useChildHistory } from '@/hooks/useChildHistory'
import { errorMessage } from '@/lib/errors'
import { useI18n } from '@/lib/i18n'
import type { HarnessId, PiRigApi, SessionRecord } from '@/types/api'
import type { ChildRoster, ChildSession } from '@/types/subagents'

const ChildHistoryPane = lazy(() => import('@/components/ChildHistoryPane'))
type RosterState = { parentFile: string; result: ChildRoster } | { parentFile: string; error: string }
function LoadingChildPane() {
  const { t } = useI18n()
  return <aside className="child-history-pane child-history-loading" aria-label={t('children.history')} role="status"><LoaderCircle className="spin" size={16} />{t('children.loading')}</aside>
}

/** Child inspection owns its reads and selection; the parent workspace is never activated or replaced. */
export function useChildWorkspace({ bridge, parent, harness, visible, rosterVisible, compact, setSidebarOpen }: {
  bridge: PiRigApi | null
  parent?: SessionRecord
  harness: HarnessId
  visible: boolean
  rosterVisible: boolean
  compact: boolean
  setSidebarOpen(open: boolean): void
}) {
  const api = bridge?.subagents
  // A session's own harness wins: switching the global harness must never make
  // a Pi session authorize its children against OMP's session directory (or vice versa).
  const childHarness = parent?.harness ?? harness
  const parentFile = visible ? parent?.filePath : undefined
  const [rosterState, setRosterState] = useState<RosterState>()
  const [selection, setSelection] = useState<{ parentFile: string; child: ChildSession }>()
  const [revision, setRevision] = useState(0)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  // Any harness that reports a roster can open a child in the pane: the pane
  // only reads history the API already serves, so gating it on one harness hid
  // the same view from every other one.
  const selected = selection?.parentFile === parentFile ? selection : undefined
  const observeRoster = rosterVisible || selected !== undefined
  useEffect(() => {
    if (!parentFile || !api || !observeRoster) return
    let alive = true
    let pending = false
    const refresh = async () => {
      if (pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        const result = await api.list(parentFile, childHarness)
        if (alive) setRosterState({ parentFile, result })
      } catch (error) {
        if (alive) setRosterState({ parentFile, error: errorMessage(error) })
      } finally { pending = false }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 3_000)
    const onVisible = () => { if (document.visibilityState !== 'hidden') void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [api, childHarness, observeRoster, parentFile, revision])
  const open = useCallback((child: ChildSession, trigger: HTMLButtonElement) => {
    if (!parentFile) return
    triggerRef.current = trigger
    setSelection({ parentFile, child })
    if (compact) setSidebarOpen(false)
  }, [compact, parentFile, setSidebarOpen])
  const close = useCallback(() => {
    setSelection(undefined)
    if (triggerRef.current?.isConnected) triggerRef.current.focus()
  }, [])
  const currentRoster = rosterState?.parentFile === parentFile ? rosterState : undefined
  const result = currentRoster && 'result' in currentRoster ? currentRoster.result : undefined
  const child = selected && (result?.supported ? result.children.find((item) => item.id === selected.child.id) : undefined) || selected?.child
  const history = useChildHistory(api, child ? parentFile : undefined, child?.id, childHarness)
  const retry = useCallback(() => setRevision((value) => value + 1), [])
  const roster = useMemo<ChildRosterView | undefined>(() => {
    // Harnesses without child history get no roster at all, so no note is shown in the sidebar.
    if (!parentFile || !api) return
    if (currentRoster && 'error' in currentRoster) return { kind: 'error', parentFile, message: currentRoster.error, retry }
    if (!result) return { kind: 'loading', parentFile }
    if (!result.supported) return
    return { kind: 'ready', parentFile, children: result.children, truncated: result.truncated, selectedId: child?.id, onSelect: open }
  }, [api, child?.id, childHarness, currentRoster, open, parentFile, result, retry])
  return {
    roster,
    /** Open one child in the pane — the card in the transcript calls this. */
    open,
    /** Re-read the roster now instead of waiting for the poll timer. */
    refresh: retry,
    isOpen: Boolean(child),
    pane: child ? <Suspense fallback={<LoadingChildPane />}><ChildHistoryPane key={`${parentFile}\0${child.id}`} child={child} state={history.state} harness={childHarness} onClose={close} onLoadEarlier={history.loadEarlier} onRefresh={history.refresh} onLatest={history.latest} /></Suspense> : null,
  }
}
