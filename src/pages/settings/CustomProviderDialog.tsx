import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { errorMessage } from '@/lib/errors'
import { useI18n } from '@/lib/i18n'
import { CUSTOM_PROVIDER_PRESETS, DEFAULT_PRESET, type CustomProviderPreset } from '@/lib/custom-provider-presets'
import { Modal } from '@/components/ui'
import type { CustomModelEntry, CustomModelProbeRequest, CustomModelProbeResult, CustomProviderAuth, CustomProviderSaveInput, CustomProviderView, HarnessId } from '@/types/api'
import { HARNESS_AGENT_NAMES } from '@/lib/harness'

interface CustomProviderDialogProps {
  /** Active harness; OMP rejects a keyless provider and needs a different hint. */
  harness: HarnessId
  /** Product name of the active harness, for copy such as "used by OMP". */
  agentName: string
  /** The models file of the active harness, shown so the user knows where it lands. */
  modelsPath: string
  /** Harnesses this save may write to; the form fans out so one save covers all. */
  targets: HarnessId[]
  /** The provider being edited, or null when adding a new one. */
  existing: CustomProviderView | null
  onSave(input: CustomProviderSaveInput): Promise<void>
  onDelete(id: string): Promise<void>
  onProbe(request: CustomModelProbeRequest): Promise<CustomModelProbeResult>
  onClose(): void
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** Fill rows from a fetched list without discarding edits already made per model. */
function mergeProbed(rows: CustomModelEntry[], probed: CustomModelProbeResult['models']): CustomModelEntry[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const merged: CustomModelEntry[] = []
  for (const model of probed) {
    const existing = byId.get(model.id)
    merged.push({
      ...(existing ?? { id: model.id }),
      id: model.id,
      name: existing?.name ?? model.name,
      contextWindow: existing?.contextWindow ?? model.contextWindow,
      maxTokens: existing?.maxTokens ?? model.maxTokens,
    })
    byId.delete(model.id)
  }
  // Models the user added by hand stay listed after the fetched ones.
  for (const row of byId.values()) merged.push(row)
  return merged
}

export function CustomProviderDialog({ harness, agentName, modelsPath, targets, existing, onSave, onDelete, onProbe, onClose }: CustomProviderDialogProps) {
  const { t } = useI18n()
  const editing = Boolean(existing)
  const [preset, setPreset] = useState<CustomProviderPreset | null>(existing ? null : DEFAULT_PRESET)
  const [providerId, setProviderId] = useState(existing?.id ?? '')
  const [idTouched, setIdTouched] = useState(editing)
  const [name, setName] = useState(existing?.name ?? '')
  const [api, setApi] = useState(existing?.api ?? 'openai-completions')
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? '')
  const [apiKey, setApiKey] = useState('')
  const [authMode, setAuthMode] = useState<CustomProviderAuth>(existing?.auth ?? 'apiKey')
  const [selectedTargets, setSelectedTargets] = useState<HarnessId[]>(targets)
  const [models, setModels] = useState<CustomModelEntry[]>(existing?.models ?? [])
  const [manualModelId, setManualModelId] = useState('')
  const [busy, setBusy] = useState(false)
  const [probing, setProbing] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const groups = useMemo(() => CUSTOM_PROVIDER_PRESETS, [])

  const applyPreset = (next: CustomProviderPreset) => {
    setPreset(next)
    setApi(next.api)
    if (next.baseUrl) setBaseUrl(next.baseUrl)
    if (next.defaultApiKey && !apiKey) setApiKey(next.defaultApiKey)
    if (!idTouched && next.id) setProviderId(next.id)
  }

  const updateModel = (index: number, patch: Partial<CustomModelEntry>) => {
    setModels((current) => current.map((model, position) => (position === index ? { ...model, ...patch } : model)))
  }

  const removeModel = (index: number) => setModels((current) => current.filter((_, position) => position !== index))

  const addManualModel = () => {
    const id = manualModelId.trim()
    if (!id) return
    if (models.some((model) => model.id === id)) {
      setError(t('settings.providers.custom.error.duplicateModel', { id }))
      return
    }
    setModels((current) => [...current, { id }])
    setManualModelId('')
    setError('')
  }

  const fetchModels = async () => {
    if (probing) return
    setProbing(true)
    setError('')
    try {
      const result = await onProbe({ api, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() || undefined })
      setModels((current) => mergeProbed(current, result.models))
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setProbing(false)
    }
  }

