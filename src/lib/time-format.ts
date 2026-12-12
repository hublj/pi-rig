import { translate, type ResolvedLocale } from './i18n'

const DAY_MS = 86_400_000

/** Epoch milliseconds for a transcript timestamp, or undefined when unusable. */
export function timestampMs(value?: string | number | null): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const ms = typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(ms) ? ms : undefined
}

function startOfDay(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function dayDelta(ms: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS)
}

function timeLabel(ms: number, locale: ResolvedLocale): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms)
}

function monthDayLabel(ms: number, locale: ResolvedLocale, withYear: boolean): string {
  return new Intl.DateTimeFormat(locale, { ...(withYear ? { year: 'numeric' as const } : {}), month: 'short', day: 'numeric' }).format(ms)
}

/** Full, unambiguous stamp for tooltips. */
export function formatFullStamp(value: string | number | undefined, locale: ResolvedLocale): string {
  const ms = timestampMs(value)
  if (ms === undefined) return ''
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms)
}

/** When a message was sent, or when an answer finished: today shows the clock, older entries add the date. */
export function formatMessageStamp(value: string | number | undefined, locale: ResolvedLocale, now = Date.now()): string {
  const ms = timestampMs(value)
  if (ms === undefined) return ''
  const delta = dayDelta(ms, now)
  if (delta <= 0) return translate(locale, 'transcript.time.today', { time: timeLabel(ms, locale) })
  if (delta === 1) return translate(locale, 'transcript.time.yesterday', { time: timeLabel(ms, locale) })
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear()
  return `${monthDayLabel(ms, locale, !sameYear)} ${timeLabel(ms, locale)}`
}

/** Last-activity label for a session row: time today, then yesterday, weekday, date, year. */
export function formatSessionStamp(value: string | number | undefined, locale: ResolvedLocale, now = Date.now()): string {
  const ms = timestampMs(value)
  if (ms === undefined) return ''
  const delta = dayDelta(ms, now)
  if (delta <= 0) return timeLabel(ms, locale)
  if (delta === 1) return translate(locale, 'sidebar.time.yesterday')
  if (delta < 7) return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(ms)
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear()
  return monthDayLabel(ms, locale, !sameYear)
}
