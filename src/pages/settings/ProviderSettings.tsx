import { ChevronRight, ExternalLink, Gauge, KeyRound, LogIn, LogOut, Pencil, Plus, RefreshCw, Search, Trash2, Zap } from 'lucide-react'
import { useMemo, useRef, useState, useEffect, useLayoutEffect } from 'react'
import { errorMessage } from '@/lib/errors'
import type { CustomModelProbeRequest, CustomModelProbeResult, CustomProviderSaveInput, CustomProvidersSnapshot, HarnessId, PrimeModelCatalog, PrimeModelDescriptor, PrimeProviderDescriptor } from '@/types/api'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { HARNESS_AGENT_NAMES } from '@/lib/harness'
import { Modal } from '@/components/ui'
import { CustomProviderDialog } from './CustomProviderDialog'

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string

interface ProviderSettingsProps {
  /** Active harness. OMP and Pi credentials stay CLI-owned; visibility toggles only affect PiRig. */
  harness?: HarnessId
  catalog: PrimeModelCatalog | null
  onRefresh(): Promise<void>
  onSaveApiKey(providerId: string, apiKey: string): Promise<void>
  onLogout(providerId: string): Promise<void>
  onSetEnabled(providerId: string, enabled: boolean): Promise<void>
  onSetAllEnabled(): Promise<void>
  onSetAllDisabled(): Promise<void>
  onSetModelEnabled(modelKey: string, enabled: boolean): Promise<void>
  onStartOAuth(providerId: string): Promise<void>
  onOpenDocs(): void
  /** Providers the user defined in the harness's own models file. Desktop only. */
  onLoadCustom?(): Promise<CustomProvidersSnapshot>
  onSaveCustom?(input: CustomProviderSaveInput): Promise<CustomProvidersSnapshot>
  onDeleteCustom?(providerId: string): Promise<CustomProvidersSnapshot>
  onProbeCustom?(request: CustomModelProbeRequest): Promise<CustomModelProbeResult>
  /** Re-read the harness catalog after the models file changed. */
  onAfterCustomChange?(): Promise<void>
}

// Plain helper, so the translator is passed in from the rendering component.
function authDescription(provider: PrimeProviderDescriptor, t: Translate): string {
  if (!provider.configured) return provider.authMethod === 'external' ? t('settings.providers.auth.external') : t('settings.providers.auth.notConnected')
  const source = provider.authSource === 'environment' ? provider.authLabel ? t('settings.providers.auth.environmentWithLabel', { label: provider.authLabel }) : t('settings.providers.auth.environment')
    : provider.authSource === 'models_json_key' || provider.authSource === 'models_json_command' ? 'models.json'
      : provider.authSource === 'stored' ? provider.authMethod === 'oauth' ? t('settings.providers.auth.connectedAccount') : t('settings.providers.auth.storedKey')
        : provider.authSource ?? t('settings.providers.auth.configured')
  return t('settings.providers.auth.availableModels', { source, models: provider.availableModelCount.toLocaleString() })
}

function activeFirst<T extends { enabled?: boolean }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => Number(right.enabled !== false) - Number(left.enabled !== false))
}

