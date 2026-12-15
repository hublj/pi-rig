import { Bot, Keyboard, RefreshCw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CHILD_CARD_SHAPES, HARNESS_IDS, OMP_APPROVAL_MODES, PI_SUBAGENT_MODES, type AgentShellCandidate, type ChildCardShape, type HarnessId, type HarnessStatus, type ModelRouting, type OmpApprovalMode, type PiSubagentMode, type AgentModelDescriptor, type AgentProviderDescriptor } from '@/types/api'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { errorMessage } from '@/lib/errors'
import { HARNESS_AGENT_NAMES, HARNESS_PRODUCT_NAMES } from '@/lib/harness'
import { isUsableModel } from '@/lib/models'
import { DEFAULT_OMP_SUBAGENT_PROMPT } from '@/lib/default-settings'
import { groupModelsByProvider } from '@/hooks/useProviderCatalog'
import { detectRendererPlatform, shortcutLabel } from '@/lib/platform-shortcuts'
import type { SettingsMetaSectionProps } from './contracts'
import { DraftSettingField } from './DraftSettingField'
import { MediaSettings } from './MediaSettings'
import { SettingsToggle } from './SettingsToggle'

const APPROVAL_MODE_LABELS: Record<OmpApprovalMode, MessageKey> = {
  'inherit': 'settings.agent.approval.inherit',
  'always-ask': 'settings.agent.approval.alwaysAsk',
  'write': 'settings.agent.approval.write',
  'yolo': 'settings.agent.approval.yolo',
}

const PI_SUBAGENT_MODE_LABELS: Record<PiSubagentMode, MessageKey> = {
  economy: 'settings.agent.subagents.pi.economy',
  full: 'settings.agent.subagents.pi.full',
  disabled: 'settings.agent.subagents.pi.disabled',
}

/** Version badge: "v0.10.0". */
function runtimeBadge(status: HarnessStatus | undefined): string | undefined {
  return status?.version ? `v${status.version}` : undefined
}

