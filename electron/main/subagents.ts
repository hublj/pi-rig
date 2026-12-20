import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, readFile, realpath, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import type { ChildHistoryPage, ChildRoster, ChildSession, SessionStatus } from '../../src/types/api'
import { branchSummaryTranscriptDialect } from './sessions/bucketed'
import { renderTranscriptLines, textFromContent } from './sessions/transcript'
import { isRecord, requireRecord, requireString } from './validation'

const PAGE_BYTES = 1024 * 1024
const PAGE_RECORDS = 200
const MAX_CHILDREN = 128
const MAX_DEPTH = 8
interface Admission { owner: number }
interface Child { handle: string; path: string; parentId?: string; name: string }
interface Scope { admission: Admission; owner: number; parent: string; identity: string; root: string; legacyRoot: string; artifactsRoot?: string; children: Map<string, Child> }
interface Cursor { scope: Scope; child: Child; offset: number; identity: string }
interface Dependencies {
  authorizeParent(path: unknown, harness: string): Promise<string>
  liveRoster(path: string, harness: string): Promise<unknown>
}
interface Window { lines: string[]; start: number; end: number; truncated: boolean }

/** OMP 18.12 persists descendants at <parent-stem>/<child>.jsonl, recursively. */
export class OmpChildService {
  private readonly admissions = new Map<number, Admission>()
  private readonly scopes = new Map<string, Scope>()
  private readonly cursors = new Map<string, Cursor>()
  constructor(private readonly dependencies: Dependencies) {}

  revoke(owner: number): void {
    this.admissions.delete(owner)
    for (const [key, scope] of this.scopes) if (scope.owner === owner) this.scopes.delete(key)
    for (const [key, cursor] of this.cursors) if (cursor.scope.owner === owner) this.cursors.delete(key)
  }

