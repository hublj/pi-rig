import { describe, expect, it } from 'vitest'
import { speechText, splitForSpeech } from '../../electron/main/tts/clean'

describe('speechText', () => {
  it('drops fenced code blocks entirely', () => {
    const text = speechText('先看这段：\n```ts\nconst answer = 42\n```\n然后继续。')
    expect(text).not.toContain('const')
    expect(text).toContain('先看这段')
    expect(text).toContain('然后继续')
  })

  it('keeps inline code text without the backticks', () => {
    const text = speechText('运行 `npm test` 就行')
    expect(text).toContain('npm test')
    expect(text).not.toContain('`')
  })

  it('strips emphasis markers but keeps the words', () => {
    expect(speechText('**重点**和*斜体*')).toBe('重点和斜体')
  })

  it('reduces links to their label and drops bare URLs', () => {
    expect(speechText('看[文档](https://example.com/a)')).toContain('文档')
    expect(speechText('见 https://example.com/a 这里')).not.toContain('example.com')
  })

  it('removes heading, quote, and list markers', () => {
    const text = speechText('# 标题\n> 引用\n- 第一条\n1. 第二条')
    expect(text).not.toMatch(/[#>-]/)
    expect(text).toContain('标题')
    expect(text).toContain('第一条')
  })

  it('turns table pipes into pauses instead of reading them', () => {
    const text = speechText('| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 3 |')
    expect(text).not.toContain('|')
    expect(text).toContain('苹果')
  })

  it('returns an empty string for a reply that is only code', () => {
    expect(speechText('```js\nconsole.log(1)\n```').trim()).toBe('')
  })
})

describe('splitForSpeech', () => {
  it('splits at sentence ends and loses no characters', () => {
    const text = '第一句。第二句。第三句。'
    const chunks = splitForSpeech(text, 5)
    expect(chunks).toEqual(['第一句。', '第二句。', '第三句。'])
    expect(chunks.join('')).toBe(text)
  })

  it('keeps a short reply in one chunk', () => {
    expect(splitForSpeech('短句。')).toEqual(['短句。'])
  })

  it('hard-slices a run-on sentence longer than the limit', () => {
    const chunks = splitForSpeech('啊'.repeat(12), 5)
    expect(chunks.every((chunk) => chunk.length <= 5)).toBe(true)
    expect(chunks.join('')).toBe('啊'.repeat(12))
  })

  it('returns nothing for blank input', () => {
    expect(splitForSpeech('')).toEqual([])
    expect(splitForSpeech('   ')).toEqual([])
  })
})
