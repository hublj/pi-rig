import { useEffect, useRef } from 'react'
import type { AppSettings, HarnessId, PiRigApi } from '../types/api'

/**
 * Spawn the harness children as soon as a workspace directory is known, so the
 * first prompt lands on a warm runtime instead of paying the CLI start-up cost.
 *
 * The set of harnesses to restore is persisted (`warmedHarnesses`), which keeps
 * the previous session's shape: two kernels stay two, one stays one. A harness
 * that has never started is not invented here — the fallback is the one the
 * window is showing.
 */
export function useRuntimePrewarm(options: {
  bridge?: PiRigApi | null
  ready: boolean
  settings: AppSettings
  cwd?: string
  onWarmed: (harnesses: HarnessId[]) => void
}): void {
  const { bridge, ready, settings, cwd, onWarmed } = options
  const attemptedRef = useRef('')
  const onWarmedRef = useRef(onWarmed)
  onWarmedRef.current = onWarmed

  const enabled = settings.prewarmRuntimes
  const recorded = settings.warmedHarnesses.join(',')
  const activeHarness = settings.activeHarness
  const routing = settings.modelRouting
  const lastSelected = settings.lastSelectedModels

  useEffect(() => {
    if (!bridge || !ready || !enabled || !cwd) return
    // One pass per (cwd, recorded set). Re-running on every settings echo would
    // spawn duplicates right after the first batch reports itself as warmed.
    const attemptKey = `${cwd}|${recorded}|${activeHarness}`
    if (attemptedRef.current === attemptKey) return
    attemptedRef.current = attemptKey

    const targets: HarnessId[] = recorded
      ? (recorded.split(',') as HarnessId[]).filter(Boolean)
      : [activeHarness]

    void (async () => {
      const live = await bridge.agent.list().catch(() => [])
      const warmed: HarnessId[] = []
      for (const harness of targets) {
        if (live.some((runtime) => runtime.harness === harness && runtime.cwd === cwd)) {
          warmed.push(harness)
          continue
        }
        const model = routing[harness]?.main || lastSelected[harness] || ''
        try {
          await bridge.agent.start({
            cwd,
            ...(model ? { model } : {}),
            harness,
          })
          warmed.push(harness)
        } catch {
          // A prewarm failure must never surface as an error: the prompt path
          // starts the runtime itself and reports there if it still fails.
        }
      }
      if (warmed.length && warmed.join(',') !== recorded) onWarmedRef.current(warmed)
    })()
  }, [bridge, ready, enabled, cwd, recorded, activeHarness, routing, lastSelected])
}