export function AgentSettings({ settings, meta, onUpdate, onRefreshHarnesses }: SettingsMetaSectionProps) {
  const { t } = useI18n()
  const activeHarness = settings.activeHarness
  const detectedHarnesses = HARNESS_IDS.filter((harness) => Boolean(meta?.harnesses[harness].path))
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [shells, setShells] = useState<AgentShellCandidate[]>([])
  const [routingHarness, setRoutingHarness] = useState<HarnessId>(settings.activeHarness)
  const [routingModels, setRoutingModels] = useState<Partial<Record<HarnessId, AgentModelDescriptor[]>>>({})
  const [routingProviders, setRoutingProviders] = useState<Partial<Record<HarnessId, AgentProviderDescriptor[]>>>({})
  const [routingLoading, setRoutingLoading] = useState(false)
  const [routingError, setRoutingError] = useState('')
  useEffect(() => {
    let cancelled = false
    void window.pirig?.settings.agentShells()
      .then((list) => { if (!cancelled) setShells(list) })
      .catch(() => { if (!cancelled) setShells([]) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    const bridge = window.pirig
    if (!bridge) return
    let cancelled = false
    setRoutingLoading(true)
    setRoutingError('')
    void bridge.providers.catalog(false, routingHarness)
      .then((catalog) => {
        if (cancelled) return
        setRoutingModels((current) => ({ ...current, [routingHarness]: catalog.models }))
        setRoutingProviders((current) => ({ ...current, [routingHarness]: catalog.providers }))
      })
      .catch((error) => { if (!cancelled) setRoutingError(errorMessage(error)) })
      .finally(() => { if (!cancelled) setRoutingLoading(false) })
    return () => { cancelled = true }
  }, [routingHarness])
  const knownShell = shells.some((shell) => shell.path === settings.agentShellPath)
  const shellValue = settings.agentShellPath === '' || knownShell ? settings.agentShellPath : '__custom__'
  const platform = meta?.platform ?? detectRendererPlatform()
  const oppositeActionShortcut = shortcutLabel(platform, ['Primary', 'Enter'])
  const newLineShortcut = shortcutLabel(platform, ['Shift', 'Enter'])
  const refreshHarnesses = async () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshError('')
    try { await onRefreshHarnesses() } catch (error) { setRefreshError(errorMessage(error)) }
    finally { setRefreshing(false) }
  }
  const runtimePathValidation = (value: string, harness: HarnessId): string => {
    if (!value) return ''
    const absolute = meta?.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\') : value.startsWith('/')
    return absolute ? '' : t('settings.agent.runtime.pathError', { name: HARNESS_AGENT_NAMES[harness] })
  }
  const routingRoute = settings.modelRouting[routingHarness]
  const routingGroups = groupModelsByProvider((routingModels[routingHarness] ?? []).filter(isUsableModel))
  const routingProviderNames = new Map((routingProviders[routingHarness] ?? []).map((provider) => [provider.id, provider.name]))
  const updateRoute = (field: keyof ModelRouting, value: string) => {
    void onUpdate({
      modelRouting: {
        ...settings.modelRouting,
        [routingHarness]: { ...routingRoute, [field]: value },
      },
    })
  }
  const modelOptions = [...routingGroups.entries()].map(([providerId, models]) => (
    <optgroup key={providerId} label={routingProviderNames.get(providerId) ?? providerId}>
      {models.map((model) => <option key={model.key} value={model.key}>{model.name}</option>)}
    </optgroup>
  ))
  return (
    <>
      <header><h1>{t('settings.harness')}</h1><p>{t('settings.agent.description')}</p></header>
      <section className="settings-group">
        <h2>{t('settings.harness')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.agent.defaultHarness.label')}</strong><small>{t('settings.agent.defaultHarness.description')}</small></span>
          <select value={detectedHarnesses.includes(activeHarness) ? activeHarness : ''} disabled={!detectedHarnesses.length} onChange={(event) => { void onUpdate({ activeHarness: event.target.value as HarnessId }) }}>
            {!detectedHarnesses.length ? <option value="">{t('settings.agent.defaultHarness.none')}</option> : null}
            {detectedHarnesses.map((harness) => <option key={harness} value={harness}>{HARNESS_PRODUCT_NAMES[harness]}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <span><strong>{t('settings.agent.approval.label')}</strong><small>{t('settings.agent.approval.description')}</small></span>
          <select value={settings.ompApprovalMode} onChange={(event) => { void onUpdate({ ompApprovalMode: event.target.value as OmpApprovalMode }) }}>
            {OMP_APPROVAL_MODES.map((mode) => <option key={mode} value={mode}>{t(APPROVAL_MODE_LABELS[mode])}</option>)}
          </select>
        </label>
      </section>
      <section className="settings-group">
        <h2>{t('settings.agent.shell.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.agent.shell.label')}</strong><small>{t('settings.agent.shell.description')}</small></span>
          <select
            value={shellValue}
            onChange={(event) => {
              const value = event.target.value
              // The custom row only reveals the path field; it is not a value of its own.
              if (value === '__custom__') return
              void onUpdate({ agentShellPath: value })
            }}
          >
            <option value="">{t('settings.agent.shell.auto')}</option>
            {shells.map((shell) => <option key={shell.path} value={shell.path}>{shell.label} — {shell.path}</option>)}
            {shellValue === '__custom__' ? <option value="__custom__">{t('settings.agent.shell.custom')}</option> : null}
          </select>
        </label>
        <DraftSettingField
          id="agent-shell-path"
          label={t('settings.agent.shell.pathLabel')}
          description={t('settings.agent.shell.pathDescription')}
          committedValue={settings.agentShellPath}
          validate={(value) => {
            const trimmed = value.trim()
            if (!trimmed) return ''
            const absolute = meta?.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\') : trimmed.startsWith('/')
            return absolute ? '' : t('settings.agent.shell.pathError')
          }}
          normalize={(value) => value.trim()}
          onCommit={(agentShellPath) => onUpdate({ agentShellPath })}
          className="mono"
        />
        <p className="settings-group__description">{t('settings.agent.shell.applies')}</p>
      </section>
      <section className="settings-group">
        <div className="settings-group__heading">
          <h2>{t('settings.agent.runtime.title')}</h2>
          <button type="button" className="button button--compact" disabled={refreshing} onClick={() => { void refreshHarnesses() }}>
            <RefreshCw className={refreshing ? 'spin' : ''} size={13} />{refreshing ? t('settings.agent.runtime.refreshing') : t('settings.agent.runtime.refresh')}
          </button>
        </div>
        {refreshError ? <p className="settings-error" role="alert">{refreshError}</p> : null}
        {HARNESS_IDS.map((harness) => {
          const name = HARNESS_AGENT_NAMES[harness]
          const status = meta?.harnesses[harness]
          const badge = runtimeBadge(status)
          return (
            <div className="runtime-card" key={harness}>
              <span className={status?.path ? 'is-online' : ''}><Bot size={17} /></span>
              <div>
                <strong>{status?.path ? t('settings.agent.runtime.ready', { name }) : t('settings.agent.runtime.notDetected', { name })}</strong>
                <small title={status?.problem ? `${status.problem.path}: ${status.problem.reason}` : undefined}>{status?.path ?? (status?.problem ? `${status.problem.path}: ${status.problem.reason}` : t('settings.agent.runtime.install', { name }))}</small>
              </div>
              {badge ? <code>{badge}</code> : null}
            </div>
          )
        })}
        <p className="settings-group__description">{t('settings.agent.runtime.description')}</p>
        {HARNESS_IDS.map((harness) => <DraftSettingField
          key={harness}
          id={`runtime-path-${harness}`}
          label={t('settings.agent.runtime.pathLabel', { name: HARNESS_AGENT_NAMES[harness] })}
          description={t('settings.agent.runtime.pathDescription')}
          committedValue={settings.runtimePaths[harness]}
          validate={(value) => runtimePathValidation(value.trim(), harness)}
          normalize={(value) => value.trim()}
          onCommit={async (value) => {
            const saved = await onUpdate({ runtimePaths: { ...settings.runtimePaths, [harness]: value } })
            if (saved !== false) await refreshHarnesses()
            return saved
          }}
        />)}
      </section>
      <section className="settings-group">
        <h2>{t('settings.agent.transcript.title')}</h2>
        <SettingsToggle checked={settings.showReasoningSummaries} onChange={(showReasoningSummaries) => { void onUpdate({ showReasoningSummaries }) }} label={t('settings.agent.transcript.reasoning.label')} description={t('settings.agent.transcript.reasoning.description')} />
        <SettingsToggle checked={settings.showToolCalls} onChange={(showToolCalls) => { void onUpdate({ showToolCalls }) }} label={t('settings.agent.transcript.toolCalls.label')} description={t('settings.agent.transcript.toolCalls.description')} />
      </section>
      <section className="settings-group">
        <h2>{t('settings.agent.children.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.agent.children.shapeLabel')}</strong><small>{t('settings.agent.children.shapeDescription')}</small></span>
          <span className="shortcut-choice" role="radiogroup" aria-label={t('settings.agent.children.shapeAria')}>
            {CHILD_CARD_SHAPES.map((shape: ChildCardShape) => <button key={shape} type="button" className={`button button--compact ${settings.childCardShape === shape ? 'is-active' : ''}`} role="radio" aria-checked={settings.childCardShape === shape} onClick={() => { void onUpdate({ childCardShape: shape }) }}>{shape === 'card' ? t('settings.agent.children.shapeCard') : t('settings.agent.children.shapeBadge')}</button>)}
          </span>
        </label>
      </section>
      <section className="settings-group">
        <h2>{t('settings.agent.subagents.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.agent.subagents.pi.label')}</strong><small>{t('settings.agent.subagents.pi.description')}</small></span>
          <select value={settings.piSubagentMode} aria-label={t('settings.agent.subagents.pi.label')} onChange={(event) => { void onUpdate({ piSubagentMode: event.target.value as PiSubagentMode }) }}>
            {PI_SUBAGENT_MODES.map((mode) => <option key={mode} value={mode}>{t(PI_SUBAGENT_MODE_LABELS[mode])}</option>)}
          </select>
        </label>
        <SettingsToggle checked={settings.ompSubagentsEnabled} onChange={(ompSubagentsEnabled) => { void onUpdate({ ompSubagentsEnabled }) }} label={t('settings.agent.subagents.omp.label')} description={t('settings.agent.subagents.omp.description')} />
        {settings.ompSubagentsEnabled ? <SettingsToggle checked={settings.ompSubagentMinimalPrompt} onChange={(ompSubagentMinimalPrompt) => { void onUpdate({ ompSubagentMinimalPrompt }) }} label={t('settings.agent.subagents.ompPrompt.label')} description={t('settings.agent.subagents.ompPrompt.description')} /> : null}
        {settings.ompSubagentsEnabled && settings.ompSubagentMinimalPrompt ? <SubagentPromptEditor value={settings.ompSubagentPrompt} onCommit={async (ompSubagentPrompt) => { await onUpdate({ ompSubagentPrompt }) }} /> : null}
        <p className="settings-group__description">{t('settings.agent.subagents.note')}</p>
      </section>
      <section className="settings-group">
        <div className="settings-group__heading settings-group__heading--tabs">
          <h2>{t('settings.agent.modelRouting.title')}</h2>
          <span className="shortcut-choice" role="tablist" aria-label={t('settings.agent.modelRouting.harnessAria')}>
            {HARNESS_IDS.map((harness) => (
              <button key={harness} type="button" className={`button button--compact ${routingHarness === harness ? 'is-active' : ''}`} role="tab" aria-selected={routingHarness === harness} title={HARNESS_PRODUCT_NAMES[harness]} onClick={() => setRoutingHarness(harness)}>
                {HARNESS_AGENT_NAMES[harness]}
              </button>
            ))}
          </span>
        </div>
        <p className="settings-group__description">{t('settings.agent.modelRouting.description')}</p>
        {routingError ? <p className="settings-error" role="alert">{routingError}</p> : null}
        <label className="settings-row">
          <span><strong>{t('settings.agent.modelRouting.main.label')}</strong><small>{t('settings.agent.modelRouting.main.description')}</small></span>
          <select aria-label={t('settings.agent.modelRouting.main.label')} value={routingRoute.main} disabled={routingLoading} onChange={(event) => updateRoute('main', event.target.value)}>
            <option value="">{t('settings.agent.modelRouting.auto')}</option>
            {modelOptions}
          </select>
        </label>
        <label className="settings-row">
          <span><strong>{t('settings.agent.modelRouting.subsession.label')}</strong><small>{t('settings.agent.modelRouting.subsession.description')}</small></span>
          <select aria-label={t('settings.agent.modelRouting.subsession.label')} value={routingRoute.subsession} disabled={routingLoading} onChange={(event) => updateRoute('subsession', event.target.value)}>
            <option value="">{t('settings.agent.modelRouting.inherit')}</option>
            {modelOptions}
          </select>
        </label>
        <label className="settings-row">
          <span><strong>{t('settings.agent.modelRouting.subagent.label')}</strong><small>{t('settings.agent.modelRouting.subagent.description')}</small></span>
          <select aria-label={t('settings.agent.modelRouting.subagent.label')} value={routingRoute.subagent} disabled={routingLoading} onChange={(event) => updateRoute('subagent', event.target.value)}>
            <option value="">{t('settings.agent.modelRouting.inherit')}</option>
            {modelOptions}
          </select>
        </label>
        <p className="settings-group__description">{t('settings.agent.modelRouting.note')}</p>
      </section>
      <MediaSettings settings={settings} onUpdate={onUpdate} />
      <section className="settings-group">
        <h2>{t('settings.agent.shortcuts.title')}</h2>
        <label className="settings-row">
          <span><strong>{t('settings.agent.shortcuts.enterLabel')}</strong><small>{t('settings.agent.shortcuts.enterDescription', { opposite: oppositeActionShortcut, newLine: newLineShortcut })}</small></span>
          <span className="shortcut-choice" role="radiogroup" aria-label={t('settings.agent.shortcuts.enterAria')}>
            {(['queue', 'steer'] as const).map((action) => <button key={action} type="button" className={`button button--compact ${settings.messageEnterAction === action ? 'is-active' : ''}`} role="radio" aria-checked={settings.messageEnterAction === action} onClick={() => { void onUpdate({ messageEnterAction: action }) }}>{action === 'queue' ? t('settings.agent.shortcuts.queue') : t('settings.agent.shortcuts.steer')}</button>)}
          </span>
        </label>
        <div className="shortcut-row"><span><Keyboard size={14} />{settings.messageEnterAction === 'queue' ? t('settings.agent.shortcuts.queueMessage') : t('settings.agent.shortcuts.steerTurn')}</span><kbd>Enter</kbd></div>
        <div className="shortcut-row"><span><Keyboard size={14} />{settings.messageEnterAction === 'queue' ? t('settings.agent.shortcuts.steerTurn') : t('settings.agent.shortcuts.queueMessage')}</span><kbd>{oppositeActionShortcut}</kbd></div>
      </section>
      <section className="settings-group">
        <h2>{t('settings.agent.permissions.title')}</h2>
        <div className="info-row"><ShieldCheck size={15} /><div><strong>{t('settings.agent.permissions.workspace.label')}</strong><small>{t('settings.agent.permissions.workspace.description')}</small></div></div>
      </section>
    </>
  )
}

/**
 * Editor for the trimmed subagent prompt.
 *
 * Saves on an explicit button rather than on blur: leaving the settings screen
 * unmounts this component without firing blur, which is exactly how an edit
 * could disappear without anyone noticing.
 *
 * The write itself lands in a few milliseconds, so the spinner is held for a
 * minimum spell — otherwise the whole save reads as "nothing happened".
 */
const MIN_SAVE_FEEDBACK_MS = 1000

function SubagentPromptEditor({ value, onCommit }: { value: string; onCommit(next: string): Promise<boolean | void> | void }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  useEffect(() => { setDraft(value) }, [value])
  const dirty = draft !== value

  const save = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    const startedAt = Date.now()
    try {
      await onCommit(draft)
    } finally {
      const remaining = MIN_SAVE_FEEDBACK_MS - (Date.now() - startedAt)
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
      setSaving(false)
    }
  }

  return (
    <div className="settings-row settings-row--stack">
      <span>
        <strong>{t('settings.agent.subagents.ompPromptText.label')}</strong>
        <small>{t('settings.agent.subagents.ompPromptText.description')}</small>
      </span>
      <textarea
        value={draft}
        rows={6}
        spellCheck={false}
        aria-label={t('settings.agent.subagents.ompPromptText.label')}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="settings-prompt-actions">
        <button type="button" className="button" disabled={!dirty || saving} aria-busy={saving} onClick={() => { void save() }}>
          {saving ? <><span className="settings-spinner" aria-hidden="true" />{t('settings.field.saving')}</> : t('common.save')}
        </button>
        <button type="button" className="button button--compact" disabled={saving} onClick={() => setDraft(DEFAULT_OMP_SUBAGENT_PROMPT)}>
          {t('settings.agent.subagents.ompPromptText.reset')}
        </button>
        <small className={dirty && !saving ? 'settings-prompt-state settings-prompt-state--dirty' : 'settings-prompt-state'}>
          {saving
            ? t('settings.agent.subagents.ompPromptText.saving')
            : dirty ? t('settings.agent.subagents.ompPromptText.dirty') : t('settings.agent.subagents.ompPromptText.saved')}
        </small>
      </div>
    </div>
  )
}