  async list(owner: number, parentValue: unknown, harness = 'omp'): Promise<ChildRoster> {
    const scope = await this.scope(owner, parentValue, this.admit(owner), harness)
    const children: ChildSession[] = []
    let truncated = false
    let inspected = 0
    let live: unknown
    try { live = await this.dependencies.liveRoster(scope.parent, harness) } catch { /* Persisted children remain readable after runtime exit. */ }
    this.assertAdmission(scope.admission)
    const snapshots = isRecord(live) && Array.isArray(live.subagents) ? live.subagents.slice(0, MAX_CHILDREN) : []
    const hasChildrenDirectory = await this.isDirectory(scope.legacyRoot)
    // Pi writes <runId>_<agent>_meta.json once a run exits, but artifact retention
    // later prunes those meta files while leaving the run folders behind. OMP
    // reports live status through the runtime.
    // Only sessions with a child directory can own Pi run artifacts, so ordinary
    // sessions skip the shared artifacts directory entirely.
    const finished = new Map<string, { exitCode?: number; agent?: string }>()
    if (hasChildrenDirectory && scope.artifactsRoot) {
      try {
        const index = await opendir(scope.artifactsRoot)
        for await (const entry of index) {
          if (!entry.isFile() || !entry.name.endsWith('_meta.json')) continue
          let parsed: unknown
          try { parsed = JSON.parse(await readFile(join(scope.artifactsRoot, entry.name), 'utf8')) } catch { continue }
          if (!isRecord(parsed) || typeof parsed.runId !== 'string') continue
          finished.set(parsed.runId, {
            exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : undefined,
            agent: typeof parsed.agent === 'string' && parsed.agent.trim() ? parsed.agent.trim().slice(0, 200) : undefined,
          })
        }
      } catch { /* A project without subagent artifacts has no finished runs yet. */ }
    }
    const visit = async (directory: string, parentId: string | undefined, depth: number, claimedOnly: boolean, strict = false): Promise<void> => {
      if (depth > MAX_DEPTH) { truncated = true; return }
      try {
        await this.safeDirectory(scope, directory)
        const directoryHandle = await opendir(directory)
        const nested: string[] = []
        const handles = new Map<string, string>()
        for await (const entry of directoryHandle) {
          if (++inspected > 2048 || children.length >= MAX_CHILDREN) { truncated = true; break }
          if (entry.name.startsWith('.') || entry.name.includes('.bak')) continue
          if (!entry.isFile()) {
            // OMP keeps transcript files flat; Pi nests each run one level deeper.
            if (entry.isDirectory() && depth < MAX_DEPTH) nested.push(join(directory, entry.name))
            continue
          }
          if (!entry.name.endsWith('.jsonl') || entry.name.startsWith('__advisor')) continue
          const path = join(directory, entry.name)
          if (path === scope.parent) continue
          try {
            const file = await this.openChild(scope, path)
            try {
              this.assertAdmission(scope.admission)
              const info = await file.stat()
              this.assertAdmission(scope.admission)
              let child = scope.children.get(path)
              if (!child) {
                const stem = basename(entry.name, '.jsonl')
                child = { handle: randomUUID(), path, parentId, name: stem === 'session' ? basename(directory) : stem }
                scope.children.set(path, child)
              }
              const prefix = await readWindow(file, 0, Math.min(info.size, 64 * 1024), 'newer')
              this.assertAdmission(scope.admission)
              let title = child.name
              let titled = false
              let childName: string | undefined
              let task: string | undefined
              let claim: string | undefined
              let header = false
              let firstType: string | undefined
              for (const line of prefix.lines) {
                let value: unknown
                try { value = JSON.parse(line) } catch { continue }
                if (!isRecord(value)) continue
                if (firstType === undefined && typeof value.type === 'string') firstType = value.type
                if (value.type === 'title' && typeof value.title === 'string' && value.title.trim()) { title = value.title.slice(0, 200); titled = true }
                if (value.type === 'session_info' && typeof value.name === 'string' && value.name.trim()) childName = value.name.trim().replace(/^subagent-/, '').replace(/-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-\d+)?$/i, '')
                if (value.type === 'session') {
                  header = true
                  if (typeof value.parentSession === 'string') claim = value.parentSession
                }
                if (!task && value.type === 'message' && isRecord(value.message) && value.message.role === 'user') task = textFromContent(value.message.content, 1000)
              }
              // Only a conversation is a child: the same directory also holds
              // bookkeeping (changes.jsonl) whose records are not session rows.
              if (!header && firstType !== 'title' && firstType !== 'message') {
                scope.children.delete(path)
                continue
              }
              // Inside a run folder nobody vouched for (Pi's <runId>/run-0), the
              // session header is the only proof that this file is a child of the
              // open conversation; unrelated projects keep their stray files out.
              if (strict && (!header || !sameSessionPath(claim, scope.parent))) {
                scope.children.delete(path)
                continue
              }
              // Current OMP keeps descendants beside their parent and names the
              // parent in the session header; a listing without that claim
              // belongs to another session and must not be adopted.
              if (claim && !sameSessionPath(claim, scope.parent)) {
                scope.children.delete(path)
                continue
              }
              if (childName && !titled) title = childName
              const snapshot = snapshots.find((value) => isRecord(value) && value.sessionFile === path)
              let status: SessionStatus = isRecord(snapshot) ? liveStatus(snapshot.status) : 'unknown'
              if (isRecord(snapshot) && typeof snapshot.task === 'string') task = snapshot.task.slice(0, 1000)
              if (isRecord(snapshot) && typeof snapshot.agent === 'string' && title === child.name) title = snapshot.agent.slice(0, 200)
              // Pi child runs live at <parent-stem>/<runId>/run-0/session.jsonl; the
              // runId is what pi-subagents' own `/subagents-stop <runId>` expects.
              const relativeParts = relative(scope.legacyRoot, path).split(sep)
              const piRunId = scope.artifactsRoot && relativeParts.length === 3 && relativeParts[1] === 'run-0' && relativeParts[2] === 'session.jsonl'
                ? relativeParts[0]
                : undefined
              if (!isRecord(snapshot) && scope.artifactsRoot) {
                const meta = finished.get(piRunId ?? basename(dirname(directory)))
                if (meta) {
                  status = meta.exitCode === 0 || meta.exitCode === undefined ? 'complete' : 'failed'
                  if (!titled && meta.agent) title = meta.agent
                } else {
                  // Artifact retention prunes old `<runId>_<agent>_meta.json` files
                  // while the run folders remain. A run without meta is only still
                  // executing when its transcript has no terminal assistant message;
                  // otherwise the transcript itself proves how the run ended.
                  status = await terminalStatus(file, info.size)
                  this.assertAdmission(scope.admission)
                  if (status === 'unknown') status = 'running'
                }
              } else if (status === 'unknown') {
                // The live registry drops a child once its run ends, so the
                // terminal record of its own transcript is the only evidence
                // left. Without it every reopened session shows finished work
                // as unknown; a file that merely exists still proves nothing,
                // because an unanswered user turn and a pending tool call both
                // look identical to an orphan.
                status = await terminalStatus(file, info.size)
                this.assertAdmission(scope.admission)
              }
              children.push({ id: child.handle, parentId, title, status, task, updatedAt: info.mtime.toISOString(), ...(piRunId ? { runId: piRunId } : {}) })
              handles.set(basename(entry.name, '.jsonl'), child.handle)
            } finally { await file.close() }
          } catch { /* Ignore a disappeared, unreadable, or untrusted artifact. */ }
        }
        for (const path of nested) {
          // Pi nests each run two levels deep (<runId>/run-0/session.jsonl) and
          // gives the folder no sibling transcript to match, so the legacy walk
          // descends everything and lets the session header decide ownership.
          const nestedParent = handles.get(basename(path))
          if (children.length >= MAX_CHILDREN) { truncated = true; break }
          await visit(path, nestedParent ?? parentId, depth + 1, claimedOnly, strict || nestedParent === undefined)
        }
        if (claimedOnly) return
      } catch (error) {
        if (!isRecord(error) || error.code !== 'ENOENT') truncated = true
      }
    }
    // Descendants live inside a directory named after the parent session for
    // both harnesses (OMP: <parent-stem>/<child>.jsonl; Pi:
    // <parent-stem>/<runId>/run-0/session.jsonl). A top-level sibling that names
    // this session in its header can be a user fork of the main conversation,
    // never a child agent, so never scan the shared sessions root as children.
    if (hasChildrenDirectory) await visit(scope.legacyRoot, undefined, 1, false)
    this.assertAdmission(scope.admission)
    // Bound retained handles too, while keeping IDs stable across ordinary refreshes.
    const found = new Set(children.map((child) => child.id))
    for (const [path, child] of scope.children) if (!found.has(child.handle)) scope.children.delete(path)
    return { supported: true, children, truncated }
  }

  /** Cheap per-parent live counts for sidebar badges; unauthorized or stale entries count as zero. */
  async runningCounts(owner: number, entries: Array<{ parent: string; harness: string }>): Promise<Record<string, number>> {
    const counts: Record<string, number> = {}
    const seen = new Set<string>()
    for (const entry of entries) {
      const key = `${entry.harness}\0${entry.parent}`
      if (seen.has(key)) continue
      seen.add(key)
      try {
        const roster = await this.list(owner, entry.parent, entry.harness)
        if (!roster.supported) continue
        const running = roster.children.filter((child) => child.status === 'running').length
        if (running > 0) counts[entry.parent] = running
      } catch { /* A closed or unauthorized session simply has no badge. */ }
    }
    return counts
  }

  async history(owner: number, parentValue: unknown, childValue: unknown, optionsValue: unknown, harness = 'omp'): Promise<ChildHistoryPage> {
    const scope = await this.scope(owner, parentValue, this.admit(owner), harness)
    const id = requireString(childValue, 'childId', { min: 1, max: 100 })
    const child = [...scope.children.values()].find((value) => value.handle === id)
    if (!child) throw new TypeError('Unknown child for this parent')
    const options = optionsValue === undefined ? {} : requireRecord(optionsValue, 'options')
    const direction = options.direction ?? 'newer'
    if (direction !== 'older' && direction !== 'newer') throw new TypeError('Invalid history direction')
    const token = options.cursor === undefined ? undefined : requireString(options.cursor, 'cursor', { min: 1, max: 100 })
    const cursor = token === undefined ? undefined : this.cursors.get(token)
    if (token && (!cursor || cursor.scope !== scope || cursor.child !== child)) throw new TypeError('Invalid child history cursor')
    let file: FileHandle
    try { file = await this.openChild(scope, child.path) } catch { throw new TypeError('Untrusted child transcript; refresh the child list') }
    try {
      const info = await file.stat()
      this.assertAdmission(scope.admission)
      const identity = `${info.dev}:${info.ino}:${info.birthtimeMs}`
      const reset = Boolean(cursor && (cursor.identity !== identity || cursor.offset > info.size))
      const offset = cursor && !reset ? cursor.offset : info.size
      const page = !cursor || reset || direction === 'older'
        ? await readWindow(file, Math.max(0, offset - PAGE_BYTES), offset, 'older')
        : await readWindow(file, offset, Math.min(info.size, offset + PAGE_BYTES), 'newer')
      this.assertAdmission(scope.admission)
      const lines = async function* (): AsyncGenerator<string> { yield* page.lines }
      const messages = await renderTranscriptLines(lines(), false, branchSummaryTranscriptDialect())
      this.assertAdmission(scope.admission)
      return {
        messages, reset, truncated: page.truncated,
        olderCursor: page.start > 0 ? this.cursor({ scope, child, offset: page.start, identity }) : undefined,
        newerCursor: this.cursor({ scope, child, offset: page.end, identity }),
      }
    } finally { await file.close() }
  }

  private cursor(value: Cursor): string {
    this.assertAdmission(value.scope.admission)
    for (const [token, cursor] of this.cursors) {
      if (cursor.scope === value.scope && cursor.child === value.child && cursor.identity === value.identity && cursor.offset === value.offset) return token
    }
    const token = randomUUID()
    this.cursors.set(token, value)
    while (this.cursors.size > 2048) {
      const oldest = this.cursors.keys().next().value
      if (oldest !== undefined) this.cursors.delete(oldest)
    }
    return token
  }

  private admit(owner: number): Admission {
    let admission = this.admissions.get(owner)
    if (!admission) {
      admission = { owner }
      this.admissions.set(owner, admission)
    }
    return admission
  }

  private assertAdmission(admission: Admission): void {
    if (this.admissions.get(admission.owner) !== admission) throw new Error('Child observer authorization was revoked')
  }

  private async scope(owner: number, value: unknown, admission: Admission, harness: string): Promise<Scope> {
    const parent = await this.dependencies.authorizeParent(value, harness)
    this.assertAdmission(admission)
    if (!parent.endsWith('.jsonl')) throw new TypeError('Invalid parent session')
    const key = `${owner}:${harness}:${parent}`
    const info = await lstat(parent)
    this.assertAdmission(admission)
    if (!info.isFile()) throw new TypeError('Invalid parent session')
    const identity = `${info.dev}:${info.ino}:${info.birthtimeMs}`
    let scope = this.scopes.get(key)
    if (scope && scope.identity !== identity) {
      for (const [token, cursor] of this.cursors) if (cursor.scope === scope) this.cursors.delete(token)
      scope = undefined
    }
    if (!scope) {
      scope = { admission, owner, parent, identity, root: dirname(parent), legacyRoot: parent.slice(0, -6), artifactsRoot: harness === 'pi' ? join(dirname(parent), 'subagent-artifacts') : undefined, children: new Map() }
      this.scopes.set(key, scope)
      while (this.scopes.size > 64) {
        const oldest = this.scopes.keys().next().value
        if (oldest !== undefined) {
          const evicted = this.scopes.get(oldest)
          this.scopes.delete(oldest)
          for (const [token, cursor] of this.cursors) if (cursor.scope === evicted) this.cursors.delete(token)
        }
      }
    }
    return scope
  }

  private async isDirectory(path: string): Promise<boolean> {
    try {
      const info = await lstat(path)
      return info.isDirectory() && !info.isSymbolicLink()
    } catch { return false }
  }

  private async safeDirectory(scope: Scope, directory: string): Promise<void> {
    const parts = relative(scope.root, directory).split(sep).filter(Boolean)
    if (parts.some((part) => part === '..') || directory !== scope.root && !directory.startsWith(`${scope.root}${sep}`)) throw new TypeError('Invalid child directory')
    let current = scope.root
    for (let i = 0; i <= parts.length; i += 1) {
      const info = await lstat(current)
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(current) !== current) throw new TypeError('Untrusted child directory')
      if (i < parts.length) current = join(current, parts[i])
    }
  }

  private async openChild(scope: Scope, path: string): Promise<FileHandle> {
    this.assertAdmission(scope.admission)
    await this.safeDirectory(scope, dirname(path))
    const expected = await lstat(path)
    if (!expected.isFile() || expected.isSymbolicLink()) throw new TypeError('Untrusted child transcript')
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const actual = await file.stat()
      const current = await lstat(path)
      if (current.dev !== actual.dev || current.ino !== actual.ino || !actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino || await realpath(path) !== path) throw new TypeError('Child transcript changed during read')
      this.assertAdmission(scope.admission)
      return file
    } catch (error) { await file.close(); throw error }
  }
}

