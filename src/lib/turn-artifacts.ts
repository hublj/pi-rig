import type { MessagePart } from '../types/api'
import { localPathFromValue, pathLabel } from './local-paths'

export type TurnArtifactKind = 'image' | 'archive' | 'table' | 'document' | 'code' | 'file'

export interface TurnArtifact {
  path: string
  name: string
  extension: string
  kind: TurnArtifactKind
}

const CREATING_TOOL = /(?:^|[_./\s-])(?:write|edit|create|save|export|generate|gen|imagegen|package|build|present|artifact|apply|patch)(?:$|[_./\s-])/i
const READ_TOOL = /(?:^|[_./\s-])(?:read|view|open|list|grep|search|find|cat|head|tail|stat|inspect)(?:$|[_./\s-])/i
const TERMINAL_TOOL = /(?:^|[_./\s-])(?:bash|shell|terminal|exec|command|process)(?:$|[_./\s-])/i
const CREATING_COMMAND = /\b(?:build|package|export|generate|compress|archive|zip|tar|copy|move|mkdir|touch|write|save|install|publish|release)\b/i

const PATH_KEYS = new Set([
  'artifact',
  'artifacts',
  'destination',
  'dest',
  'file',
  'file_path',
  'filepath',
  'files',
  'filename',
  'output',
  'output_path',
  'outputpath',
  'path',
  'paths',
  'path_list',
  'pathlist',
  'target',
  'target_path',
  'targetpath',
])

const CONTAINER_KEYS = new Set(['args', 'arguments', 'data', 'input', 'params', 'parameters', 'payload', 'result', 'results'])

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'tif', 'tiff'])
const ARCHIVE_EXTENSIONS = new Set(['exe', 'msi', 'zip', '7z', 'rar', 'gz', 'bz2', 'xz', 'tgz', 'dmg', 'pkg', 'appimage', 'deb', 'rpm'])
const TABLE_EXTENSIONS = new Set(['xlsx', 'xls', 'csv', 'tsv', 'ods'])
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'odt', 'odp', 'txt', 'md', 'rtf'])
const CODE_EXTENSIONS = new Set([
  'json', 'yaml', 'yml', 'toml', 'xml', 'html', 'htm', 'css', 'scss', 'less', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs',
  'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'cc', 'cpp', 'h', 'hpp', 'cs', 'php', 'sh', 'ps1', 'bat', 'cmd', 'sql',
])
const EXTRACT_EXTENSIONS = [...IMAGE_EXTENSIONS, ...ARCHIVE_EXTENSIONS, ...TABLE_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...CODE_EXTENSIONS, 'tar.gz']
  .sort((a, b) => b.length - a.length)
  .join('|')

const TEXT_PATH = new RegExp(`(?<![A-Za-z])(?:[A-Za-z]:[\\\\/]|\\\\\\\\|file:\\/\\/\\/)[^\\s<>"'\`]*?\\.(?:${EXTRACT_EXTENSIONS})(?![A-Za-z0-9])`, 'gi')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function artifactExtension(path: string): string | null {
  const name = pathLabel(path)
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return null
  const extension = name.slice(dot + 1).toLowerCase()
  if (!/^[a-z0-9]{1,12}$/.test(extension)) return null
  return extension
}

