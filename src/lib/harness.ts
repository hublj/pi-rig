import type { HarnessId } from '../types/api'

export const HARNESS_SELECTOR_ORDER: readonly HarnessId[] = ['pi', 'omp']

/** Product name shown in window chrome and the brand switcher. */
export const HARNESS_PRODUCT_NAMES: Record<HarnessId, string> = { omp: 'OMP Rig', pi: 'Pi Rig' }

/** The agent each harness runs, used in settings and error copy. */
export const HARNESS_AGENT_NAMES: Record<HarnessId, string> = { omp: 'OMP', pi: 'Pi' }

/** Short conversational name ("Pi is working"). */
export const HARNESS_SHORT_NAMES: Record<HarnessId, string> = { omp: 'OMP', pi: 'Pi' }

/** Provider documentation each harness links to from Settings. */
export const HARNESS_PROVIDER_DOCS: Record<HarnessId, string> = {
  omp: 'https://github.com/can1357/oh-my-pi/blob/main/docs/providers.md',
  pi: 'https://pi.dev',
}