  const save = async () => {
    if (busy) return
    const id = providerId.trim()
    if (!ID_PATTERN.test(id)) { setError(t('settings.providers.custom.error.id')); return }
    if (!/^https?:\/\//i.test(baseUrl.trim())) { setError(t('settings.providers.custom.error.url')); return }
    if (!selectedTargets.length) { setError(t('settings.providers.custom.error.targets')); return }
    // OMP invalidates its whole models file for a keyless provider, so stop before writing.
    const needsKey = authMode === 'apiKey' && models.length > 0 && !apiKey.trim() && !existing?.hasApiKey && selectedTargets.includes('omp')
    if (needsKey) { setError(t('settings.providers.custom.error.needKey')); return }
    setBusy(true)
    setError('')
    try {
      await onSave({
        id,
        name: name.trim() || undefined,
        api,
        baseUrl: baseUrl.trim(),
        apiKey: authMode === 'none' ? undefined : apiKey.trim() || undefined,
        auth: authMode,
        targets: selectedTargets,
        models: models.map((model) => ({ ...model, id: model.id.trim() })),
      })
      onClose()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  const removeProvider = async () => {
    if (!existing || busy) return
    setBusy(true)
    setError('')
    try {
      await onDelete(existing.id)
      onClose()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  const title = editing
    ? t('settings.providers.custom.editTitle', { name: existing?.name ?? existing?.id ?? '' })
    : t('settings.providers.custom.newTitle')

  return (
    <Modal
      title={title}
      className="modal--custom-provider"
      onClose={() => { if (!busy && !probing) onClose() }}
      footer={(
        <>
          {editing ? (
            <button type="button" className={`button ${confirmDelete ? 'button--danger' : ''}`} disabled={busy} onClick={() => { if (confirmDelete) void removeProvider(); else setConfirmDelete(true) }}>
              <Trash2 size={13} /> {confirmDelete ? t('settings.providers.custom.deleteConfirm') : t('settings.providers.custom.delete')}
            </button>
          ) : null}
          <button type="button" className="button" disabled={busy || probing} onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="button button--primary" disabled={busy || probing} onClick={() => void save()}>{busy ? t('settings.providers.custom.saving') : t('settings.providers.custom.save')}</button>
        </>
      )}
    >
      <div className="custom-provider-form">
        <p className="modal-intro">{t('settings.providers.custom.intro', { agent: agentName })}</p>
        <small className="custom-provider-path">{t('settings.providers.custom.file', { path: modelsPath })}</small>

        {!editing ? (
          <div className="custom-provider-presets">
            <div className="custom-provider-preset-group">
              <span>{t('settings.providers.custom.group.custom')}</span>
              <div>
                <button
                  type="button"
                  className={`preset-chip${!preset || preset.id === '' ? ' is-active' : ''}`}
                  onClick={() => { setPreset(DEFAULT_PRESET); setApi('openai-completions'); setBaseUrl('') }}
                >
                  {t('settings.providers.custom.group.custom')} / OpenAI
                </button>
              </div>
            </div>
            {groups.map((group) => (
              <div className="custom-provider-preset-group" key={group.id}>
                <span>{t(group.labelKey)}</span>
                <div>
                  {group.presets.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={`preset-chip${preset?.id === item.id ? ' is-active' : ''}`}
                      onClick={() => applyPreset(item)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {error ? <p className="settings-error" role="alert">{error}</p> : null}

        <div className="custom-provider-grid">
          <label className="field">
            <span>{t('settings.providers.custom.id')}</span>
            <input value={providerId} disabled={editing} spellCheck={false} onChange={(event) => { setIdTouched(true); setProviderId(event.target.value) }} />
            <small>{t('settings.providers.custom.idHint')}</small>
          </label>
          <label className="field">
            <span>{t('settings.providers.custom.name')}</span>
            <input value={name} placeholder={providerId || 'My provider'} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">
            <span>{t('settings.providers.custom.api')}</span>
            <select value={api} onChange={(event) => setApi(event.target.value as CustomProviderView['api'])}>
              <option value="openai-completions">OpenAI Chat Completions</option>
              <option value="openai-responses">OpenAI Responses</option>
              <option value="anthropic-messages">Anthropic Messages</option>
              <option value="google-generative-ai">Google Generative AI</option>
            </select>
          </label>
          <label className="field">
            <span>{t('settings.providers.custom.baseUrl')}</span>
            <input value={baseUrl} placeholder="https://api.example.com/v1" spellCheck={false} onChange={(event) => setBaseUrl(event.target.value)} />
          </label>
          <label className="field">
            <span>{t('settings.providers.custom.auth')}</span>
            <select value={authMode} onChange={(event) => setAuthMode(event.target.value as CustomProviderAuth)}>
              <option value="apiKey">{t('settings.providers.custom.auth.apiKey')}</option>
              <option value="none">{t('settings.providers.custom.auth.none')}</option>
              <option value="oauth">OAuth</option>
            </select>
            <small>{authMode === 'none' ? t('settings.providers.custom.auth.noneHint') : t('settings.providers.custom.auth.keyHint')}</small>
          </label>
          <label className="field field--wide">
            <span>{t('settings.providers.custom.apiKey')}</span>
            <input type="password" disabled={authMode === 'none'} value={apiKey} autoComplete="off" spellCheck={false} placeholder={existing?.hasApiKey ? (existing.apiKeyPreview ?? '••••••') : ''} onChange={(event) => setApiKey(event.target.value)} />
            <small>{authMode === 'none' ? t('settings.providers.custom.auth.noneHint') : existing?.hasApiKey ? t('settings.providers.custom.apiKeyKeep', { preview: existing.apiKeyPreview ?? '••••••' }) : harness === 'omp' ? t('settings.providers.custom.apiKeyHintOmp', { agent: agentName }) : t('settings.providers.custom.apiKeyHint', { agent: agentName })}</small>
          </label>
        </div>

        <div className="custom-provider-targets">
          <span>{t('settings.providers.custom.targets')}</span>
          <div>
            {targets.map((target) => (
              <label key={target} className="custom-target">
                <input
                  type="checkbox"
                  checked={selectedTargets.includes(target)}
                  onChange={(event) => setSelectedTargets((current) => (event.target.checked ? [...current, target] : current.filter((item) => item !== target)))}
                />
                <span>{HARNESS_AGENT_NAMES[target]}</span>
              </label>
            ))}
          </div>
          <small>{t('settings.providers.custom.targetsHint')}</small>
        </div>

        <div className="custom-provider-models">
          <div className="custom-provider-models__heading">
            <strong>{t('settings.providers.custom.models')} <span>{models.length}</span></strong>
            <button type="button" className="button" disabled={probing || busy || !baseUrl.trim()} onClick={() => void fetchModels()}>
              <RefreshCw size={13} /> {probing ? t('settings.providers.custom.fetching') : t('settings.providers.custom.models.fetch')}
            </button>
          </div>
          {models.length ? (
            <div className="custom-model-rows">
              {models.map((model, index) => (
                <div className="custom-model-row" key={`${model.id}-${index}`}>
                  <input className="custom-model-row__id" aria-label={t('settings.providers.custom.models.id')} value={model.id} spellCheck={false} onChange={(event) => updateModel(index, { id: event.target.value })} />
                  <input className="custom-model-row__name" aria-label={t('settings.providers.custom.models.namePlaceholder')} placeholder={t('settings.providers.custom.models.namePlaceholder')} value={model.name ?? ''} onChange={(event) => updateModel(index, { name: event.target.value || undefined })} />
                  <label className="custom-model-row__flag" title={t('settings.providers.custom.models.reasoning')}>
                    <input type="checkbox" checked={Boolean(model.reasoning)} onChange={(event) => updateModel(index, { reasoning: event.target.checked })} />
                    <span>{t('settings.providers.custom.models.reasoning')}</span>
                  </label>
                  <label className="custom-model-row__flag" title={t('settings.providers.custom.models.vision')}>
                    <input type="checkbox" checked={model.input?.includes('image') ?? false} onChange={(event) => updateModel(index, { input: event.target.checked ? ['text', 'image'] : [] })} />
                    <span>{t('settings.providers.custom.models.vision')}</span>
                  </label>
                  <input className="custom-model-row__number" aria-label={t('settings.providers.custom.models.context')} type="number" min={1} placeholder={t('settings.providers.custom.models.context')} value={model.contextWindow ?? ''} onChange={(event) => updateModel(index, { contextWindow: event.target.value ? Number(event.target.value) : undefined })} />
                  <input className="custom-model-row__number" aria-label={t('settings.providers.custom.models.maxTokens')} type="number" min={1} placeholder={t('settings.providers.custom.models.maxTokens')} value={model.maxTokens ?? ''} onChange={(event) => updateModel(index, { maxTokens: event.target.value ? Number(event.target.value) : undefined })} />
                  <button type="button" className="button button--icon" aria-label={t('settings.providers.custom.models.remove', { id: model.id })} onClick={() => removeModel(index)}><Trash2 size={13} /></button>
                </div>
              ))}
            </div>
          ) : <p className="settings-empty">{t('settings.providers.custom.models.empty')}</p>}
          <div className="custom-model-add">
            <input value={manualModelId} placeholder={t('settings.providers.custom.models.idPlaceholder')} spellCheck={false} onChange={(event) => setManualModelId(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addManualModel() } }} />
            <button type="button" className="button" disabled={!manualModelId.trim()} onClick={addManualModel}><Plus size={13} /> {t('settings.providers.custom.models.add')}</button>
          </div>
          <small className="custom-provider-hint">{t('settings.providers.custom.models.hint', { agent: agentName })}</small>
        </div>
      </div>
    </Modal>
  )
}
