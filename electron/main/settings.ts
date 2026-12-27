import { isAbsolute } from 'node:path'
import { session } from 'electron'
import { BUILTIN_TTS_ENDPOINTS } from '../../src/lib/default-settings'
import {
  type AppSettings,
  BROWSER_PARTITION,
  CHECKOUT_STRATEGIES,
  CHILD_CARD_SHAPES,
  COMPACT_TOKEN_CAP_OPTIONS,
  HARNESS_IDS,
  INSPECTOR_TABS,
  INTERFACE_FONT_SCALES,
  LOCALE_PREFERENCES,
  MEDIA_PROTOCOLS,
  MESSAGE_ENTER_ACTIONS,
  type MediaEndpoint,
  MODEL_ROUTE_FIELDS,
  OMP_APPROVAL_MODES,
  PI_SUBAGENT_MODES,
  PROJECT_SORT_MODES,
  THEME_MODES,
  TTS_ENGINES,
  TTS_PITCH_RANGE,
  TTS_PROTOCOLS,
  TTS_RATE_RANGE,
  type TtsEndpoint,
} from '../../src/types/api'
import { createKeyedMutex } from './lib/async'
import { MAX_CATALOG_PROVIDERS } from './model-catalog'
import type { JsonStateStore } from './store'
import { isModelKey, isOneOf, isProviderId, isRecord, rejectUnknownKeys, requireBoolean, requireInteger, requireString, requireWebUrl } from './validation'

export class SettingsService {
  private readonly updates = createKeyedMutex<'settings'>()
  constructor(
    private readonly store: JsonStateStore,
    private readonly validateShell: (shell: unknown) => string,
    private readonly cancelBrowserDownloads: () => void = () => undefined,
    private readonly onDidUpdate: (previous: AppSettings, next: AppSettings) => void | Promise<void> = () => undefined,
  ) {}

  get(): AppSettings {
    return this.store.getSettings()
  }

