import { Archive, GitBranch, Globe2, LoaderCircle, Tag } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/lib/errors'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { GitRemote, GitStashEntry, GitTag, LocalGitBranch, ProcessOutcome } from '@/types/api'
import { Modal } from '../ui'

type Tab = 'branches' | 'stash' | 'tags' | 'remotes'

const TABS: { id: Tab; label: MessageKey; icon: typeof GitBranch }[] = [
  { id: 'branches', label: 'inspector.changes.tools.tabs.branches', icon: GitBranch },
  { id: 'stash', label: 'inspector.changes.tools.tabs.stash', icon: Archive },
  { id: 'tags', label: 'inspector.changes.tools.tabs.tags', icon: Tag },
  { id: 'remotes', label: 'inspector.changes.tools.tabs.remotes', icon: Globe2 },
]

export function GitToolsModal({ cwd, readOnly = false, onClose, onRefreshGit }: {
  cwd?: string
  readOnly?: boolean
  onClose(): void
  onRefreshGit(): Promise<void> | void
}) {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('branches')
  const [busy, setBusy] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [branches, setBranches] = useState<LocalGitBranch[]>([])
  const [stashes, setStashes] = useState<GitStashEntry[]>([])
  const [tags, setTags] = useState<GitTag[]>([])
  const [remotes, setRemotes] = useState<GitRemote[]>([])
  const [branchName, setBranchName] = useState('')
  const [stashMessage, setStashMessage] = useState('')
  const [tagName, setTagName] = useState('')
  const [tagMessage, setTagMessage] = useState('')
  const [remoteName, setRemoteName] = useState('')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [confirm, setConfirm] = useState('')

  const load = useCallback(async (target: Tab) => {
    if (!cwd || !window.pirig) return
    setLoading(true)
    setError('')
    try {
      if (target === 'branches') setBranches(await window.pirig.git.branches(cwd))
      else if (target === 'stash') setStashes(await window.pirig.git.stashList(cwd))
      else if (target === 'tags') setTags(await window.pirig.git.tags(cwd))
      else setRemotes(await window.pirig.git.remotes(cwd))
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setLoading(false)
    }
  }, [cwd])

  useEffect(() => { setConfirm(''); setError(''); void load(tab) }, [tab, load])

  const run = async (key: string, action: () => Promise<ProcessOutcome | undefined>) => {
    if (readOnly || busy || !cwd || !window.pirig) return
    setBusy(key)
    setError('')
    try {
      const result = await action()
      if (result && !result.ok) {
        await onRefreshGit()
        await load(tab)
        throw new Error(result.output || t('inspector.changes.tools.failed'))
      }
      await onRefreshGit()
      await load(tab)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy('')
      setConfirm('')
    }
  }

  const createBranch = () => {
    const name = branchName.trim()
    if (!name || !cwd || !window.pirig) return
    const api = window.pirig.git
    void run('create-branch', async () => {
      const result = await api.createBranch(cwd, name)
      if (result.ok) setBranchName('')
      return result
    })
  }

  const saveStash = () => {
    if (!cwd || !window.pirig) return
    const api = window.pirig.git
    const message = stashMessage.trim() || undefined
    void run('stash-save', async () => {
      const result = await api.stashSave(cwd, message)
      if (result.ok) setStashMessage('')
      return result
    })
  }

  const createTag = () => {
    const name = tagName.trim()
    if (!name || !cwd || !window.pirig) return
    const api = window.pirig.git
    const message = tagMessage.trim() || undefined
    void run('create-tag', async () => {
      const result = await api.createTag(cwd, name, message)
      if (result.ok) { setTagName(''); setTagMessage('') }
      return result
    })
  }

  const addRemote = () => {
    const name = remoteName.trim()
    const url = remoteUrl.trim()
    if (!name || !url || !cwd || !window.pirig) return
    const api = window.pirig.git
    void run('add-remote', async () => {
      const result = await api.addRemote(cwd, name, url)
      if (result.ok) { setRemoteName(''); setRemoteUrl('') }
      return result
    })
  }

  return (
    <Modal title={t('inspector.changes.tools.title')} onClose={onClose} className="git-tools-modal" footer={<button type="button" className="button" onClick={onClose}>{t('common.close')}</button>}>
      <div className="git-tools__tabs" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} disabled={Boolean(busy)} onClick={() => setTab(id)}>
            <Icon size={13} /> {t(label)}
          </button>
        ))}
      </div>
      {error ? <p className="changes-error" role="alert">{error}</p> : null}
      {loading ? <p className="git-tools__empty"><LoaderCircle className="spin" size={14} /> {t('inspector.changes.tools.loading')}</p> : null}

      {tab === 'branches' ? (
        <div className="git-tools__pane">
          <div className="git-tools__create">
            <input value={branchName} onChange={(event) => setBranchName(event.target.value)} placeholder={t('inspector.changes.branches.createPlaceholder')} disabled={readOnly || Boolean(busy)} onKeyDown={(event) => { if (event.key === 'Enter') createBranch() }} />
            <button type="button" className="button button--primary" disabled={readOnly || Boolean(busy) || !branchName.trim()} onClick={createBranch}>{busy === 'create-branch' ? <LoaderCircle className="spin" size={13} /> : null}{t('inspector.changes.branches.create')}</button>
          </div>
          <p className="muted-copy">{t('inspector.changes.branches.mergeHint')}</p>
          <div className="git-tools__list scroll-area">
            {!loading && branches.length === 0 ? <p className="git-tools__empty">{t('inspector.changes.branches.empty')}</p> : null}
            {branches.map((branch) => (
              <div key={branch.name} className={branch.current ? 'git-tools__row is-current' : 'git-tools__row'}>
                <div className="git-tools__identity">
                  <strong><GitBranch size={12} /> {branch.name}</strong>
                  {branch.current ? <span className="git-tools__badge">{t('inspector.changes.branches.current')}</span> : null}
                  {branch.upstream || branch.ahead || branch.behind ? <small>{branch.upstream ?? ''}{branch.ahead ? ` · ${t('inspector.changes.ahead', { count: branch.ahead })}` : ''}{branch.behind ? ` · ${t('inspector.changes.behind', { count: branch.behind })}` : ''}</small> : null}
                </div>
                <div className="git-tools__actions">
                  {!branch.current ? <>
                    <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => void run(`switch:${branch.name}`, () => window.pirig!.git.switchBranch(cwd!, branch.name))}>{t('inspector.changes.branches.switch')}</button>
                    <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => void run(`merge:${branch.name}`, () => window.pirig!.git.mergeBranch(cwd!, branch.name))}>{t('inspector.changes.branches.merge')}</button>
                    {confirm === `branch:${branch.name}` ? <>
                      <button type="button" className="button button--compact button--danger" disabled={readOnly || Boolean(busy)} title={t('inspector.changes.branches.confirmDelete', { branch: branch.name })} onClick={() => void run(`delete:${branch.name}`, () => window.pirig!.git.deleteBranch(cwd!, branch.name))}>{t('inspector.changes.branches.delete')}</button>
                      <button type="button" className="button button--compact" onClick={() => setConfirm('')}>{t('common.cancel')}</button>
                    </> : <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => setConfirm(`branch:${branch.name}`)}>{t('inspector.changes.branches.delete')}</button>}
                  </> : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'stash' ? (
        <div className="git-tools__pane">
          <div className="git-tools__create">
            <input value={stashMessage} onChange={(event) => setStashMessage(event.target.value)} placeholder={t('inspector.changes.stash.savePlaceholder')} disabled={readOnly || Boolean(busy)} onKeyDown={(event) => { if (event.key === 'Enter') saveStash() }} />
            <button type="button" className="button button--primary" disabled={readOnly || Boolean(busy)} onClick={saveStash}>{busy === 'stash-save' ? <LoaderCircle className="spin" size={13} /> : null}{t('inspector.changes.stash.save')}</button>
          </div>
          <div className="git-tools__list scroll-area">
            {!loading && stashes.length === 0 ? <p className="git-tools__empty">{t('inspector.changes.stash.empty')}</p> : null}
            {stashes.map((entry) => (
              <div key={entry.index} className="git-tools__row">
                <div className="git-tools__identity">
                  <strong><code>stash@{'{'}{entry.index}{'}'}</code></strong>
                  <span>{entry.message}</span>
                  {entry.date ? <small>{entry.date}</small> : null}
                </div>
                <div className="git-tools__actions">
                  <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => void run(`stash-apply:${entry.index}`, () => window.pirig!.git.stashApply(cwd!, entry.index))}>{t('inspector.changes.stash.apply')}</button>
                  <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => void run(`stash-pop:${entry.index}`, () => window.pirig!.git.stashPop(cwd!, entry.index))}>{t('inspector.changes.stash.pop')}</button>
                  {confirm === `stash:${entry.index}` ? <>
                    <button type="button" className="button button--compact button--danger" disabled={readOnly || Boolean(busy)} title={t('inspector.changes.stash.confirmDrop', { stash: `stash@{${entry.index}}` })} onClick={() => void run(`stash-drop:${entry.index}`, () => window.pirig!.git.stashDrop(cwd!, entry.index))}>{t('inspector.changes.stash.drop')}</button>
                    <button type="button" className="button button--compact" onClick={() => setConfirm('')}>{t('common.cancel')}</button>
                  </> : <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => setConfirm(`stash:${entry.index}`)}>{t('inspector.changes.stash.drop')}</button>}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'tags' ? (
        <div className="git-tools__pane">
          <div className="git-tools__create">
            <input value={tagName} onChange={(event) => setTagName(event.target.value)} placeholder={t('inspector.changes.tags.namePlaceholder')} disabled={readOnly || Boolean(busy)} />
            <input value={tagMessage} onChange={(event) => setTagMessage(event.target.value)} placeholder={t('inspector.changes.tags.messagePlaceholder')} disabled={readOnly || Boolean(busy)} />
            <button type="button" className="button button--primary" disabled={readOnly || Boolean(busy) || !tagName.trim()} onClick={createTag}>{busy === 'create-tag' ? <LoaderCircle className="spin" size={13} /> : null}{t('inspector.changes.tags.create')}</button>
          </div>
          <div className="git-tools__list scroll-area">
            {!loading && tags.length === 0 ? <p className="git-tools__empty">{t('inspector.changes.tags.empty')}</p> : null}
            {tags.map((tag) => (
              <div key={tag.name} className="git-tools__row">
                <div className="git-tools__identity"><strong><Tag size={12} /> {tag.name}</strong>{tag.hash ? <code>{tag.hash}</code> : null}{tag.date ? <small>{tag.date}</small> : null}</div>
                <div className="git-tools__actions">
                  {confirm === `tag:${tag.name}` ? <>
                    <button type="button" className="button button--compact button--danger" disabled={readOnly || Boolean(busy)} title={t('inspector.changes.tags.confirmDelete', { tag: tag.name })} onClick={() => void run(`delete-tag:${tag.name}`, () => window.pirig!.git.deleteTag(cwd!, tag.name))}>{t('inspector.changes.tags.delete')}</button>
                    <button type="button" className="button button--compact" onClick={() => setConfirm('')}>{t('common.cancel')}</button>
                  </> : <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => setConfirm(`tag:${tag.name}`)}>{t('inspector.changes.tags.delete')}</button>}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'remotes' ? (
        <div className="git-tools__pane">
          <div className="git-tools__create">
            <input value={remoteName} onChange={(event) => setRemoteName(event.target.value)} placeholder={t('inspector.changes.remotes.namePlaceholder')} disabled={readOnly || Boolean(busy)} />
            <input value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder={t('inspector.changes.remotes.urlPlaceholder')} disabled={readOnly || Boolean(busy)} />
            <button type="button" className="button button--primary" disabled={readOnly || Boolean(busy) || !remoteName.trim() || !remoteUrl.trim()} onClick={addRemote}>{busy === 'add-remote' ? <LoaderCircle className="spin" size={13} /> : null}{t('inspector.changes.remotes.add')}</button>
          </div>
          <div className="git-tools__list scroll-area">
            {!loading && remotes.length === 0 ? <p className="git-tools__empty">{t('inspector.changes.remotes.empty')}</p> : null}
            {remotes.map((remote) => (
              <div key={remote.name} className="git-tools__row">
                <div className="git-tools__identity"><strong><Globe2 size={12} /> {remote.name}</strong><small>{remote.url}</small></div>
                <div className="git-tools__actions">
                  {confirm === `remote:${remote.name}` ? <>
                    <button type="button" className="button button--compact button--danger" disabled={readOnly || Boolean(busy)} title={t('inspector.changes.remotes.confirmRemove', { remote: remote.name })} onClick={() => void run(`remove-remote:${remote.name}`, () => window.pirig!.git.removeRemote(cwd!, remote.name))}>{t('inspector.changes.remotes.remove')}</button>
                    <button type="button" className="button button--compact" onClick={() => setConfirm('')}>{t('common.cancel')}</button>
                  </> : <button type="button" className="button button--compact" disabled={readOnly || Boolean(busy)} onClick={() => setConfirm(`remote:${remote.name}`)}>{t('inspector.changes.remotes.remove')}</button>}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