export function ProviderSettings({ harness = 'pi', catalog, onRefresh, onSaveApiKey, onLogout, onSetEnabled, onSetAllEnabled, onSetAllDisabled, onSetModelEnabled, onStartOAuth, onOpenDocs, onLoadCustom, onSaveCustom, onDeleteCustom, onProbeCustom, onAfterCustomChange }: ProviderSettingsProps) {
  const { t } = useI18n()
  // OMP and Pi own their credentials in their CLIs; PiRig only toggles visibility.
  const externalAuth = true
  const agentName = HARNESS_AGENT_NAMES[harness]
  const [view, setView] = useState<'providers' | 'models'>('providers')
  const [query, setQuery] = useState('')
  const [apiKeyProvider, setApiKeyProvider] = useState<PrimeProviderDescriptor | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [busyProvider, setBusyProvider] = useState<string | null>(null)
  const busyRef = useRef(false)
  const [collapsedModelProviders, setCollapsedModelProviders] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState('')
  const [apiKeyError, setApiKeyError] = useState('')
  const [custom, setCustom] = useState<CustomProvidersSnapshot | null>(null)
  const [customError, setCustomError] = useState('')
  const [dialog, setDialog] = useState<{ providerId?: string } | null>(null)
  // Row-level delete asks once inline: the first click arms it, the second removes.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  // Adding providers needs the bridge handlers; tests and the web build mount without them.
  const customSupported = Boolean(onLoadCustom && onSaveCustom && onDeleteCustom && onProbeCustom && onAfterCustomChange)
  // The provider list belongs to the active harness; reload it when that harness changes.
  const loadCustomRef = useRef(onLoadCustom)
  useLayoutEffect(() => { loadCustomRef.current = onLoadCustom })
  useEffect(() => {
    const load = loadCustomRef.current
    if (!load) return
    let cancelled = false
    setCustom(null)
    setCustomError('')
    void load().then((snapshot) => { if (!cancelled) setCustom(snapshot) }).catch((failure) => { if (!cancelled) setCustomError(errorMessage(failure)) })
    return () => { cancelled = true }
  }, [harness])
  const customEntries = useMemo(() => new Map((custom?.providers ?? []).map((provider) => [provider.id, provider])), [custom])
  // Providers saved in some harness file that this harness's CLI does not list.
  const catalogIds = useMemo(() => new Set((catalog?.providers ?? []).map((provider) => provider.id)), [catalog])
  const orphanCustom = useMemo(() => (custom?.providers ?? []).filter((provider) => !catalogIds.has(provider.id)), [custom, catalogIds])
  const providers = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    const matches = normalized
      ? (catalog?.providers ?? []).filter((provider) => `${provider.name} ${provider.id}`.toLowerCase().includes(normalized))
      : catalog?.providers ?? []
    // A hidden provider is gone from the list: deleting a row has to look like a
    // delete, not like a greyed-out row the harness keeps re-listing. "Show all"
    // brings hidden providers back.
    return activeFirst(matches).filter((provider) => provider.enabled !== false)
  }, [catalog, query])
  /** Providers still switched on; their models are the only ones the models tab lists. */
  const enabledProviders = useMemo(() => new Set((catalog?.providers ?? []).filter((provider) => provider.enabled !== false).map((provider) => provider.id)), [catalog])
  const providerNames = useMemo(() => new Map((catalog?.providers ?? []).map((provider) => [provider.id, provider.name])), [catalog])
  const modelGroups = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    const matches = normalized
      ? (catalog?.models ?? []).filter((model) => `${model.name} ${model.id} ${model.provider} ${providerNames.get(model.provider) ?? ''}`.toLowerCase().includes(normalized))
      : catalog?.models ?? []
    const visible = matches.filter((model) => enabledProviders.has(model.provider) || !providerNames.has(model.provider))
    const byProvider = new Map<string, PrimeModelDescriptor[]>()
    for (const model of visible) {
      const models = byProvider.get(model.provider)
      if (models) models.push(model)
      else byProvider.set(model.provider, [model])
    }
    const orderedProviders = activeFirst(catalog?.providers ?? [])
    const groups = orderedProviders.flatMap((provider) => {
      const models = byProvider.get(provider.id)
      if (!models?.length) return []
      byProvider.delete(provider.id)
      return [{ provider, models: activeFirst(models) }]
    })
    for (const [providerId, models] of byProvider) {
      groups.push({
        provider: { id: providerId, name: providerNames.get(providerId) ?? providerId, authMethod: 'external', configured: false, modelCount: models.length, availableModelCount: 0, enabled: models.some((model) => model.enabled !== false) },
        models: activeFirst(models),
      })
    }
    return groups
  }, [catalog, providerNames, enabledProviders, query])

  const run = async (providerId: string, action: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusyProvider(providerId); setError('')
    try { await action() } catch (failure) { setError(errorMessage(failure)) } finally { busyRef.current = false; setBusyProvider(null) }
  }

  const saveApiKey = async () => {
    const provider = apiKeyProvider
    if (!provider || !apiKey.trim() || busyRef.current) return
    busyRef.current = true
    setBusyProvider(provider.id)
    setApiKeyError('')
    try {
      await onSaveApiKey(provider.id, apiKey)
      setApiKey('')
      setApiKeyProvider(null)
    } catch (failure) {
      setApiKeyError(errorMessage(failure))
    } finally {
      busyRef.current = false
      setBusyProvider(null)
    }
  }

  const closeApiKey = () => { setApiKey(''); setApiKeyError(''); setApiKeyProvider(null) }
  const saveCustomProvider = async (input: CustomProviderSaveInput) => {
    if (!onSaveCustom) throw new Error('Provider editing is only available in the desktop app.')
    setCustom(await onSaveCustom(input))
    await onAfterCustomChange?.()
  }
  const deleteCustomProvider = async (providerId: string) => {
    if (!onDeleteCustom) throw new Error('Provider editing is only available in the desktop app.')
    setCustom(await onDeleteCustom(providerId))
    await onAfterCustomChange?.()
  }
  /**
   * Remove a provider whole: its models entry and its stored key, then hide it so
   * the row disappears even when the harness's catalog keeps listing the id.
   */
  const removeProvider = (providerId: string) => {
    if (!onDeleteCustom) return
    void run(providerId, async () => {
      setCustom(await onDeleteCustom(providerId))
      await onAfterCustomChange?.()
      await onSetEnabled(providerId, false)
      setConfirmDelete(null)
    })
  }
  /** One button for every row: first click arms, second click deletes the provider config. */
  const deleteButton = (providerId: string) => customSupported
    ? <button type="button" className={`button${confirmDelete === providerId ? ' button--danger' : ''}`} disabled={Boolean(busyProvider)} onClick={() => { if (confirmDelete === providerId) removeProvider(providerId); else setConfirmDelete(providerId) }}><Trash2 size={13} /> {confirmDelete === providerId ? t('settings.providers.row.deleteConfirm') : t('settings.providers.row.delete')}</button>
    : null
  const toggleModelProvider = (providerId: string) => setCollapsedModelProviders((current) => {    const next = new Set(current)
    if (next.has(providerId)) next.delete(providerId)
    else next.add(providerId)
    return next
  })
  const enableAll = () => run('enable-all', onSetAllEnabled)
  const disableAll = () => run('disable-all', onSetAllDisabled)

  const providerCount = catalog?.providers.length ?? 0
  const modelCount = catalog?.models.length ?? 0
  const availableModelCount = catalog?.models.filter((model) => model.available && model.enabled !== false).length ?? 0
  const disabledCount = catalog?.providers.filter((provider) => !provider.enabled).length ?? 0

  return (
    <section className="settings-group provider-settings">
      <div className="settings-group__heading"><h2>{t('settings.providers.catalogue.title', { agent: agentName })}</h2><div className="provider-heading-actions">{customSupported ? <button type="button" className="button button--primary" disabled={Boolean(busyProvider)} onClick={() => setDialog({})}><Plus size={13} /> {t('settings.providers.custom.add')}</button> : null}{catalog && disabledCount < providerCount ? <button type="button" className="button button--danger" disabled={Boolean(busyProvider)} onClick={() => void disableAll()}>{externalAuth ? t('settings.providers.hideAll') : t('settings.providers.disableAll')}</button> : null}{disabledCount ? <button type="button" className="button" disabled={Boolean(busyProvider)} onClick={() => void enableAll()}>{externalAuth ? t('settings.providers.showAll') : t('settings.providers.enableAll')}</button> : null}<button type="button" className="button button--icon" aria-label={t('settings.providers.refreshAria')} disabled={Boolean(busyProvider)} onClick={() => void run('refresh', onRefresh)}><RefreshCw size={13} /></button></div></div>
      <div className="provider-catalog-summary"><strong>{catalog ? t('settings.providers.summary', { providers: providerCount.toLocaleString(), models: modelCount.toLocaleString() }) : t('settings.providers.loading')}</strong>{catalog ? <small>{externalAuth ? t('settings.providers.summary.external', { models: availableModelCount.toLocaleString(), agent: agentName }) : t('settings.providers.summary.internal', { models: availableModelCount.toLocaleString(), agent: agentName })}</small> : null}</div>
      {custom ? <small className="provider-custom-path">{t('settings.providers.custom.file', { path: custom.path })}</small> : null}
      {catalog?.warning ? <p className="provider-catalog-warning" role="status">{catalog.warning}</p> : null}
      <div className="provider-catalog-tabs" role="tablist" aria-label={t('settings.providers.tabs.aria')}>
        <button type="button" role="tab" aria-selected={view === 'providers'} className={view === 'providers' ? 'is-active' : ''} onClick={() => { setView('providers'); setQuery('') }}>{t('settings.providers')} <span>{providerCount.toLocaleString()}</span></button>
        <button type="button" role="tab" aria-selected={view === 'models'} className={view === 'models' ? 'is-active' : ''} onClick={() => { setView('models'); setQuery('') }}>{t('settings.providers.tab.models')} <span>{modelCount.toLocaleString()}</span></button>
      </div>
      <label className="provider-search"><Search size={13} /><input value={query} placeholder={view === 'providers' ? t('settings.providers.search.providers') : t('settings.providers.search.models')} aria-label={view === 'providers' ? t('settings.providers.search.providers') : t('settings.providers.search.models')} onChange={(event) => setQuery(event.target.value)} /></label>
      {error ? <p className="settings-error" role="alert">{error}</p> : null}
      {customError ? <p className="settings-error" role="alert">{customError}</p> : null}
      {customSupported && view === 'providers' && orphanCustom.length ? <div className="custom-provider-saved">
        <strong>{t('settings.providers.custom.saved')} <span>{orphanCustom.length}</span></strong>
        {orphanCustom.map((provider) => <div className="provider-row" key={provider.id}>
          <div className="provider-row__identity"><strong>{provider.name ?? provider.id}</strong><small>{[provider.baseUrl, provider.sources.map((source) => HARNESS_AGENT_NAMES[source]).join(' · '), t('settings.providers.custom.modelCount', { count: provider.models.length })].filter(Boolean).join(' ｜ ')}</small></div>
          <div className="provider-row__actions"><button type="button" className="button" onClick={() => setDialog({ providerId: provider.id })}><Pencil size={13} /> {t('settings.providers.custom.edit')}</button>{deleteButton(provider.id)}</div>
        </div>)}
        <small className="custom-provider-saved__hint">{t('settings.providers.custom.savedHint', { agent: agentName })}</small>
      </div> : null}
      {view === 'providers' ? <div className="provider-list">
        {providers.map((provider) => {
          const busy = Boolean(busyProvider)
          return <div className="provider-row" key={provider.id}>
            <label className="provider-row__toggle" title={provider.enabled ? t('settings.providers.row.hide', { agent: agentName }) : t('settings.providers.row.show', { agent: agentName })}><input type="checkbox" aria-label={t('settings.providers.row.showAria', { name: provider.name })} checked={provider.enabled} disabled={busy} onChange={(event) => void run(provider.id, () => onSetEnabled(provider.id, event.target.checked))} /><i aria-hidden="true"><span /></i></label>
            <div className="provider-row__identity"><strong>{provider.name}{customEntries.has(provider.id) ? <span className="provider-badge">{(customEntries.get(provider.id)?.sources ?? []).map((source) => HARNESS_AGENT_NAMES[source]).join(' · ') || t('settings.providers.custom.badge')}</span> : null}</strong><small>{externalAuth ? t('settings.providers.row.externalSummary', { source: provider.authLabel ?? t('settings.providers.auth.cliManaged', { harness }), models: provider.availableModelCount.toLocaleString() }) : authDescription(provider, t)}</small></div>
            {externalAuth ? <div className="provider-row__actions">{customSupported && customEntries.has(provider.id) ? <button type="button" className="button" onClick={() => setDialog({ providerId: provider.id })}><Pencil size={13} /> {t('settings.providers.custom.edit')}</button> : null}<button type="button" className="button" onClick={onOpenDocs}><ExternalLink size={13} /> {t('settings.providers.row.credentialSetup')}</button>{deleteButton(provider.id)}</div> : <div className="provider-row__actions">
              {customSupported && customEntries.has(provider.id) ? <button type="button" className="button" disabled={busy} onClick={() => setDialog({ providerId: provider.id })}><Pencil size={13} /> {t('settings.providers.custom.edit')}</button> : null}
              {provider.authMethod === 'oauth' ? <button type="button" className="button" disabled={busy} onClick={() => void run(provider.id, () => onStartOAuth(provider.id))}><LogIn size={13} /> {provider.configured ? t('settings.providers.row.reconnect') : t('settings.providers.row.connect')}</button> : null}
              {provider.authMethod === 'api_key' ? <button type="button" className="button" disabled={busy} onClick={() => { setError(''); setApiKeyError(''); setApiKey(''); setApiKeyProvider(provider) }}><KeyRound size={13} /> {provider.configured ? t('settings.providers.row.replaceKey') : t('settings.providers.row.addKey')}</button> : null}
              {provider.authMethod === 'external' ? <button type="button" className="button" onClick={onOpenDocs}><ExternalLink size={13} /> {t('settings.providers.row.setup')}</button> : null}
              {provider.configured && provider.authSource === 'stored' ? <button type="button" className="button button--icon" aria-label={t('settings.providers.row.logoutAria', { name: provider.name })} disabled={busy} onClick={() => void run(provider.id, () => onLogout(provider.id))}><LogOut size={13} /></button> : null}
              {deleteButton(provider.id)}
            </div>}
          </div>
        })}
      </div> : <div className="provider-list provider-model-list">
        {modelGroups.map(({ provider, models }) => {
          const collapsed = collapsedModelProviders.has(provider.id)
          const contentId = `provider-models-${provider.id.replace(/[^a-z0-9_-]/gi, '-')}`
          return <div className={`provider-model-group${provider.enabled ? '' : ' is-disabled'}${collapsed ? ' is-collapsed' : ''}`} key={provider.id}>
          <button type="button" className="provider-model-group__heading" aria-expanded={!collapsed} aria-controls={contentId} onClick={() => toggleModelProvider(provider.id)}><strong>{provider.name}</strong><small>{t('settings.providers.models.onOf', { on: models.filter((model) => model.enabled !== false).length.toLocaleString(), total: models.length.toLocaleString() })}</small><ChevronRight className="provider-model-group__chevron" size={13} aria-hidden="true" /></button>
          <div id={contentId} className="provider-model-group__models" hidden={collapsed}>{models.map((model) => <div className={`provider-model-row${model.enabled === false ? ' is-disabled' : ''}`} key={model.key}>
            <div className="provider-row__identity"><strong>{model.name}</strong><small>{model.id}</small></div>
            <div className="provider-model-row__capabilities">
              {model.reasoning ? <span title={t('settings.providers.models.reasoningTitle', { count: model.availableThinkingLevels.length })}><Gauge size={11} /> {t('settings.providers.models.reasoning')}</span> : null}
              {model.fastModeSupported ? <span><Zap size={11} /> {t('settings.providers.models.fast')}</span> : null}
              <span className={model.available && model.enabled !== false ? 'is-available' : ''}>{model.enabled === false ? (externalAuth ? t('settings.providers.models.hidden') : t('settings.providers.models.disabled')) : externalAuth ? t('settings.providers.models.shown') : model.available ? t('settings.providers.models.available') : t('settings.providers.models.needsCredentials')}</span>
            </div>
            <label className="provider-row__toggle provider-model-row__toggle" title={model.enabled === false ? t('settings.providers.models.show', { agent: agentName }) : t('settings.providers.models.hide', { agent: agentName })}><input type="checkbox" aria-label={t('settings.providers.models.showAria', { name: model.name })} checked={model.enabled !== false} disabled={Boolean(busyProvider)} onChange={(event) => void run(`model:${model.key}`, () => onSetModelEnabled(model.key, event.target.checked))} /><i aria-hidden="true"><span /></i></label>
          </div>)}</div>
        </div>})}
      </div>}
      {catalog && view === 'providers' && !providers.length ? <p className="settings-empty">{t('settings.providers.empty.providers')}</p> : null}
      {catalog && view === 'models' && !modelGroups.length ? <p className="settings-empty">{t('settings.providers.empty.models')}</p> : null}
      {apiKeyProvider ? <Modal title={t('settings.providers.modal.connect', { name: apiKeyProvider.name })} onClose={() => { if (!busyProvider) closeApiKey() }} footer={<><button type="button" className="button" disabled={Boolean(busyProvider)} onClick={closeApiKey}>{t('common.cancel')}</button><button type="button" className="button button--primary" disabled={Boolean(busyProvider) || !apiKey.trim()} onClick={() => void saveApiKey()}>{t('settings.providers.modal.save')}</button></>}><p className="modal-intro">{t('settings.providers.modal.intro')}</p>{apiKeyError ? <p className="settings-error" role="alert">{apiKeyError}</p> : null}<label className="field"><span>{t('settings.providers.modal.apiKey')}</span><input autoFocus type="password" value={apiKey} autoComplete="off" spellCheck={false} onChange={(event) => setApiKey(event.target.value)} /></label></Modal> : null}
      {dialog && onSaveCustom && onDeleteCustom && onProbeCustom ? <CustomProviderDialog harness={harness} agentName={agentName} modelsPath={custom?.path ?? ''} targets={custom?.targets ?? [harness]} existing={dialog.providerId ? customEntries.get(dialog.providerId) ?? null : null} onSave={saveCustomProvider} onDelete={deleteCustomProvider} onProbe={onProbeCustom} onClose={() => setDialog(null)} /> : null}
    </section>
  )
}

const PROVIDERS_PAGE_INTROS: Record<HarnessId, MessageKey> = {
  omp: 'settings.providers.intro.omp',
  pi: 'settings.providers.intro.pi',
}

type ProvidersSettingsProps = ProviderSettingsProps

/** The Providers settings page: heading plus the provider/model catalog section. */
export function ProvidersSettings(props: ProvidersSettingsProps) {
  const { t } = useI18n()
  const harness = props.harness ?? 'pi'
  const intro = t(PROVIDERS_PAGE_INTROS[harness])
  return (
    <>
      <header><h1>{t('settings.providers')}</h1><p>{intro}</p></header>
      <ProviderSettings {...props} />
    </>
  )
}