/** Session headers name the parent by absolute path; separators and drive-letter case vary by platform. */
function sameSessionPath(candidate: string | undefined, parent: string): boolean {
  if (!candidate) return false
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase()
  return normalize(candidate) === normalize(parent)
}

function liveStatus(value: unknown): SessionStatus {  switch (value) {
    case 'running': case 'started': case 'pending': return 'running'
    case 'completed': return 'complete'
    case 'failed': case 'aborted': return 'failed'
    default: return 'unknown'
  }
}

/** One backward read; enough for a final answer without buffering the file. */
const TAIL_BYTES = 32 * 1024
/** How far the tail scan walks back when the newest records are bookkeeping. */
const TAIL_READS = 4
/** Stop reasons that close an assistant run instead of handing work back to the loop. */
const TERMINAL_STOP_REASONS = new Set(['stop', 'length', 'max_tokens', 'end_turn', 'stop_sequence', 'content_filter'])

/**
 * How a persisted child's run ended, read from the last message record in its
 * transcript. Anything short of a terminal assistant message — a fresh user
 * turn, a tool call still waiting for its result, an empty or half-written
 * line — stays unknown rather than claiming a completion nobody witnessed.
 */
async function terminalStatus(file: FileHandle, size: number): Promise<SessionStatus> {
  let end = size
  for (let attempt = 0; attempt < TAIL_READS && end > 0; attempt += 1) {
    const { lines, start } = await readTail(file, end, TAIL_BYTES)
    for (let index = 0; index < lines.length; index += 1) {
      let value: unknown
      try { value = JSON.parse(lines[index]) } catch { continue }
      if (!isRecord(value) || value.type !== 'message' || !isRecord(value.message)) continue
      const stopReason = value.message.stopReason
      if (typeof stopReason !== 'string' || !stopReason) return 'unknown'
      if (stopReason === 'error' || stopReason === 'aborted' || stopReason === 'cancelled') return 'failed'
      return value.message.role === 'assistant' && TERMINAL_STOP_REASONS.has(stopReason) ? 'complete' : 'unknown'
    }
    // A run ends with bookkeeping records after its last message, so keep
    // walking back until a message record or the head of the file.
    if (start >= end) break
    end = start
  }
  return 'unknown'
}

