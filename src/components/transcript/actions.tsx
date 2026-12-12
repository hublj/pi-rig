import { createContext, useContext } from 'react'

/** User-facing actions available to links inside a transcript. */
export interface TranscriptActions {
  /** Open a web URL in the in-app browser. */
  openLink?(url: string): void
  /** Open an authorized local file with the OS default application. */
  openPath?(path: string): void
}

const TranscriptActionsContext = createContext<TranscriptActions | null>(null)

export const TranscriptActionsProvider = TranscriptActionsContext.Provider

export function useTranscriptActions(): TranscriptActions | null {
  return useContext(TranscriptActionsContext)
}
