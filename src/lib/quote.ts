/** Longest passage quoted into the composer; longer answers are cut, not refused. */
export const MAX_QUOTE_CHARS = 4_000

/**
 * Formats a passage as a Markdown block quote so the next prompt reads as a
 * reply to it. Blank lines become bare `>` markers, which keep one quote
 * block instead of splitting it into two.
 */
export function quoteBlock(text: string, limit = MAX_QUOTE_CHARS): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  const bounded = trimmed.length > limit ? `${trimmed.slice(0, limit).trimEnd()}…` : trimmed
  return bounded
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')
}
