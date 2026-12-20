/** One finished turn announced to the main process for sound, toast and taskbar badge. */
export interface TurnCompleteNotificationInput {
  /** Session JSONL path; identifies the finished chat for acknowledgement. */
  sessionFile: string
  /** Localized notification heading shown by the OS. */
  title: string
  /** Localized notification body shown by the OS. */
  body: string
  /** True when the finished chat is the one on screen; the main process still checks window focus. */
  visible: boolean
}

export interface TurnCompleteNotificationResult {
  /** True when the completion raised an alert (sound and taskbar badge were applied). */
  alert: boolean
}

/** Sent when the user clicks a completion notification. */
export interface TurnSessionOpenEvent {
  sessionFile: string
}