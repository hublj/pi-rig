import { describe, expect, it } from 'vitest'
import type { MessagePart } from '@/types/api'
import { collectTurnArtifacts } from '@/lib/turn-artifacts'

describe('collectTurnArtifacts', () => {
  it('collects created files and leaves read-only files out of the artifact list', () => {
    const parts: MessagePart[] = [
      { type: 'toolCall', name: 'write_file', args: { path: 'C:\\work\\project\\release\\PiRig-1.0.10.exe' } },
      { type: 'toolResult', name: 'write_file', text: 'saved' },
      { type: 'toolCall', name: 'read_file', args: { path: 'C:\\work\\project\\src\\App.tsx' } },
      { type: 'toolResult', name: 'read_file', text: 'export function App() {}' },
      { type: 'text', text: '交付 C:\\work\\project\\src\\App.tsx 和 C:\\work\\project\\report.xlsx。' },
    ]

    expect(collectTurnArtifacts(parts).map((artifact) => artifact.name)).toEqual(['PiRig-1.0.10.exe', 'report.xlsx'])
  })

  it('uses a creating terminal command and its output path', () => {
    const parts: MessagePart[] = [
      { type: 'toolCall', name: 'bash', args: { command: 'npm run package:win' } },
      { type: 'toolResult', name: 'bash', text: 'created C:\\work\\project\\release\\win\\x64\\PiRig.zip' },
    ]

    expect(collectTurnArtifacts(parts)).toEqual([
      expect.objectContaining({ name: 'PiRig.zip', kind: 'archive' }),
    ])
  })

  it('reads path-like values from present_files without treating file contents as outputs', () => {
    const parts: MessagePart[] = [
      { type: 'toolCall', name: 'present_files', args: { files: ['D:\\out\\book.xlsx'] } },
      { type: 'toolCall', name: 'write_file', args: { path: 'D:\\out\\note.md', content: 'D:\\secret\\inside.exe' } },
    ]

    expect(collectTurnArtifacts(parts).map((artifact) => artifact.name)).toEqual(['book.xlsx', 'note.md'])
  })

  it('deduplicates the same file and classifies common artifact kinds', () => {
    const path = 'D:\\out\\cover.png'
    const parts: MessagePart[] = [
      { type: 'toolCall', name: 'generate_image', args: { path } },
      { type: 'text', text: `保存到 ${path}，另外还有 D:\\out\\table.csv 和 D:\\out\\app.tsx。` },
    ]

    expect(collectTurnArtifacts(parts).map((artifact) => [artifact.name, artifact.kind])).toEqual([
      ['cover.png', 'image'],
      ['table.csv', 'table'],
      ['app.tsx', 'code'],
    ])
  })

  it('accepts file URLs and ignores text without a file extension', () => {
    const parts: MessagePart[] = [
      { type: 'text', text: '看 file:///D:/out/report.pdf 和 D:\\out\\folder 以及 https://example.com/a.png' },
    ]

    expect(collectTurnArtifacts(parts).map((artifact) => artifact.name)).toEqual(['report.pdf'])
  })

  it('recognizes an image generation tool with a compact name', () => {
    const parts: MessagePart[] = [{ type: 'toolCall', name: 'image_gen', args: { path: 'D:\\out\\poster.png' } }]

    expect(collectTurnArtifacts(parts)).toEqual([
      expect.objectContaining({ name: 'poster.png', kind: 'image' }),
    ])
  })
})