  async update(raw: unknown): Promise<AppSettings> {
    if (!isRecord(raw)) throw new TypeError('settings patch must be an object')
    // One validator per AppSettings field, compiler-enforced: adding a field
    // without a validator (or vice versa) is a type error, so a patch can
    // never be silently rejected or silently dropped.
    // A patch may add an endpoint and select it in the same write (the settings
    // page does exactly that), so the tts check below has to see the incoming
    // list instead of only what is already stored.
    const patchedEndpoints = raw.ttsEndpoints === undefined ? undefined : this.ttsEndpoints(raw.ttsEndpoints)
    const validators: { [K in keyof AppSettings]: (value: unknown) => AppSettings[K] } = {
      theme: (value) => {
        if (!isOneOf(THEME_MODES, value)) throw new TypeError('Invalid theme')
        return value
      },
      customSkinPath: (value) => {
        const path = requireString(value, 'customSkinPath', { max: 4_096, trim: true })
        if (path && !isAbsolute(path)) throw new TypeError('customSkinPath must be absolute')
        return path
      },
      locale: (value) => {
        // Derived from the same tuple the renderer's language picker is built
        // from: a locale the picker can offer can never be rejected here.
        if (!isOneOf(LOCALE_PREFERENCES, value)) throw new TypeError('Invalid locale')
        return value
      },
      interfaceFontScale: (value) => {
        if (!isOneOf(INTERFACE_FONT_SCALES, value)) throw new TypeError('Invalid interface font scale')
        return value
      },
      surfaceOpacity: (value) => requireInteger(value, 'surfaceOpacity', 0, 100),
      projectSortMode: (value) => {
        if (!isOneOf(PROJECT_SORT_MODES, value)) throw new TypeError('Invalid project sort mode')
        return value
      },
      sidebarOpen: (value) => requireBoolean(value, 'sidebarOpen'),
      inspectorOpen: (value) => requireBoolean(value, 'inspectorOpen'),
      showFileChangesPopup: (value) => requireBoolean(value, 'showFileChangesPopup'),
      turnNotifications: (value) => requireBoolean(value, 'turnNotifications'),
      checkoutStrategy: (value) => {
        if (!isOneOf(CHECKOUT_STRATEGIES, value)) throw new TypeError('Invalid checkout strategy')
        return value
      },
      keepRunningInBackground: (value) => requireBoolean(value, 'keepRunningInBackground'),
      launchAtLogin: (value) => requireBoolean(value, 'launchAtLogin'),
      terminalOpen: (value) => requireBoolean(value, 'terminalOpen'),
      browserAskForDownloads: (value) => requireBoolean(value, 'browserAskForDownloads'),
      reduceMotion: (value) => requireBoolean(value, 'reduceMotion'),
      showReasoningSummaries: (value) => requireBoolean(value, 'showReasoningSummaries'),
      showToolCalls: (value) => requireBoolean(value, 'showToolCalls'),
      askUserEnabled: (value) => requireBoolean(value, 'askUserEnabled'),
      askUserTimeoutMs: (value) => requireInteger(value, 'askUserTimeoutMs', 0, 1_800_000),
      browserEnabled: (value) => requireBoolean(value, 'browserEnabled'),
      computerUseEnabled: (value) => requireBoolean(value, 'computerUseEnabled'),
      defaultInspectorTab: (value) => {
        if (!isOneOf(INSPECTOR_TABS, value)) throw new TypeError('Invalid inspector tab')
        return value
      },
      messageEnterAction: (value) => {
        if (!isOneOf(MESSAGE_ENTER_ACTIONS, value)) throw new TypeError('Invalid message Enter action')
        return value
      },
      childCardShape: (value) => {
        if (!isOneOf(CHILD_CARD_SHAPES, value)) throw new TypeError('Invalid child card shape')
        return value
      },
      piSubagentMode: (value) => {
        if (!isOneOf(PI_SUBAGENT_MODES, value)) throw new TypeError('Invalid Pi subagent mode')
        return value
      },
      ompSubagentsEnabled: (value) => requireBoolean(value, 'ompSubagentsEnabled'),
      ompSubagentMinimalPrompt: (value) => requireBoolean(value, 'ompSubagentMinimalPrompt'),
      ompSubagentPrompt: (value) => {
        // Blank is legal: it means "fall back to the built-in text", and the
        // extension already treats an empty file that way.
        if (typeof value !== 'string') throw new TypeError('Invalid ompSubagentPrompt')
        if (value.length > 20_000) throw new TypeError('ompSubagentPrompt is too long')
        return value
      },
      runtimePaths: (value) => {
        if (!isRecord(value)) throw new TypeError('runtimePaths must be an object')
        rejectUnknownKeys(value, HARNESS_IDS, 'runtimePaths')
        const paths = {} as AppSettings['runtimePaths']
        for (const harness of HARNESS_IDS) {
          const path = requireString(value[harness], `runtimePaths.${harness}`, { max: 4_096 })
          if (path && !isAbsolute(path)) throw new TypeError(`runtimePaths.${harness} must be absolute`)
          paths[harness] = path
        }
        return paths
      },
      browserHome: (value) => requireWebUrl(value),
      terminalShell: (value) => this.validateShell(value),
      agentShellPath: (value) => {
        const path = requireString(value, 'agentShellPath', { max: 4_096, trim: true })
        if (path && !isAbsolute(path)) throw new TypeError('agentShellPath must be absolute')
        return path
      },
      activeHarness: (value) => {
        if (!isOneOf(HARNESS_IDS, value)) throw new TypeError('Invalid harness')
        return value
      },
      ompApprovalMode: (value) => {
        if (!isOneOf(OMP_APPROVAL_MODES, value)) throw new TypeError('Invalid OMP approval mode')
        return value
      },
      residentSessions: (value) => {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 8) throw new TypeError('residentSessions must be an integer between 0 and 8')
        return value
      },
      releaseInactiveHarness: (value) => {
        if (typeof value !== 'boolean') throw new TypeError('releaseInactiveHarness must be a boolean')
        return value
      },
      prewarmRuntimes: (value) => {
        if (typeof value !== 'boolean') throw new TypeError('prewarmRuntimes must be a boolean')
        return value
      },
      warmedHarnesses: (value) => {
        if (!Array.isArray(value)) throw new TypeError('warmedHarnesses must be an array')
        const harnesses: AppSettings['warmedHarnesses'] = []
        for (const entry of value) {
          if (!isOneOf(HARNESS_IDS, entry)) throw new TypeError('Invalid harness in warmedHarnesses')
          if (!harnesses.includes(entry)) harnesses.push(entry)
        }
        return harnesses
      },
      compactThreshold: (value) => {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 95) throw new TypeError('compactThreshold must be an integer between 0 and 95')
        return value
      },
      compactKeepTurns: (value) => {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10) throw new TypeError('compactKeepTurns must be an integer between 0 and 10')
        return value
      },
      compactTokenCap: (value) => {
        if (!isOneOf(COMPACT_TOKEN_CAP_OPTIONS, value)) throw new TypeError('compactTokenCap must be 10000, 20000 or 30000')
        return value
      },
      disabledProviders: (value) => this.disabledProviders(value, 'disabledProviders'),
      disabledModels: (value) => this.disabledModels(value, 'disabledModels'),
      ompDisabledProviders: (value) => this.disabledProviders(value, 'ompDisabledProviders'),
      ompDisabledModels: (value) => this.disabledModels(value, 'ompDisabledModels'),
      piDisabledProviders: (value) => this.disabledProviders(value, 'piDisabledProviders'),
      piDisabledModels: (value) => this.disabledModels(value, 'piDisabledModels'),
      lastSelectedModels: (value) => {
        if (!isRecord(value)) throw new TypeError('lastSelectedModels must be an object')
        rejectUnknownKeys(value, HARNESS_IDS, 'lastSelectedModels')
        const models = {} as AppSettings['lastSelectedModels']
        for (const harness of HARNESS_IDS) {
          const model = requireString(value[harness], `lastSelectedModels.${harness}`, { max: 385, trim: true })
          if (model && !isModelKey(model)) throw new TypeError(`lastSelectedModels.${harness} is not a valid model key`)
          models[harness] = model
        }
        return models
      },
      modelRouting: (value) => {
        if (!isRecord(value)) throw new TypeError('modelRouting must be an object')
        rejectUnknownKeys(value, HARNESS_IDS, 'modelRouting')
        const routing = {} as AppSettings['modelRouting']
        for (const harness of HARNESS_IDS) {
          const entry = value[harness]
          if (!isRecord(entry)) throw new TypeError(`modelRouting.${harness} must be an object`)
          rejectUnknownKeys(entry, MODEL_ROUTE_FIELDS, `modelRouting.${harness}`)
          const routes = {} as AppSettings['modelRouting'][typeof harness]
          for (const field of MODEL_ROUTE_FIELDS) {
            const model = requireString(entry[field], `modelRouting.${harness}.${field}`, { max: 385, trim: true })
            if (model && !isModelKey(model)) throw new TypeError(`modelRouting.${harness}.${field} is not a valid model key`)
            routes[field] = model
          }
          routing[harness] = routes
        }
        return routing
      },
      mediaEndpoints: (value) => this.mediaEndpoints(value),
      mediaImage: (value) => {
        if (!isRecord(value)) throw new TypeError('mediaImage must be an object')
        rejectUnknownKeys(value, ['endpointId', 'model'], 'mediaImage')
        const endpointId = requireString(value.endpointId, 'mediaImage.endpointId', { max: 40, trim: true })
        const model = requireString(value.model, 'mediaImage.model', { max: 120, trim: true })
        if (!endpointId) {
          if (model) throw new TypeError('mediaImage.model needs an endpoint')
          return { endpointId: '', model: '' }
        }
        const endpoint = this.get().mediaEndpoints.find((entry) => entry.id === endpointId)
        if (!endpoint) throw new TypeError(`mediaImage.endpointId ${endpointId} is not configured`)
        if (!model) throw new TypeError('mediaImage.model is required')
        if (!endpoint.models.includes(model)) throw new TypeError(`mediaImage.model ${model} is not offered by ${endpoint.label}`)
        return { endpointId, model }
      },
      tts: (value) => {
        if (!isRecord(value)) throw new TypeError('tts must be an object')
        rejectUnknownKeys(value, ['autoRead', 'engine', 'edgeVoice', 'rate', 'pitch', 'endpointId'], 'tts')
        if (typeof value.autoRead !== 'boolean') throw new TypeError('tts.autoRead must be a boolean')
        if (!isOneOf(TTS_ENGINES, value.engine)) throw new TypeError('tts.engine is not supported')
        const edgeVoice = requireString(value.edgeVoice, 'tts.edgeVoice', { min: 1, max: 120, trim: true })
        const rate = requireInteger(value.rate, 'tts.rate', TTS_RATE_RANGE.min, TTS_RATE_RANGE.max)
        const pitch = requireInteger(value.pitch, 'tts.pitch', TTS_PITCH_RANGE.min, TTS_PITCH_RANGE.max)
        const endpointId = requireString(value.endpointId, 'tts.endpointId', { max: 40, trim: true })
        const known = patchedEndpoints ?? this.get().ttsEndpoints
        if (endpointId && !known.some((entry) => entry.id === endpointId)) {
          throw new TypeError(`tts.endpointId ${endpointId} is not configured`)
        }
        return { autoRead: value.autoRead, engine: value.engine, edgeVoice, rate, pitch, endpointId }
      },
      ttsEndpoints: (value) => patchedEndpoints ?? this.ttsEndpoints(value),
    }
    const keys = Object.keys(validators) as Array<keyof AppSettings>
    rejectUnknownKeys(raw, keys, 'settings patch')
    const patch: Partial<AppSettings> = {}
    const applyField = <K extends keyof AppSettings>(key: K): void => {
      if (raw[key] !== undefined) patch[key] = validators[key](raw[key])
    }
    for (const key of keys) applyField(key)
    return this.updates.run('settings', async () => {
      let previous: AppSettings | undefined
      const next = await this.store.update((state) => {
        previous = structuredClone(state.settings)
        Object.assign(state.settings, patch)
        return state.settings
      })
      try {
        await this.onDidUpdate(previous!, next)
      } catch (error) {
        // Tray and other settings have already applied; only the refused login-item change failed.
        if (patch.launchAtLogin !== undefined && previous!.launchAtLogin !== next.launchAtLogin) {
          await this.store.update((state) => {
            state.settings.launchAtLogin = previous!.launchAtLogin
          })
        }
        throw error
      }
      return next
    })
  }

  private disabledProviders(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || value.length > MAX_CATALOG_PROVIDERS) throw new TypeError(`${label} must be a bounded array`)
    return [
      ...new Set(
        value.map((entry, index) => {
          const id = requireString(entry, `${label}[${index}]`, { min: 1, max: 128, trim: true })
          if (!isProviderId(id)) throw new TypeError(`${label}[${index}] is not a valid provider ID`)
          return id
        }),
      ),
    ]
  }

  private disabledModels(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || value.length > 5_000) throw new TypeError(`${label} must be a bounded array`)
    return [
      ...new Set(
        value.map((entry, index) => {
          const key = requireString(entry, `${label}[${index}]`, { min: 3, max: 385, trim: true })
          if (!isModelKey(key)) throw new TypeError(`${label}[${index}] is not a valid model key`)
          return key
        }),
      ),
    ]
  }

  private mediaEndpoints(value: unknown): MediaEndpoint[] {
    if (!Array.isArray(value) || value.length > 12) throw new TypeError('mediaEndpoints must be a bounded array')
    const ids = new Set<string>()
    return value.map((entry, index) => {
      if (!isRecord(entry)) throw new TypeError(`mediaEndpoints[${index}] must be an object`)
      rejectUnknownKeys(entry, ['id', 'label', 'protocol', 'baseUrl', 'models'], `mediaEndpoints[${index}]`)
      const id = requireString(entry.id, `mediaEndpoints[${index}].id`, { min: 1, max: 40, trim: true })
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new TypeError(`mediaEndpoints[${index}].id must be a lowercase slug`)
      if (ids.has(id)) throw new TypeError(`mediaEndpoints[${index}].id ${id} is duplicated`)
      ids.add(id)
      if (!isOneOf(MEDIA_PROTOCOLS, entry.protocol)) throw new TypeError(`mediaEndpoints[${index}].protocol is not supported`)
      const label = requireString(entry.label, `mediaEndpoints[${index}].label`, { max: 60, trim: true }) || id
      // Blank is legal here: a custom template is added before its URL is known.
      const rawUrl = requireString(entry.baseUrl, `mediaEndpoints[${index}].baseUrl`, { max: 2_048, trim: true })
      const baseUrl = rawUrl ? requireWebUrl(rawUrl, { max: 2_048 }) : ''
      if (!Array.isArray(entry.models) || entry.models.length > 24) throw new TypeError(`mediaEndpoints[${index}].models must be a bounded array`)
      const models = [...new Set(entry.models.map((model, modelIndex) => requireString(model, `mediaEndpoints[${index}].models[${modelIndex}]`, { min: 1, max: 120, trim: true })))]
      return { id, label, protocol: entry.protocol, baseUrl, models }
    })
  }

  private ttsEndpoints(value: unknown): TtsEndpoint[] {
    if (!Array.isArray(value) || value.length > 16) throw new TypeError('ttsEndpoints must be a bounded array')
    const ids = new Set<string>()
    const endpoints = value.map((entry, index): TtsEndpoint => {
      if (!isRecord(entry)) throw new TypeError(`ttsEndpoints[${index}] must be an object`)
      rejectUnknownKeys(entry, ['id', 'label', 'protocol', 'baseUrl', 'voice', 'model', 'voices', 'models', 'needsKey', 'builtin'], `ttsEndpoints[${index}]`)
      const id = requireString(entry.id, `ttsEndpoints[${index}].id`, { min: 1, max: 40, trim: true })
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new TypeError(`ttsEndpoints[${index}].id must be a lowercase slug`)
      if (ids.has(id)) throw new TypeError(`ttsEndpoints[${index}].id ${id} is duplicated`)
      ids.add(id)
      if (!isOneOf(TTS_PROTOCOLS, entry.protocol)) throw new TypeError(`ttsEndpoints[${index}].protocol is not supported`)
      const label = requireString(entry.label, `ttsEndpoints[${index}].label`, { max: 60, trim: true }) || id
      // Blank is legal here: an endpoint is added before its URL is known.
      const rawUrl = requireString(entry.baseUrl, `ttsEndpoints[${index}].baseUrl`, { max: 2_048, trim: true })
      const baseUrl = rawUrl ? requireWebUrl(rawUrl, { max: 2_048 }) : ''
      const voice = requireString(entry.voice, `ttsEndpoints[${index}].voice`, { max: 120, trim: true })
      const model = requireString(entry.model, `ttsEndpoints[${index}].model`, { max: 120, trim: true })
      if (typeof entry.needsKey !== 'boolean') throw new TypeError(`ttsEndpoints[${index}].needsKey must be a boolean`)
      return {
        id,
        label,
        protocol: entry.protocol,
        baseUrl,
        voice,
        model,
        voices: suggestions(entry.voices, `ttsEndpoints[${index}].voices`, 40),
        models: suggestions(entry.models, `ttsEndpoints[${index}].models`, 20),
        needsKey: entry.needsKey,
        builtin: entry.builtin === true,
      }
    })
    // Presets are permanent: without them the page loses a provider it has no
    // way to bring back except by editing the state file by hand.
    for (const preset of BUILTIN_TTS_ENDPOINTS) {
      if (!endpoints.some((entry) => entry.id === preset.id)) {
        throw new TypeError(`ttsEndpoints must keep the built-in ${preset.id} endpoint`)
      }
    }
    return endpoints
  }

  async resetBrowserData(): Promise<boolean> {
    try {
      this.cancelBrowserDownloads()
      const browserSession = session.fromPartition(BROWSER_PARTITION)
      await Promise.all([
        browserSession.clearStorageData(),
        browserSession.clearCache(),
        browserSession.clearAuthCache(),
        session.defaultSession.clearStorageData(),
        session.defaultSession.clearCache(),
        session.defaultSession.clearAuthCache(),
      ])
      return true
    } catch (error) {
      console.warn('Browser data reset failed:', error instanceof Error ? error.message : error)
      return false
    }
  }
}

/** Bounded, de-duplicated suggestion list for a speech endpoint's boxes. */
function suggestions(value: unknown, label: string, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) throw new TypeError(`${label} must be a bounded array`)
  const list: string[] = []
  for (const entry of value) {
    const text = requireString(entry, label, { max: 120, trim: true })
    if (text && !list.includes(text)) list.push(text)
  }
  return list
}
