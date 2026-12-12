import { beforeAll, describe, expect, it } from 'vitest'
import { formatMessageStamp, formatSessionStamp } from '../../src/lib/time-format'
import { loadLocale } from '../../src/lib/i18n'

beforeAll(async () => {
  await Promise.all([loadLocale('zh-CN'), loadLocale('ja')])
})

const now = new Date(2026, 11, 12, 23, 45).getTime()
const at = (month: number, day: number, hour: number, minute: number, year = 2026): number => new Date(year, month - 1, day, hour, minute).getTime()

describe('message timestamps', () => {
  it('shows the date word and clock for today', () => {
    expect(formatMessageStamp(at(12, 12, 9, 5), 'en', now)).toBe('Today 09:05')
    expect(formatMessageStamp(at(12, 12, 9, 5), 'zh-CN', now)).toBe('今天 09:05')
    expect(formatMessageStamp(at(12, 12, 9, 5), 'ja', now)).toBe('今日 09:05')
  })

  it('names yesterday with the clock', () => {
    expect(formatMessageStamp(at(12, 11, 22, 10), 'en', now)).toBe('Yesterday 22:10')
    expect(formatMessageStamp(at(12, 11, 22, 10), 'zh-CN', now)).toBe('昨天 22:10')
    expect(formatMessageStamp(at(12, 11, 22, 10), 'ja', now)).toBe('昨日 22:10')
  })

  it('adds the date for older messages and the year when it differs', () => {
    expect(formatMessageStamp(at(3, 3, 9, 5), 'en', now)).toBe('Mar 3 09:05')
    expect(formatMessageStamp(at(3, 3, 9, 5), 'zh-CN', now)).toBe('3月3日 09:05')
    expect(formatMessageStamp(at(12, 31, 22, 10, 2025), 'en', now)).toBe('Dec 31, 2025 22:10')
  })

  it('returns nothing for unusable values', () => {
    expect(formatMessageStamp(undefined, 'en', now)).toBe('')
    expect(formatMessageStamp('not a date', 'en', now)).toBe('')
  })
})

describe('session timestamps', () => {
  it('shows the clock for today and a word for yesterday', () => {
    expect(formatSessionStamp(at(12, 12, 23, 45), 'en', now)).toBe('23:45')
    expect(formatSessionStamp(at(12, 11, 22, 10), 'en', now)).toBe('Yesterday')
    expect(formatSessionStamp(at(12, 11, 22, 10), 'zh-CN', now)).toBe('昨天')
  })

  it('uses the weekday within the week, then the date, then the year', () => {
    expect(formatSessionStamp(at(12, 9, 8, 0), 'en', now)).toBe('Wed')
    expect(formatSessionStamp(at(3, 3, 9, 5), 'en', now)).toBe('Mar 3')
    expect(formatSessionStamp(at(3, 3, 9, 5), 'zh-CN', now)).toBe('3月3日')
    expect(formatSessionStamp(at(12, 31, 22, 10, 2025), 'en', now)).toBe('Dec 31, 2025')
  })

  it('returns nothing for unusable values', () => {
    expect(formatSessionStamp(undefined, 'en', now)).toBe('')
  })
})
