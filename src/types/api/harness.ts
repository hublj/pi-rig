export const HARNESS_IDS = ['omp', 'pi'] as const
export type HarnessId = (typeof HARNESS_IDS)[number]
export interface HarnessStatus {
  path: string | null
  version: string | null
  problem?: {
    path: string
    reason: string
  }
}
