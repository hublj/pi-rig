import { AlertTriangle, ArrowDownToLine, CloudDownload, Download, File, FileCode2, GitBranch, History, LoaderCircle, RefreshCw, Settings2, Sparkles, Undo2, Upload } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage } from '@/lib/errors'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { GitCommit, GitStatus, ProcessOutcome } from '@/types/api'
import { boundLines } from '@/lib/render-bounds'
import { splitDiffHunks } from '@/lib/diff-hunks'
import { EmptyState, IconButton, Modal, Segmented } from '../ui'
import { GitToolsModal } from './GitToolsModal'

const MAX_RENDERED_DIFF_CHARACTERS = 2 * 1024 * 1024
const MAX_RENDERED_DIFF_LINES = 4_000

/** The Segmented scope values are also the keys for its labels and for the per-scope empty state. */
const DIFF_SCOPE_LABEL_KEYS = { unstaged: 'inspector.changes.unstaged', staged: 'inspector.changes.staged' } as const satisfies Record<'unstaged' | 'staged', MessageKey>
const DIFF_SCOPE_EMPTY_KEYS = { unstaged: 'inspector.changes.emptyUnstaged', staged: 'inspector.changes.emptyStaged' } as const satisfies Record<'unstaged' | 'staged', MessageKey>
const MUTATE_ERROR_KEYS = { stage: 'inspector.changes.error.stage', unstage: 'inspector.changes.error.unstage', restore: 'inspector.changes.error.restore' } as const satisfies Record<'stage' | 'unstage' | 'restore', MessageKey>

/**
 * Renders a translated template with its single `{name}` token wrapped in <code>,
 * so branch names and file paths keep the monospace styling they had before the
 * surrounding sentence moved into the catalog. Called without values on purpose:
 * the token must survive translate() to be replaced by the element here.
 */
function renderWithCode(template: string, name: string, value: string) {
  const [before, after = ''] = template.split(`{${name}}`)
  return <>{before}<code>{value}</code>{after}</>
}

// Commit messages stay English on purpose: this text is prefilled into the
// commit input, and a shared repository's history is conventionally written in
// English even when the interface is not. Localising it would also require a
// separate wording per language for the file-count and conjunction cases.
function generateCommitSummary(files: GitStatus['files']): string {
  const staged = files.filter((file) => file.staged)
  if (!staged.length) return ''
  const verbs = new Set(staged.map((file) => file.status[0]))
  const verb = verbs.size === 1 && verbs.has('A') ? 'Add' : verbs.size === 1 && verbs.has('D') ? 'Remove' : 'Update'
  const names = staged.map((file) => file.path)
  const description = names.length <= 3 ? names.join(', ').replace(/, ([^,]*)$/, names.length === 2 ? ' and $1' : ', and $1') : `${names.length} files`
  return `${verb} ${description}`
}

const DiffView = memo(function DiffView({ text, onHunk, hunkLabel, hunkDisabled }: { text: string; onHunk?(patch: string): void; hunkLabel?: string; hunkDisabled?: boolean }) {
  const { t } = useI18n()
  const hunks = useMemo(() => splitDiffHunks(text), [text])
  if (!text) return <div className="diff-placeholder"><FileCode2 size={22} /><span>{t('inspector.changes.selectFile')}</span></div>
  const { lines, truncated } = boundLines(text, MAX_RENDERED_DIFF_CHARACTERS, MAX_RENDERED_DIFF_LINES)
  const hunkAtLine = new Map(hunks.map((hunk, index) => [hunk.line, index]))
  return <pre className="diff-view">{lines.map((line, index) => {
    const hunkIndex = hunkAtLine.get(index)
    const stageable = hunkIndex !== undefined && onHunk
    return <span key={index} className={line.startsWith('+') && !line.startsWith('+++') ? 'diff-line diff-line--add' : line.startsWith('-') && !line.startsWith('---') ? 'diff-line diff-line--remove' : line.startsWith('@@') ? 'diff-line diff-line--hunk' : 'diff-line'}>
      <i>{index + 1}</i>
      {stageable ? <button type="button" className="diff-hunk-action" title={hunkLabel} disabled={hunkDisabled} onClick={() => onHunk(hunks[hunkIndex].patch)}><ArrowDownToLine size={11} /></button> : <span aria-hidden="true" />}
      <code>{line || ' '}</code>
    </span>
  })}{truncated ? <span className="diff-line diff-line--truncated"><i>…</i><span aria-hidden="true" /><code>{t('inspector.changes.truncated')}</code></span> : null}</pre>
})

