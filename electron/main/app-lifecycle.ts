import { dialog, type BrowserWindow } from 'electron'
import type { RuntimeInfo } from '../../src/types/api'
import type { MacBackgroundController } from './background'
import { StateCompatibilityError, StateMigrationError } from './store'
import { boundedErrorMessage } from './validation'

/** Work that would be lost by quitting: in-flight agent turns and armed schedules. */
export interface ActiveShutdownWork {
  runningAgents: number
  activeSchedules: boolean
}

export interface ShutdownPrompt {
  message: string
  detail: string
}

export function activeShutdownWork(runtimes: readonly RuntimeInfo[], hasActiveSchedules: boolean): ActiveShutdownWork {
  const running = runtimes.filter((runtime) => runtime.isStreaming
    || runtime.isCompacting === true
    || runtime.sessionActions?.active !== undefined
    || (runtime.sessionActions?.queuedCount ?? 0) > 0)
  return { runningAgents: running.length, activeSchedules: hasActiveSchedules }
}

/** Null when nothing is active, which is the signal to close without a prompt. */
export function shutdownPrompt(work: ActiveShutdownWork): ShutdownPrompt | null {
  const details: string[] = []
  if (work.runningAgents > 0) {
    details.push(work.runningAgents === 1
      ? 'An agent run is still in progress and will be stopped.'
      : `${work.runningAgents} agent runs are still in progress and will be stopped.`)
  }
  if (work.activeSchedules) details.push('Scheduled automations will not run while PiRig is closed.')
  if (details.length === 0) return null
  return {
    message: work.runningAgents > 0 ? 'Close PiRig while an agent is running?' : 'Close PiRig?',
    detail: details.join(' '),
  }
}

export async function confirmAppClose(window: BrowserWindow | null, prompt: ShutdownPrompt): Promise<boolean> {
  const options = {
    type: 'warning' as const,
    buttons: ['Cancel', 'Close PiRig'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: 'PiRig',
    ...prompt,
  }
  const { response } = window && !window.isDestroyed()
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options)
  return response === 1
}

/** Close the window normally first; calling app.quit() from a prevented close can leave the process behind. */
export function finishWindowClose(window: Pick<BrowserWindow, 'isDestroyed' | 'close'>, quit: () => void): void {
  if (window.isDestroyed()) quit()
  else window.close()
}

export interface StartupFailureDialog {
  title: string
  detail: string
}

export function startupFailureDialog(error: unknown): StartupFailureDialog | null {
  if (error instanceof StateMigrationError) {
    return { title: 'PiRig state migration failed', detail: boundedErrorMessage(error, 2_048) }
  }
  if (error instanceof StateCompatibilityError) {
    return { title: 'PiRig update required', detail: boundedErrorMessage(error, 2_048) }
  }
  return { title: 'PiRig could not start', detail: boundedErrorMessage(error, 2_048) }
}

export async function settleShutdown(
  steps: ReadonlyArray<PromiseLike<unknown>>,
  options: { watchdogMs?: number; log?: (message: string) => void; drain?: () => Promise<unknown> } = {},
): Promise<void> {
  const log = options.log ?? ((message: string) => console.error(message))
  const watchdogMs = options.watchdogMs ?? 10_000
  const settled = Promise.allSettled(steps).then(async (results) => {
    for (const result of results) {
      if (result.status === 'rejected') log(`PiRig shutdown step failed: ${boundedErrorMessage(result.reason)}`)
    }
    try { await options.drain?.() } catch (error) { log(`PiRig store shutdown failed: ${boundedErrorMessage(error)}`) }
  })
  let timer: NodeJS.Timeout | undefined
  const watchdog = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      log(`PiRig shutdown did not finish within ${watchdogMs} ms; quitting anyway`)
      resolve()
    }, watchdogMs)
    timer.unref?.()
  })
  try {
    await Promise.race([settled, watchdog])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function routeAllWindowsClosed(
  shutdownInProgress: boolean,
  background: Pick<MacBackgroundController, 'handleAllWindowsClosed'> | null,
  quit: () => void,
): void {
  if (shutdownInProgress) return
  if (!background?.handleAllWindowsClosed()) quit()
}


/** Activation may arrive while stores and IPC are still being initialized. */
export class ApplicationRevealQueue {
  private ready = false
  private pending: 'activation' | 'second instance' | undefined
  constructor(private readonly reveal: (reason: 'activation' | 'second instance') => void, private readonly shuttingDown: () => boolean) {}

  request(reason: 'activation' | 'second instance'): void {
    if (this.shuttingDown()) return
    if (this.ready) this.reveal(reason)
    else if (this.pending !== 'second instance') this.pending = reason
  }

  startupComplete(): void {
    this.ready = true
    const pending = this.pending
    this.pending = undefined
    if (pending) this.request(pending)
  }
}
