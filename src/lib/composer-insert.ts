/**
 * Cross-component hand-off for "put this into the composer". The transcript and
 * the child-history pane live outside the composer's tree, so a window event is
 * the narrowest way to reach the one composer that is mounted without threading
 * a callback through every message.
 */
export const COMPOSER_INSERT_EVENT = 'pirig:composer-insert'

export function requestComposerInsert(text: string): void {
  const bounded = text.trim()
  if (!bounded) return
  window.dispatchEvent(new CustomEvent(COMPOSER_INSERT_EVENT, { detail: { text: bounded } }))
}