export function ChangesPanel({ cwd, git, readOnly = false, onGrantProject, onRefreshGit }: { cwd?: string; git: GitStatus; readOnly?: boolean; onGrantProject?(): Promise<void> | void; onRefreshGit(): Promise<void> | void }) {
  const { t } = useI18n()
  const [scope, setScope] = useState<'unstaged' | 'staged'>('unstaged')
  const [selectedPath, setSelectedPath] = useState<string | undefined>(git.files[0]?.path)
  const [diff, setDiff] = useState('')
  const diffSelectionRef = useRef('')
  const [loading, setLoading] = useState(false)
  const [commitOpen, setCommitOpen] = useState(false)
  const [commitMessage, setCommitMessage] = useState('')
  const [amend, setAmend] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [confirmUndo, setConfirmUndo] = useState<string | null>(null)
  const [remoteBusy, setRemoteBusy] = useState<'fetch' | 'pull' | 'push' | null>(null)
  const [remoteResult, setRemoteResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [commits, setCommits] = useState<GitCommit[]>([])
  const [historyError, setHistoryError] = useState('')
  const [selectedHash, setSelectedHash] = useState<string | null>(null)
  const [commitDiff, setCommitDiff] = useState('')
  const [actionError, setActionError] = useState('')
  const mutationPendingRef = useRef(false)
  const [mutating, setMutating] = useState(false)
  const visibleFiles = git.files.filter((file) => scope === 'staged' ? file.staged : !file.staged)
  const activeSelectedPath = visibleFiles.some((file) => file.path === selectedPath) ? selectedPath : undefined
  const conflicted = [...new Map(git.files.filter((file) => file.conflicted).map((file) => [file.path, file])).values()]

  useEffect(() => {
    if (!visibleFiles.some((file) => file.path === selectedPath)) setSelectedPath(visibleFiles[0]?.path)
  }, [git.files, scope, selectedPath])

  useEffect(() => {
    if (!cwd || !activeSelectedPath || !window.pirig) {
      setDiff(activeSelectedPath ? `diff --git a/${activeSelectedPath} b/${activeSelectedPath}
--- a/${activeSelectedPath}
+++ b/${activeSelectedPath}
@@ -18,3 +18,6 @@
 const workspace = createWorkspace()
+workspace.open()
+workspace.focus()
 return workspace` : '')
      setLoading(false)
      return
    }
    let cancelled = false
    const selection = JSON.stringify([cwd, activeSelectedPath, scope])
    if (diffSelectionRef.current !== selection) setLoading(true)
    diffSelectionRef.current = selection
    window.pirig.git.diff(cwd, activeSelectedPath, scope === 'staged').then((value) => { if (!cancelled) setDiff(value.text) }).catch(() => { if (!cancelled) setDiff(t('inspector.changes.loadFailed')) }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [cwd, activeSelectedPath, scope, git])

  const mutate = async (kind: 'stage' | 'unstage' | 'restore', paths: string[]): Promise<boolean> => {
    if (readOnly || mutationPendingRef.current || !cwd || !window.pirig) return false
    mutationPendingRef.current = true
    setMutating(true)
    setActionError('')
    try {
      const ok = kind === 'stage'
        ? await window.pirig.git.stage(cwd, paths)
        : kind === 'unstage'
          ? await window.pirig.git.unstage(cwd, paths)
          : await window.pirig.git.restore(cwd, paths)
      if (!ok) throw new Error(t(MUTATE_ERROR_KEYS[kind], { count: paths.length }))
      await onRefreshGit()
      return true
    } catch (error) {
      setActionError(errorMessage(error))
      return false
    } finally {
      mutationPendingRef.current = false
      setMutating(false)
    }
  }

  const stageHunk = async (patch: string) => {
    if (readOnly || mutationPendingRef.current || !cwd || !window.pirig) return
    mutationPendingRef.current = true
    setMutating(true)
    setActionError('')
    try {
      const result = await window.pirig.git.stagePatch(cwd, patch, scope === 'staged')
      if (!result.ok) throw new Error(result.output || t('inspector.changes.hunk.failed'))
      await onRefreshGit()
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      mutationPendingRef.current = false
      setMutating(false)
    }
  }

  const abortMerge = async () => {
    if (readOnly || mutationPendingRef.current || !cwd || !window.pirig) return
    mutationPendingRef.current = true
    setMutating(true)
    setActionError('')
    try {
      const result = await window.pirig.git.abortMerge(cwd)
      if (!result.ok) throw new Error(result.output || t('inspector.changes.tools.failed'))
      await onRefreshGit()
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      mutationPendingRef.current = false
      setMutating(false)
    }
  }

  const fillCommitSummary = () => {
    setActionError('')
    setCommitMessage(generateCommitSummary(git.files))
  }

  const toggleAmend = async (checked: boolean) => {
    setAmend(checked)
    if (!checked || commitMessage.trim() || !cwd || !window.pirig) return
    try {
      const latest = (await window.pirig.git.log(cwd)).commits[0]
      if (latest) setCommitMessage(latest.subject)
    } catch { /* the user can still type a message */ }
  }

  const commit = async () => {
    if (readOnly || mutationPendingRef.current || !cwd || !commitMessage.trim() || !window.pirig) return
    mutationPendingRef.current = true
    setMutating(true)
    setActionError('')
    try {
      const result = amend
        ? await window.pirig.git.amendCommit(cwd, commitMessage.trim())
        : await window.pirig.git.commit(cwd, commitMessage.trim())
      if (!result.ok) throw new Error(result.output || t('inspector.changes.commitFailed'))
      setCommitOpen(false); setCommitMessage(''); setAmend(false); await onRefreshGit()
    } catch (error) { setActionError(errorMessage(error)) } finally {
      mutationPendingRef.current = false
      setMutating(false)
    }
  }

  const runRemote = async (kind: 'fetch' | 'pull' | 'push') => {
    if (readOnly || remoteBusy || !cwd || !window.pirig) return
    setRemoteBusy(kind)
    setRemoteResult(null)
    setActionError('')
    try {
      const result: ProcessOutcome = kind === 'fetch' ? await window.pirig.git.fetch(cwd) : kind === 'pull' ? await window.pirig.git.pull(cwd) : await window.pirig.git.push(cwd)
      setRemoteResult({ ok: result.ok, text: result.output })
      await onRefreshGit()
    } catch (error) {
      setRemoteResult({ ok: false, text: errorMessage(error) })
    } finally {
      setRemoteBusy(null)
    }
  }

  const openHistory = async () => {
    if (!cwd || !window.pirig) return
    setHistoryOpen(true)
    setHistoryLoading(true)
    setHistoryError('')
    setSelectedHash(null)
    setCommitDiff('')
    try { setCommits((await window.pirig.git.log(cwd)).commits) }
    catch (error) { setHistoryError(errorMessage(error)) } finally { setHistoryLoading(false) }
  }

  const selectCommit = async (hash: string) => {
    if (!cwd || !window.pirig) return
    setSelectedHash(hash)
    setCommitDiff(t('inspector.changes.history.loading'))
    try { setCommitDiff((await window.pirig.git.showCommit(cwd, hash)).text) }
    catch (error) { setCommitDiff(errorMessage(error)) }
  }

  if (!git.isRepo) return <EmptyState icon={<GitBranch size={24} />} title={t('inspector.changes.noRepo.title')}>{t('inspector.changes.noRepo.body')}</EmptyState>
  if (git.error) {
    return <EmptyState
      icon={<GitBranch size={24} />}
      title={t('inspector.changes.noStatus.title')}
      action={<button type="button" className="button" onClick={() => void onRefreshGit()}><RefreshCw size={13} /> {t('common.tryAgain')}</button>}
    >{git.error}</EmptyState>
  }
  return (
    <div className="changes-panel">
      <div className="changes-toolbar">
        <div><strong><GitBranch size={13} /> {git.branch ?? t('inspector.changes.repository')}</strong>{git.ahead ? <small>{t('inspector.changes.ahead', { count: git.ahead })}</small> : null}{git.behind ? <small>{t('inspector.changes.behind', { count: git.behind })}</small> : null}</div>
        <div className="changes-toolbar__actions">
          <IconButton label={t('inspector.changes.fetch')} disabled={readOnly || remoteBusy !== null} onClick={() => void runRemote('fetch')}>{remoteBusy === 'fetch' ? <LoaderCircle className="spin" size={14} /> : <CloudDownload size={14} />}</IconButton>
          <IconButton label={t('inspector.changes.pull')} disabled={readOnly || remoteBusy !== null} onClick={() => void runRemote('pull')}>{remoteBusy === 'pull' ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}</IconButton>
          <IconButton label={t('inspector.changes.push')} disabled={readOnly || remoteBusy !== null} onClick={() => void runRemote('push')}>{remoteBusy === 'push' ? <LoaderCircle className="spin" size={14} /> : <Upload size={14} />}</IconButton>
          <IconButton label={t('inspector.changes.history')} onClick={() => void openHistory()}><History size={14} /></IconButton>
          <IconButton label={t('inspector.changes.tools')} onClick={() => setToolsOpen(true)}><Settings2 size={14} /></IconButton>
          <IconButton label={t('inspector.changes.refresh')} onClick={() => void onRefreshGit()}><RefreshCw size={14} /></IconButton>
        </div>
      </div>
      {conflicted.length ? <div className="changes-conflict" role="alert"><AlertTriangle size={15} /><div><strong>{t('inspector.changes.conflict.title', { count: conflicted.length })}</strong><span>{t('inspector.changes.conflict.body')}</span></div><button type="button" className="button button--compact button--danger" disabled={readOnly || mutating} onClick={() => void abortMerge()}>{t('inspector.changes.conflict.abort')}</button></div> : null}
      {remoteResult ? <p className={remoteResult.ok ? 'changes-note' : 'changes-error'} role="status">{remoteResult.text}</p> : null}
      {readOnly ? <div className="changes-read-only" role="note"><span>{t('inspector.changes.readOnly')}</span>{onGrantProject ? <button type="button" className="button button--compact" onClick={() => void onGrantProject()}>{t('inspector.changes.addProject')}</button> : null}</div> : null}
      <div className="changes-scopes"><Segmented value={scope} label={t('inspector.changes.diffScope')} options={[{ value: 'unstaged', label: t(DIFF_SCOPE_LABEL_KEYS.unstaged) }, { value: 'staged', label: t(DIFF_SCOPE_LABEL_KEYS.staged) }]} onChange={(value) => { setActionError(''); setScope(value as 'unstaged' | 'staged') }} /><button type="button" className="button button--compact" disabled={readOnly || mutating || !git.files.some((file) => file.staged)} onClick={() => setCommitOpen(true)}>{t('inspector.changes.commit')}</button></div>
      {actionError ? <p className="changes-error" role="alert">{actionError}</p> : null}
      <div className="changes-body">
        <div className="file-changes scroll-area">
          <div className="file-changes__header"><span>{t('inspector.changes.changedFiles', { count: visibleFiles.length })}</span>{visibleFiles.length ? <button type="button" disabled={readOnly || mutating} onClick={() => void mutate(scope === 'staged' ? 'unstage' : 'stage', visibleFiles.map((file) => file.path))}>{scope === 'staged' ? t('inspector.changes.unstageAll') : t('inspector.changes.stageAll')}</button> : null}</div>
          {visibleFiles.map((file) => <button type="button" key={file.path} className={selectedPath === file.path ? 'is-selected' : ''} onClick={() => setSelectedPath(file.path)}><File size={13} /><span title={file.path}>{file.path}</span><small className="additions">+{file.additions}</small><small className="deletions">−{file.deletions}</small><span className="file-status">{file.status}</span></button>)}
          {visibleFiles.length === 0 ? <p className="file-changes__empty">{t(DIFF_SCOPE_EMPTY_KEYS[scope])}</p> : null}
        </div>
        <div className="diff-pane scroll-area">
          {selectedPath ? <div className="diff-header"><div><FileCode2 size={13} /><span>{selectedPath}</span></div><div>{scope === 'unstaged' ? <button type="button" disabled={readOnly || mutating} onClick={() => void mutate('stage', [selectedPath])}><ArrowDownToLine size={12} /> {t('inspector.changes.stage')}</button> : <button type="button" disabled={readOnly || mutating} onClick={() => void mutate('unstage', [selectedPath])}><Undo2 size={12} /> {t('inspector.changes.unstage')}</button>}<button type="button" className="danger-action" disabled={readOnly || mutating} onClick={() => setConfirmUndo(selectedPath)}><Undo2 size={12} /> {t('inspector.changes.undoChanges')}</button></div></div> : null}
          {loading ? <div className="diff-loading"><LoaderCircle className="spin" size={15} /> {t('inspector.changes.loadingDiff')}</div> : <DiffView text={diff} onHunk={(patch) => void stageHunk(patch)} hunkLabel={t(scope === 'staged' ? 'inspector.changes.hunk.unstage' : 'inspector.changes.hunk.stage')} hunkDisabled={readOnly || mutating || Boolean(selectedPath && conflicted.some((file) => file.path === selectedPath))} />}
        </div>
      </div>
      {commitOpen ? <Modal title={t('inspector.changes.commitModal.title')} onClose={() => { setCommitOpen(false); setAmend(false) }} footer={<><button className="button" type="button" onClick={() => { setCommitOpen(false); setAmend(false) }}>{t('common.cancel')}</button><button className="button button--primary" type="button" disabled={readOnly || mutating || !commitMessage.trim()} onClick={() => void commit()}>{amend ? t('inspector.changes.amendAction') : t('inspector.changes.commitAction')}</button></>}><label className="field"><span>{t('inspector.changes.commitMessage')}</span><div className="commit-message-input"><input autoFocus value={commitMessage} onChange={(event) => setCommitMessage(event.target.value)} placeholder={t('inspector.changes.commitPlaceholder')} /><button type="button" className="button button--compact" onClick={fillCommitSummary} title={t('inspector.changes.generateSummaryTitle')}><Sparkles size={13} /> {t('inspector.changes.generateSummary')}</button></div></label><label className="git-amend-toggle"><input type="checkbox" checked={amend} disabled={readOnly || mutating} onChange={(event) => void toggleAmend(event.target.checked)} /><span><strong>{t('inspector.changes.commitModal.amend')}</strong><small>{t('inspector.changes.commitModal.amendHint')}</small></span></label><p className="muted-copy">{renderWithCode(t('inspector.changes.commitNote'), 'branch', git.branch ?? '')}</p></Modal> : null}
      {confirmUndo ? <Modal title={t('inspector.changes.undoModal.title')} onClose={() => setConfirmUndo(null)} footer={<><button className="button" type="button" onClick={() => setConfirmUndo(null)}>{t('common.cancel')}</button><button className="button button--danger" type="button" disabled={readOnly || mutating} onClick={() => { const path = confirmUndo; void mutate('restore', [path]).then((ok) => { if (ok) setConfirmUndo(null) }) }}>{t('inspector.changes.undoChanges')}</button></>}><p>{renderWithCode(t('inspector.changes.undoBody'), 'path', confirmUndo)}</p></Modal> : null}
      {historyOpen ? <Modal title={t('inspector.changes.history.title')} onClose={() => setHistoryOpen(false)} className="git-history-modal" footer={<button className="button" type="button" onClick={() => setHistoryOpen(false)}>{t('common.close')}</button>}>
        {historyError ? <p className="changes-error" role="alert">{historyError}</p> : null}
        <div className="git-history">
          <div className="git-history__list scroll-area">
            {historyLoading ? <p className="git-history__empty"><LoaderCircle className="spin" size={14} /> {t('inspector.changes.history.loading')}</p> : commits.length === 0 ? <p className="git-history__empty">{t('inspector.changes.history.empty')}</p> : commits.map((commit) => (
              <button type="button" key={commit.hash} className={selectedHash === commit.hash ? 'is-selected' : ''} onClick={() => void selectCommit(commit.hash)} title={commit.hash}>
                <code>{commit.shortHash}</code>
                <span>{commit.subject}</span>
                <small>{commit.author} · {commit.date}</small>
              </button>
            ))}
          </div>
          <div className="git-history__diff scroll-area">
            <DiffView text={selectedHash ? commitDiff : ''} />
          </div>
        </div>
      </Modal> : null}
      {toolsOpen ? <GitToolsModal cwd={cwd} readOnly={readOnly} onClose={() => setToolsOpen(false)} onRefreshGit={onRefreshGit} /> : null}
    </div>
  )
}