/** Whole records from the end of a file, newest first, plus where the window began. */
async function readTail(file: FileHandle, end: number, budget: number): Promise<{ lines: string[]; start: number }> {
  const from = Math.max(0, end - budget)
  const buffer = Buffer.alloc(end - from)
  const { bytesRead } = await file.read(buffer, 0, buffer.length, from)
  const data = buffer.subarray(0, bytesRead)
  if (from > 0) {
    // A window that opens mid-record cannot be parsed, so it starts after that line.
    const boundary = data.indexOf(10)
    // No break at all means the window sits inside one huge record: step the
    // whole window back instead of retrying the same bytes.
    if (boundary < 0) return { lines: [], start: from }
    const lines = data.subarray(boundary + 1).toString('utf8').split('\n').filter(Boolean)
    return { lines: lines.reverse(), start: lines.length ? from + boundary + 1 : from }
  }
  return { lines: data.toString('utf8').split('\n').filter(Boolean).reverse(), start: 0 }
}

async function readWindow(file: FileHandle, start: number, end: number, direction: 'older' | 'newer'): Promise<Window> {
  const buffer = Buffer.alloc(Math.max(0, end - start))
  const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
  const data = buffer.subarray(0, bytesRead)
  let first = 0
  if (start > 0) {
    const previous = Buffer.alloc(1)
    await file.read(previous, 0, 1, start - 1)
    if (previous[0] !== 10) {
      const boundary = data.indexOf(10)
      first = boundary < 0 ? data.length : boundary + 1
    }
  }
  const records: Array<{ text: string; start: number; end: number }> = []
  let offset = first
  let recordCount = 0
  for (let i = first; i < data.length; i += 1) {
    if (data[i] !== 10) continue
    const record = { text: data.subarray(offset, i).toString('utf8'), start: start + offset, end: start + i + 1 }
    records[recordCount % PAGE_RECORDS] = record
    recordCount += 1
    offset = i + 1
    if (direction === 'newer' && recordCount >= PAGE_RECORDS) break
  }
  const pivot = recordCount > PAGE_RECORDS ? recordCount % PAGE_RECORDS : 0
  const selected = [...records.slice(pivot), ...records.slice(0, pivot)]
  // A record larger than the byte budget is skipped explicitly, so paging never stalls.
  const skipped = records.length === 0 && bytesRead === PAGE_BYTES
  return {
    lines: selected.map((record) => record.text),
    start: selected[0]?.start ?? start,
    end: selected.at(-1)?.end ?? (skipped ? start + bytesRead : start),
    truncated: first > 0 || skipped,
  }
}
