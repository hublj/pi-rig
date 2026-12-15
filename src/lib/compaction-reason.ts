import type { CompactionReason } from '../types/api'

// Keyed by the type, so adding a reason there fails to compile until it is listed here.
const COMPACTION_REASONS: Record<CompactionReason, true> = {
  manual: true,
  threshold: true,
  overflow: true,
  requested: true,
  idle: true,
  incomplete: true,
}

/** Recognizes a compaction reason from live events and persisted compaction outcomes alike. */
export function isCompactionReason(value: unknown): value is CompactionReason {
  return typeof value === 'string' && Object.hasOwn(COMPACTION_REASONS, value)
}

/** Whether someone asked for the compaction rather than a trigger: Pi and the TypeScript kernel call it manual, the Rust harness calls it requested. */
export function isRequestedCompactionReason(value: unknown): value is 'manual' | 'requested' {
  return value === 'manual' || value === 'requested'
}