function cleanPath(value: string): string {
  return value.trim().replace(/^["'`]+|["'`]+$/g, '')
}

function addPath(value: string, output: string[]): void {
  const path = localPathFromValue(cleanPath(value))
  if (!path || path.length > 2048 || /[\r\n]/.test(path)) return
  if (!artifactExtension(path)) return
  output.push(path)
}

function collectPathValues(value: unknown, output: string[]): void {
  if (typeof value === 'string') {
    addPath(value, output)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPathValues(item, output)
    return
  }
  if (isRecord(value)) collectToolArgs(value, output)
}

/** Pull only path-shaped arguments out of a tool call, never file contents or code. */
function collectToolArgs(value: unknown, output: string[]): void {
  if (typeof value === 'string') {
    addPath(value, output)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPathValues(item, output)
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase()
    if (PATH_KEYS.has(normalized)) {
      collectPathValues(child, output)
    } else if (CONTAINER_KEYS.has(normalized)) {
      collectToolArgs(child, output)
    } else if (isRecord(child)) {
      // A nested tool payload can still expose `path`/`files` without treating
      // every string in it (such as `content`) as an artifact.
      collectToolArgs(child, output)
    }
  }
}

function commandOf(args: unknown): string {
  if (!isRecord(args)) return ''
  for (const key of ['command', 'cmd', 'script']) {
    if (typeof args[key] === 'string') return args[key]
  }
  return ''
}

function isCreatingTool(name: string, args: unknown): boolean {
  if (CREATING_TOOL.test(name)) return true
  return TERMINAL_TOOL.test(name) && CREATING_COMMAND.test(commandOf(args))
}

function extractTextPaths(text: string): string[] {
  return [...text.matchAll(TEXT_PATH)].map((match) => match[0])
}

/** Pull only image file paths out of free-form tool output text. */
export function extractImagePaths(text: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const addCandidate = (value: string): boolean => {
    const path = localPathFromValue(cleanPath(value))
    if (!path || path.length > 2048 || /[\r\n]/.test(path)) return false
    const extension = artifactExtension(path)
    if (!extension || !IMAGE_EXTENSIONS.has(extension)) return false
    const key = normalizedPath(path)
    if (seen.has(key)) return false
    seen.add(key)
    found.push(path)
    return true
  }
  // A tool prints one path per line, and a Windows user folder can contain
  // spaces, so try the full line first and only fall back to path-shaped tokens.
  for (const line of text.split(/\r?\n/)) {
    if (addCandidate(line)) continue
    for (const path of extractTextPaths(line)) addCandidate(path)
  }
  return found
}

function normalizedPath(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
}

function kindOf(extension: string): TurnArtifactKind {
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (ARCHIVE_EXTENSIONS.has(extension)) return 'archive'
  if (TABLE_EXTENSIONS.has(extension)) return 'table'
  if (DOCUMENT_EXTENSIONS.has(extension)) return 'document'
  if (CODE_EXTENSIONS.has(extension)) return 'code'
  return 'file'
}

/**
 * Collect the files this assistant turn created or changed. A path mentioned
 * only by a read/search tool is treated as context, not as an output.
 */
export function collectTurnArtifacts(parts: readonly MessagePart[]): TurnArtifact[] {
  const created: string[] = []
  const finalText: string[] = []
  const read = new Set<string>()
  let pendingCreating = false

  for (const part of parts) {
    if (part.type === 'toolCall') {
      pendingCreating = isCreatingTool(part.name, part.args)
      const paths: string[] = []
      collectToolArgs(part.args, paths)
      if (pendingCreating) {
        created.push(...paths)
      } else if (READ_TOOL.test(part.name)) {
        for (const path of paths) read.add(normalizedPath(path))
      }
      continue
    }
    if (part.type === 'toolResult') {
      if (pendingCreating) created.push(...extractTextPaths(part.text))
      pendingCreating = false
      continue
    }
    if (part.type === 'text') finalText.push(...extractTextPaths(part.text))
  }

  const seen = new Set<string>()
  const artifacts: TurnArtifact[] = []
  const add = (path: string) => {
    const key = normalizedPath(path)
    if (seen.has(key)) return
    const extension = artifactExtension(path)
    if (!extension) return
    seen.add(key)
    artifacts.push({ path, name: pathLabel(path), extension, kind: kindOf(extension) })
  }

  for (const path of created) add(path)
  for (const path of finalText) {
    const key = normalizedPath(path)
    if (!seen.has(key) && !read.has(key)) add(path)
  }
  return artifacts
}
