const WINDOWS_ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/

/** Resolve a Markdown href/src to an absolute local path, including file URLs. */
export function localPathFromValue(value?: string): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (WINDOWS_ABSOLUTE_PATH.test(trimmed)) return trimmed
  if (/^file:/i.test(trimmed)) {
    try {
      const url = new URL(trimmed)
      if (url.protocol !== 'file:') return null
      let path = decodeURIComponent(url.pathname)
      if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1)
      if (url.hostname) path = `//${url.hostname}${path}`
      return path
    } catch {
      return null
    }
  }
  try {
    const decoded = decodeURIComponent(trimmed)
    return WINDOWS_ABSOLUTE_PATH.test(decoded) ? decoded : null
  } catch {
    return null
  }
}

export function pathLabel(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || path
}
