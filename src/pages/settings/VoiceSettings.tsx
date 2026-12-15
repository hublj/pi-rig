import { LoaderCircle, Play, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errorMessage } from '@/lib/errors'
import { useI18n } from '@/lib/i18n'
import { playSpeech } from '@/lib/tts-player'
import { TTS_PROTOCOLS, type AppSettings, type TtsEndpoint, type TtsKeyPresence, type TtsVoiceOption, ttsCredentialFields } from '@/types/api'
import type { SettingsUpdate } from './contracts'
import { SettingsToggle } from './SettingsToggle'

/**
 * Read-aloud settings.
 *
 * The built-in engine needs nothing configured, so the page opens on a working
 * default. The three provider presets exist because none of them speaks the
 * OpenAI dialect: their protocol, address, models, and credential boxes are
 * already right, leaving only the key to paste. Custom endpoints stay last and
 * keep every field open, because that is where the next provider lands.
 */
const PREVIEW_TEXT = '这是试听。如果这个声音听着顺耳，开关打开以后，每条回复都会这样念出来。'
const EDGE_SOURCE = 'edge'

interface VoiceSettingsProps {
  settings: AppSettings
  onUpdate: SettingsUpdate
}

export function VoiceSettings({ settings, onUpdate }: VoiceSettingsProps) {
  const { t } = useI18n()
  const [voices, setVoices] = useState<TtsVoiceOption[]>([])
  const [presence, setPresence] = useState<TtsKeyPresence>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const tts = settings.tts
  const endpoints = settings.ttsEndpoints
  const selected = endpoints.find((entry) => entry.id === tts.endpointId)
  const source = tts.engine === 'edge' ? EDGE_SOURCE : (selected?.id ?? EDGE_SOURCE)

  const refreshPresence = (): void => {
    void window.pirig?.tts
      ?.keys()
      .then(setPresence)
      .catch(() => undefined)
  }

  useEffect(() => {
    let cancelled = false
    void window.pirig?.tts
      ?.voices()
      .then((list) => {
        if (!cancelled) setVoices(list)
      })
      .catch(() => undefined)
    void window.pirig?.tts
      ?.keys()
      .then((keys) => {
        if (!cancelled) setPresence(keys)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const commit = async (patch: Partial<AppSettings>): Promise<void> => {
    setError('')
    try {
      await onUpdate(patch)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  const updateTts = (change: Partial<AppSettings['tts']>): void => {
    void commit({ tts: { ...tts, ...change } })
  }

  const preview = async (): Promise<void> => {
    setPreviewing(true)
    setError('')
    try {
      const result = await window.pirig?.tts?.speak(PREVIEW_TEXT)
      if (result) await playSpeech(result, 'voice-preview')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPreviewing(false)
    }
  }

  const draftKey = (id: string, field: string): string => `${id}.${field}`
  const fieldValue = (endpoint: TtsEndpoint, field: keyof TtsEndpoint): string => {
    const draft = drafts[draftKey(endpoint.id, field)]
    if (draft !== undefined) return draft
    const value = endpoint[field]
    return typeof value === 'string' ? value : ''
  }
  const changeDraft = (id: string, field: string, value: string): void => {
    setDrafts((current) => ({ ...current, [draftKey(id, field)]: value }))
  }
  const saveField = (endpoint: TtsEndpoint, field: keyof TtsEndpoint, value: string): void => {
    setDrafts((current) => {
      if (current[draftKey(endpoint.id, field)] === undefined) return current
      const next = { ...current }
      delete next[draftKey(endpoint.id, field)]
      return next
    })
    if (String(endpoint[field] ?? '') === value) return
    void commit({ ttsEndpoints: endpoints.map((entry) => (entry.id === endpoint.id ? { ...entry, [field]: value } : entry)) })
  }

  const addEndpoint = (): void => {
    let index = endpoints.length + 1
    let id = `speech-${index}`
    while (endpoints.some((entry) => entry.id === id)) {
      index += 1
      id = `speech-${index}`
    }
    const next: TtsEndpoint = {
      id,
      label: `${t('voice.endpoints.defaultLabel')} ${index}`,
      protocol: 'openai-speech',
      baseUrl: '',
      voice: '',
      model: '',
      voices: [],
      models: [],
      needsKey: true,
      builtin: false,
    }
    void commit({ ttsEndpoints: [...endpoints, next], tts: { ...tts, endpointId: id, engine: 'endpoint' } })
  }

  const removeEndpoint = (endpoint: TtsEndpoint): void => {
    // The presets are permanent: the settings schema refuses to drop them.
    if (endpoint.builtin) return
    void commit({
      ttsEndpoints: endpoints.filter((entry) => entry.id !== endpoint.id),
      ...(tts.endpointId === endpoint.id ? { tts: { ...tts, endpointId: '', engine: 'edge' } } : {}),
    })
  }

  const saveKeys = async (endpoint: TtsEndpoint): Promise<void> => {
    setError('')
    const fields = ttsCredentialFields(endpoint.protocol)
    const values: Record<string, string> = {}
    for (const field of fields) values[field.key] = keyDrafts[draftKey(endpoint.id, field.key)] ?? ''
    try {
      await window.pirig?.tts?.setKey(endpoint.id, values)
      setKeyDrafts((current) => {
        const next = { ...current }
        for (const field of fields) delete next[draftKey(endpoint.id, field.key)]
        return next
      })
      refreshPresence()
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  const credentialFields = selected ? ttsCredentialFields(selected.protocol) : []
  const stored = selected ? (presence[selected.id] ?? []) : []

  return (
    <section className="settings-group voice-settings">
      <h1>{t('voice.title')}</h1>
      <p className="settings-group__description">{t('voice.description')}</p>
      {error ? (
        <p className="settings-error" role="alert">
          {error}
        </p>
      ) : null}

      <SettingsToggle checked={tts.autoRead} onChange={(value) => updateTts({ autoRead: value })} label={t('voice.autoRead.label')} description={t('voice.autoRead.description')} />

      <label className="settings-row">
        <span>
          <strong>{t('voice.engine.label')}</strong>
          <small>{t('voice.engine.description')}</small>
        </span>
        <select
          aria-label={t('voice.engine.label')}
          value={source}
          onChange={(event) => {
            const value = event.target.value
            if (value === EDGE_SOURCE) updateTts({ engine: 'edge' })
            else updateTts({ engine: 'endpoint', endpointId: value })
          }}
        >
          <option value={EDGE_SOURCE}>{t('voice.engine.edge')}</option>
          {endpoints.map((endpoint) => (
            <option key={endpoint.id} value={endpoint.id}>
              {endpoint.label}
            </option>
          ))}
        </select>
      </label>

      {tts.engine === 'edge' ? (
        <>
          <label className="settings-row">
            <span>
              <strong>{t('voice.voice.label')}</strong>
              <small>{t('voice.voice.description')}</small>
            </span>
            <select aria-label={t('voice.voice.label')} value={tts.edgeVoice} onChange={(event) => updateTts({ edgeVoice: event.target.value })}>
              {voices.length === 0 ? <option value={tts.edgeVoice}>{tts.edgeVoice}</option> : null}
              {voices.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.label}
                </option>
              ))}
            </select>
          </label>
          <label className="settings-row voice-settings__slider">
            <span>
              <strong>{t('voice.rate.label')}</strong>
              <small>{tts.rate > 0 ? `+${tts.rate}%` : `${tts.rate}%`}</small>
            </span>
            <input type="range" min={-50} max={100} step={5} value={tts.rate} aria-label={t('voice.rate.label')} onChange={(event) => updateTts({ rate: Number(event.target.value) })} />
          </label>
          <label className="settings-row voice-settings__slider">
            <span>
              <strong>{t('voice.pitch.label')}</strong>
              <small>{tts.pitch > 0 ? `+${tts.pitch}Hz` : `${tts.pitch}Hz`}</small>
            </span>
            <input type="range" min={-50} max={50} step={5} value={tts.pitch} aria-label={t('voice.pitch.label')} onChange={(event) => updateTts({ pitch: Number(event.target.value) })} />
          </label>
        </>
      ) : selected ? (
        <article className="tts-endpoint is-selected">
          <header className="tts-endpoint__head">
            <input
              className="tts-endpoint__name"
              value={fieldValue(selected, 'label')}
              aria-label={t('voice.endpoints.name')}
              onChange={(event) => changeDraft(selected.id, 'label', event.target.value)}
              onBlur={(event) => saveField(selected, 'label', event.target.value.trim())}
            />
            {selected.builtin ? null : (
              <button type="button" className="button" aria-label={t('voice.endpoints.remove')} title={t('voice.endpoints.remove')} onClick={() => removeEndpoint(selected)}>
                <Trash2 size={12} />
              </button>
            )}
          </header>

          <label className="tts-endpoint__field">
            <span>{t('voice.endpoints.protocol')}</span>
            {selected.builtin ? (
              <input value={t(`voice.protocol.${selected.protocol}`)} readOnly />
            ) : (
              <select
                value={selected.protocol}
                onChange={(event) => {
                  const protocol = event.target.value as TtsEndpoint['protocol']
                  void commit({ ttsEndpoints: endpoints.map((entry) => (entry.id === selected.id ? { ...entry, protocol } : entry)) })
                }}
              >
                {TTS_PROTOCOLS.map((protocol) => (
                  <option key={protocol} value={protocol}>
                    {t(`voice.protocol.${protocol}`)}
                  </option>
                ))}
              </select>
            )}
          </label>

          <label className="tts-endpoint__field">
            <span>{t('voice.endpoints.baseUrl')}</span>
            <input
              value={fieldValue(selected, 'baseUrl')}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
              onChange={(event) => changeDraft(selected.id, 'baseUrl', event.target.value)}
              onBlur={(event) => saveField(selected, 'baseUrl', event.target.value.trim())}
            />
          </label>

          <div className="tts-endpoint__row">
            <label className="tts-endpoint__field">
              <span>{t('voice.endpoints.model')}</span>
              <input
                list={`tts-models-${selected.id}`}
                value={fieldValue(selected, 'model')}
                onChange={(event) => changeDraft(selected.id, 'model', event.target.value)}
                onBlur={(event) => saveField(selected, 'model', event.target.value.trim())}
              />
              <datalist id={`tts-models-${selected.id}`}>
                {selected.models.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </label>
            <label className="tts-endpoint__field">
              <span>{t('voice.endpoints.voice')}</span>
              <input
                list={`tts-voices-${selected.id}`}
                value={fieldValue(selected, 'voice')}
                onChange={(event) => changeDraft(selected.id, 'voice', event.target.value)}
                onBlur={(event) => saveField(selected, 'voice', event.target.value.trim())}
              />
              <datalist id={`tts-voices-${selected.id}`}>
                {selected.voices.map((voice) => (
                  <option key={voice} value={voice} />
                ))}
              </datalist>
            </label>
          </div>

          <label className="tts-endpoint__check">
            <input
              type="checkbox"
              checked={selected.needsKey}
              onChange={(event) => {
                const needsKey = event.target.checked
                void commit({ ttsEndpoints: endpoints.map((entry) => (entry.id === selected.id ? { ...entry, needsKey } : entry)) })
              }}
            />
            {t('voice.endpoints.needsKey')}
          </label>

          {selected.needsKey ? (
            <div className="tts-endpoint__keys">
              {credentialFields.map((field) => (
                <div className="tts-endpoint__key" key={field.key}>
                  <input
                    type="password"
                    value={keyDrafts[draftKey(selected.id, field.key)] ?? ''}
                    placeholder={stored.includes(field.key) ? t('voice.endpoints.keyStored') : field.placeholder}
                    aria-label={field.label}
                    onChange={(event) => setKeyDrafts((current) => ({ ...current, [draftKey(selected.id, field.key)]: event.target.value }))}
                  />
                  <span className="tts-endpoint__keyLabel">{field.label}</span>
                </div>
              ))}
              <button
                type="button"
                className="button"
                onClick={() => {
                  void saveKeys(selected)
                }}
              >
                {t('voice.endpoints.saveKey')}
              </button>
            </div>
          ) : null}
        </article>
      ) : null}

      <button type="button" className="button voice-settings__add" onClick={addEndpoint}>
        <Plus size={13} />
        {t('voice.endpoints.add')}
      </button>

      <div className="voice-settings__actions">
        <button
          type="button"
          className="button"
          disabled={previewing}
          onClick={() => {
            void preview()
          }}
        >
          {previewing ? <LoaderCircle size={13} className="spin" /> : <Play size={13} />}
          {previewing ? t('voice.previewing') : t('voice.preview')}
        </button>
        <small>{t('voice.previewHint')}</small>
      </div>
    </section>
  )
}