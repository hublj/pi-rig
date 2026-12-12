import { formattingLocaleTag, translate } from '@/lib/i18n'
import type { PiRigApi } from '@/types/api'
import { errorMessage } from './errors'

type ShellApi = Pick<PiRigApi['app'], 'openExternal' | 'revealPath'> & Partial<Pick<PiRigApi['app'], 'openPath'>>

/**
 * The main process answers these shell requests with a boolean instead of a
 * rejection so a denied path or URL cannot crash a caller. A dropped `false`
 * would leave the click looking like a no-op, so every caller turns the result
 * into display text: null means the request reached the operating system.
 *
 * Callers toast the returned text, and this module has no React context, so the
 * copy is resolved through the app-wide locale mirror when the reply arrives.
 */
export async function openExternalUrl(app: ShellApi, url: string): Promise<string | null> {
  try {
    return await app.openExternal(url) ? null : translate(formattingLocaleTag(), 'error.openExternalFailed', { url })
  } catch (error) {
    return errorMessage(error)
  }
}

export async function revealPath(app: ShellApi, path: string): Promise<string | null> {
  try {
    return await app.revealPath(path) ? null : translate(formattingLocaleTag(), 'error.revealPathFailed', { path })
  } catch (error) {
    return errorMessage(error)
  }
}

/** Open a file with its default app; older bridges fall back to revealing it. */
export async function openLocalPath(app: ShellApi, path: string): Promise<string | null> {
  if (!app.openPath) return revealPath(app, path)
  try {
    return await app.openPath(path) ? null : translate(formattingLocaleTag(), 'error.openPathFailed', { path })
  } catch (error) {
    return errorMessage(error)
  }
}
