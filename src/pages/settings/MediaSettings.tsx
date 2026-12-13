import { Play, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { MEDIA_PRESETS, mediaPresetLabel } from '@/lib/media-presets'
import type { AppSettings, MediaEndpoint, MediaPreset, MediaProtocol } from '@/types/api'
import type { SettingsUpdate } from './contracts'
import { DraftSettingField } from './DraftSettingField'

interface MediaSettingsProps {
  settings: AppSettings
  onUpdate: SettingsUpdate
}

const TARGET_SEPARATOR = '\t'

/**
 * Image endpoints are configured here, not in the chat model catalog: a chat
 * model that accepts image *input* still cannot draw. The key never round-trips
 * through this page — only "a key is stored" does.
 */
export function MediaSettings({ settings, onUpdate }: MediaSettingsProps) {
  const { t } = useI18n()
  const [presence, setPresence] = useState<Record<string, boolean>>({})
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [testing, setTesting] = useState<Record<string, boolean>>({})
  const [testModels, setTestModels] = useState<Record<string, string>>({})
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({})
  const endpoints = settings.mediaEndpoints
  const target = settings.mediaImage
  const presetLabels = {
    openai: t('settings.agent.media.template.openai'),
    gemini: t('settings.agent.media.template.gemini'),
  }

  useEffect(() => {
    let cancelled = false
    void window.pirig?.media?.keys()
      .then((keys) => { if (!cancelled) setPresence(keys) })
      .catch(() => { if (!cancelled) setPresence({}) })
    return () => { cancelled = true }
    // Presence is re-read after every key change; adding an endpoint starts keyless.
  }, [])

  const errorText = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause)
  const clearTestResult = (id: string) => setTestResults((current) => {
    if (!current[id]) return current
    const next = { ...current }
    delete next[id]
    return next
  })

  /** Prefer the model the user picked for this test, then the routed model, then the first listed one. */
  const testModelFor = (endpoint: MediaEndpoint): string => {
    const picked = testModels[endpoint.id]
    if (picked && endpoint.models.includes(picked)) return picked
    if (target.endpointId === endpoint.id && endpoint.models.includes(target.model)) return target.model
    return endpoint.models[0] ?? ''
  }

  const commit = async (patch: Partial<AppSettings>): Promise<boolean> => {
    setError('')
    try {
      await onUpdate(patch)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  const replace = (id: string, change: Partial<MediaEndpoint>) => {
    const next = endpoints.map((entry) => (entry.id === id ? { ...entry, ...change } : entry))
    // A model removed from the list can no longer be the chosen target.
    const targetStillValid = next.some((entry) => entry.id === target.endpointId && entry.models.includes(target.model))
    clearTestResult(id)
    void commit({ mediaEndpoints: next, ...(targetStillValid ? {} : { mediaImage: { endpointId: '', model: '' } }) })
  }

  const remove = (endpoint: MediaEndpoint) => {
    void commit({
      mediaEndpoints: endpoints.filter((entry) => entry.id !== endpoint.id),
      ...(target.endpointId === endpoint.id ? { mediaImage: { endpointId: '', model: '' } } : {}),
    })
  }

  const add = (preset: MediaPreset) => {
    let id = preset.id
    let suffix = 2
    while (endpoints.some((entry) => entry.id === id)) {
      id = `${preset.id}-${suffix}`
      suffix += 1
    }
    void commit({
      mediaEndpoints: [...endpoints, {
        id,
        label: mediaPresetLabel(preset, presetLabels),
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        models: preset.models,
      }],
    })
  }

  const saveKey = async (id: string) => {
    const key = (draft[id] ?? '').trim()
    setError('')
    clearTestResult(id)
    try {
      await window.pirig?.media?.setKey(id, key)
      setDraft((current) => ({ ...current, [id]: '' }))
      setPresence(await window.pirig?.media?.keys() ?? {})
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  const clearKey = async (id: string) => {
    setError('')
    clearTestResult(id)
    try {
      await window.pirig?.media?.setKey(id, '')
      setPresence(await window.pirig?.media?.keys() ?? {})
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  const testEndpoint = async (endpoint: MediaEndpoint) => {
    if (testing[endpoint.id]) return
    const model = testModelFor(endpoint)
    setError('')
    clearTestResult(endpoint.id)
    setTesting((current) => ({ ...current, [endpoint.id]: true }))
    try {
      const media = window.pirig?.media
      if (!media?.test) throw new Error(t('settings.agent.media.testUnavailable'))
      // A key typed but not saved yet is what the user expects this test to use.
      const pendingKey = (draft[endpoint.id] ?? '').trim()
      if (pendingKey) {
        await media.setKey(endpoint.id, pendingKey)
        setDraft((current) => ({ ...current, [endpoint.id]: '' }))
        setPresence(await media.keys())
      }
      const result = await media.test(endpoint.id, model || undefined)
      setTestResults((current) => ({
        ...current,
        [endpoint.id]: {
          ok: true,
          text: t('settings.agent.media.testSuccess', {
            model: result.model,
            kb: (result.bytes / 1024).toFixed(1),
            seconds: (result.elapsedMs / 1000).toFixed(1),
          }),
        },
      }))
    } catch (cause) {
      setTestResults((current) => ({
        ...current,
        [endpoint.id]: { ok: false, text: t('settings.agent.media.testFailed', { message: errorText(cause) }) },
      }))
    } finally {
      setTesting((current) => ({ ...current, [endpoint.id]: false }))
    }
  }

  const urlValidation = (value: string): string => {
    try {
      const url = new URL(value.trim())
      return url.protocol === 'http:' || url.protocol === 'https:' ? '' : t('settings.agent.media.invalidUrl')
    } catch {
      return t('settings.agent.media.invalidUrl')
    }
  }
  const modelsValidation = (value: string): string => (
    value.split(/[,，\s]+/).filter(Boolean).length ? '' : t('settings.agent.media.invalidModels')
  )
  const normalizeModels = (value: string): string => value.split(/[,，\s]+/).filter(Boolean).join(', ')
  const modelsOf = (value: string): string[] => value.split(/[,，\s]+/).filter(Boolean)

  const targetValue = target.endpointId && target.model ? `${target.endpointId}${TARGET_SEPARATOR}${target.model}` : ''
  const setTarget = (value: string) => {
    const [endpointId = '', model = ''] = value ? value.split(TARGET_SEPARATOR) : []
    void commit({ mediaImage: { endpointId, model } })
  }

  return (
    <section className="settings-group">
      <h2>{t('settings.agent.media.title')}</h2>
      <p className="settings-group__description">{t('settings.agent.media.description')}</p>
      {error ? <p className="settings-error" role="alert">{error}</p> : null}
      <label className="settings-row">
        <span><strong>{t('settings.agent.media.target.label')}</strong><small>{t('settings.agent.media.target.description')}</small></span>
        <select aria-label={t('settings.agent.media.target.label')} value={targetValue} onChange={(event) => setTarget(event.target.value)}>
          <option value="">{t('settings.agent.media.target.off')}</option>
          {endpoints.map((endpoint) => (
            <optgroup key={endpoint.id} label={endpoint.label}>
              {endpoint.models.map((model) => (
                <option key={`${endpoint.id}${TARGET_SEPARATOR}${model}`} value={`${endpoint.id}${TARGET_SEPARATOR}${model}`}>{model}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {endpoints.map((endpoint) => (
        <div className="media-endpoint" key={endpoint.id}>
          <div className="media-endpoint__heading">
            <strong>{endpoint.label}</strong>
            <small>{endpoint.protocol} · {endpoint.id}</small>
            <button type="button" className="button button--compact" aria-label={t('settings.agent.media.remove', { name: endpoint.label })} onClick={() => remove(endpoint)}><Trash2 size={13} /> {t('common.remove')}</button>
          </div>
          <DraftSettingField
            id={`media-name-${endpoint.id}`}
            label={t('settings.agent.media.name')}
            description={t('settings.agent.media.nameHint')}
            committedValue={endpoint.label}
            validate={(value) => (value.trim() ? '' : t('settings.agent.media.nameRequired'))}
            normalize={(value) => value.trim()}
            onCommit={(label) => replace(endpoint.id, { label })}
          />
          <label className="settings-row">
            <span><strong>{t('settings.agent.media.protocolLabel')}</strong><small>{t('settings.agent.media.protocolHint')}</small></span>
            <select
              aria-label={t('settings.agent.media.protocolFor', { name: endpoint.label })}
              value={endpoint.protocol}
              onChange={(event) => replace(endpoint.id, { protocol: event.target.value as MediaProtocol })}
            >
              <option value="openai-images">{t('settings.agent.media.protocol.openai')}</option>
              <option value="gemini">{t('settings.agent.media.protocol.gemini')}</option>
            </select>
          </label>
          <DraftSettingField
            id={`media-base-${endpoint.id}`}
            label={t('settings.agent.media.baseUrl')}
            description={t('settings.agent.media.baseUrlHint')}
            committedValue={endpoint.baseUrl}
            validate={urlValidation}
            normalize={(value) => value.trim()}
            onCommit={(baseUrl) => { clearTestResult(endpoint.id); return commit({ mediaEndpoints: endpoints.map((entry) => (entry.id === endpoint.id ? { ...entry, baseUrl } : entry)) }) }}
          />
          <DraftSettingField
            id={`media-models-${endpoint.id}`}
            label={t('settings.agent.media.models')}
            description={t('settings.agent.media.modelsHint')}
            committedValue={endpoint.models.join(', ')}
            validate={modelsValidation}
            normalize={normalizeModels}
            onCommit={(value) => replace(endpoint.id, { models: modelsOf(value) })}
          />
          <div className="media-endpoint__key">
            <span><strong>{t('settings.agent.media.apiKey')}</strong><small>{presence[endpoint.id] ? t('settings.agent.media.apiKeySaved') : t('settings.agent.media.apiKeyMissing')}</small></span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={t('settings.agent.media.apiKeyFor', { name: endpoint.label })}
              placeholder={presence[endpoint.id] ? t('settings.agent.media.apiKeyReplace') : ''}
              value={draft[endpoint.id] ?? ''}
              onChange={(event) => setDraft((current) => ({ ...current, [endpoint.id]: event.target.value }))}
            />
            <button type="button" className="button button--compact" disabled={!draft[endpoint.id]?.trim()} onClick={() => void saveKey(endpoint.id)}>{t('settings.agent.media.apiKeySave')}</button>
            {presence[endpoint.id] ? <button type="button" className="button button--compact" onClick={() => void clearKey(endpoint.id)}>{t('common.remove')}</button> : null}
          </div>
          <div className="media-endpoint__test">
            <span><strong>{t('settings.agent.media.testLabel')}</strong><small>{t('settings.agent.media.testHint')}</small></span>
            {endpoint.models.length > 1 ? (
              <select
                aria-label={t('settings.agent.media.testModelFor', { name: endpoint.label })}
                value={testModelFor(endpoint)}
                onChange={(event) => setTestModels((current) => ({ ...current, [endpoint.id]: event.target.value }))}
              >
                {endpoint.models.map((model) => <option key={model} value={model}>{model}</option>)}
              </select>
            ) : null}
            <button type="button" className="button button--compact" disabled={Boolean(testing[endpoint.id])} onClick={() => void testEndpoint(endpoint)}>
              <Play size={13} /> {testing[endpoint.id] ? t('settings.agent.media.testing') : t('settings.agent.media.test')}
            </button>
          </div>
          {testResults[endpoint.id] ? <p className={`settings-test-result ${testResults[endpoint.id].ok ? 'is-success' : 'is-error'}`} role="status">{testResults[endpoint.id].text}</p> : null}
        </div>
      ))}
      {!endpoints.length ? <p className="settings-empty">{t('settings.agent.media.empty')}</p> : null}
      <div className="media-presets">
        <small>{t('settings.agent.media.addPreset')}</small>
        {MEDIA_PRESETS.map((preset) => (
          <button key={preset.id} type="button" className="button button--compact" onClick={() => add(preset)}><Plus size={12} /> {mediaPresetLabel(preset, presetLabels)}</button>
        ))}
      </div>
      <p className="settings-group__description">{t('settings.agent.media.note')}</p>
    </section>
  )
}
