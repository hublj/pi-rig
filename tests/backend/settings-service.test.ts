import { THEME_MODES, LOCALE_PREFERENCES, INTERFACE_FONT_SCALES, PROJECT_SORT_MODES, CHECKOUT_STRATEGIES, INSPECTOR_TABS, MESSAGE_ENTER_ACTIONS, HARNESS_IDS, OMP_APPROVAL_MODES } from '../../src/types/api'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ session: { fromPartition: vi.fn(), defaultSession: {} } }))

import { SettingsService } from '../../electron/main/settings'
import { JsonStateStore } from '../../electron/main/store'

const dirs: string[] = []
function makeService(validateShell: (shell: unknown) => string = () => '/bin/zsh', onDidUpdate?: ConstructorParameters<typeof SettingsService>[3]) {
  const dir = mkdtempSync(join(tmpdir(), 'pirig-settings-'))
  dirs.push(dir)
  return new SettingsService(new JsonStateStore(join(dir, 'state.json')), validateShell, undefined, onDidUpdate)
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('SettingsService.update', () => {
  it('round-trips every accepted enum value through disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pirig-settings-enums-'))
    dirs.push(dir)
    const path = join(dir, 'state.json')
    const service = new SettingsService(new JsonStateStore(path), () => '/bin/zsh')
    const fields = {
      theme: THEME_MODES,
      locale: LOCALE_PREFERENCES,
      interfaceFontScale: INTERFACE_FONT_SCALES,
      projectSortMode: PROJECT_SORT_MODES,
      checkoutStrategy: CHECKOUT_STRATEGIES,
      defaultInspectorTab: INSPECTOR_TABS,
      messageEnterAction: MESSAGE_ENTER_ACTIONS,
      activeHarness: HARNESS_IDS,
      ompApprovalMode: OMP_APPROVAL_MODES
    }
    for (const [field, values] of Object.entries(fields)) {
      for (const value of values) {
        await service.update({ [field]: value })
        expect(new JsonStateStore(path).getSettings()).toMatchObject({ [field]: value })
      }
    }
  })

  it('validates the compaction token cap', async () => {
    const service = makeService()
    for (const compactTokenCap of [10_000, 20_000, 30_000]) {
      await expect(service.update({ compactTokenCap })).resolves.toMatchObject({ compactTokenCap })
    }
    await expect(service.update({ compactTokenCap: 15_000 })).rejects.toThrow('compactTokenCap')
  })

  it('applies every field of a full valid patch', async () => {
    const service = makeService()
    const next = await service.update({
      theme: 'dark',
      customSkinPath: '/opt/skin.jpg',
      locale: 'zh-CN',
      interfaceFontScale: 105,
      projectSortMode: 'alphabetical',
      sidebarOpen: false,
      inspectorOpen: true,
      showFileChangesPopup: false,
      checkoutStrategy: 'branch',
      keepRunningInBackground: true,
      launchAtLogin: true,
      terminalOpen: true,
      defaultInspectorTab: 'changes',
      browserHome: 'https://example.test/',
      browserAskForDownloads: false,
      terminalShell: '/bin/zsh',
      reduceMotion: true,
      showReasoningSummaries: false,
      showToolCalls: false,
      messageEnterAction: 'steer',
      runtimePaths: { omp: '/opt/omp', pi: '/opt/pi' },
      askUserEnabled: false,
      disabledProviders: ['openai', 'openai', 'google'],
      disabledModels: ['openai/gpt-5.6', 'openai/gpt-5.6'],
      ompDisabledProviders: ['anthropic', 'anthropic'],
      ompDisabledModels: ['anthropic/claude-sonnet-4'],
      piDisabledProviders: [],
      piDisabledModels: ['openai/gpt-5.6-codex'],
      lastSelectedModels: { omp: 'anthropic/claude-opus', pi: '' },
      activeHarness: 'omp',
      ompApprovalMode: 'always-ask',
    })
    expect(next).toMatchObject({
      theme: 'dark', locale: 'zh-CN', interfaceFontScale: 105, projectSortMode: 'alphabetical', sidebarOpen: false, inspectorOpen: true, showFileChangesPopup: false, checkoutStrategy: 'branch', keepRunningInBackground: true, launchAtLogin: true, terminalOpen: true,
      customSkinPath: '/opt/skin.jpg',
      defaultInspectorTab: 'changes', browserHome: 'https://example.test/',
      browserAskForDownloads: false, terminalShell: '/bin/zsh', reduceMotion: true,
      showReasoningSummaries: false, showToolCalls: false, messageEnterAction: 'steer',
      runtimePaths: { omp: '/opt/omp', pi: '/opt/pi' },
      askUserEnabled: false, disabledProviders: ['openai', 'google'], disabledModels: ['openai/gpt-5.6'], ompDisabledProviders: ['anthropic'],
      ompDisabledModels: ['anthropic/claude-sonnet-4'], piDisabledModels: ['openai/gpt-5.6-codex'],
      lastSelectedModels: { omp: 'anthropic/claude-opus', pi: '' },
      activeHarness: 'omp', ompApprovalMode: 'always-ask',
    })
    expect(service.get()).toEqual(next)
  })

  it('accepts and persists every supported locale preference', async () => {
    const service = makeService()
    for (const locale of ['system', 'en', 'zh-CN', 'ja'] as const) {
      await expect(service.update({ locale })).resolves.toMatchObject({ locale })
      expect(service.get().locale).toBe(locale)
    }
  })

  it('leaves unrelated settings untouched on a partial patch', async () => {
    const service = makeService()
    const before = service.get()
    const next = await service.update({ theme: 'light' })
    expect(next.theme).toBe('light')
    expect(next.sidebarOpen).toBe(before.sidebarOpen)
    expect(next.terminalShell).toBe(before.terminalShell)
  })

  it('rejects unknown keys, invalid enums, and malformed values without persisting', async () => {
    const service = makeService()
    const before = service.get()
    await expect(service.update({ nope: true })).rejects.toThrow(/not supported/)
    await expect(service.update('dark')).rejects.toThrow(/must be an object/)
    await expect(service.update({ theme: 'solarized' })).rejects.toThrow(/Invalid theme/)
    await expect(service.update({ customSkinPath: 'relative.jpg' })).rejects.toThrow(/must be absolute/)
    await expect(service.update({ locale: 'fr' })).rejects.toThrow(/Invalid locale/)
    await expect(service.update({ interfaceFontScale: 111 })).rejects.toThrow(/Invalid interface font scale/)
    await expect(service.update({ surfaceOpacity: 101 })).rejects.toThrow(/surfaceOpacity must be an integer from 0 to 100/)
    await expect(service.update({ surfaceOpacity: 37.5 })).rejects.toThrow(/surfaceOpacity must be an integer from 0 to 100/)
    await expect(service.update({ projectSortMode: 'invalid' })).rejects.toThrow(/Invalid project sort mode/)
    await expect(service.update({ defaultInspectorTab: 'tools' })).rejects.toThrow(/Invalid inspector tab/)
    await expect(service.update({ checkoutStrategy: 'folders' })).rejects.toThrow(/Invalid checkout strategy/)
    await expect(service.update({ messageEnterAction: 'send' })).rejects.toThrow(/Invalid message Enter action/)
    await expect(service.update({ runtimePaths: { omp: 'relative/omp', pi: '' } })).rejects.toThrow(/must be absolute/)
    await expect(service.update({ runtimePaths: { omp: '', pi: '', extra: '/tmp/evil' } })).rejects.toThrow(/not supported/)
    await expect(service.update({ sidebarOpen: 'yes' })).rejects.toThrow(/must be a boolean/)
    await expect(service.update({ keepRunningInBackground: 'yes' })).rejects.toThrow(/must be a boolean/)
    await expect(service.update({ launchAtLogin: 1 })).rejects.toThrow(/must be a boolean/)
    await expect(service.update({ askUserEnabled: 'yes' })).rejects.toThrow(/must be a boolean/)
    await expect(service.update({ browserHome: 'javascript:alert(1)' })).rejects.toThrow(/scheme/)
    await expect(service.update({ disabledProviders: ['../evil'] })).rejects.toThrow(/provider ID/)
    await expect(service.update({ disabledProviders: Array.from({ length: 257 }, () => 'p') })).rejects.toThrow(/bounded/)
    await expect(service.update({ disabledModels: ['../evil'] })).rejects.toThrow(/model key/)
    await expect(service.update({ disabledModels: Array.from({ length: 5_001 }, () => 'openai/gpt') })).rejects.toThrow(/bounded/)
    await expect(service.update({ ompDisabledProviders: ['../evil'] })).rejects.toThrow(/provider ID/)
    await expect(service.update({ ompDisabledProviders: Array.from({ length: 257 }, () => 'p') })).rejects.toThrow(/bounded/)
    await expect(service.update({ ompDisabledModels: ['missing-slash'] })).rejects.toThrow(/model key/)
    await expect(service.update({ piDisabledProviders: ['../evil'] })).rejects.toThrow(/provider ID/)
    await expect(service.update({ piDisabledProviders: Array.from({ length: 257 }, () => 'p') })).rejects.toThrow(/bounded/)
    await expect(service.update({ piDisabledModels: ['provider/model with spaces'] })).rejects.toThrow(/model key/)
    await expect(service.update({ lastSelectedModels: { omp: 'missing-slash', pi: '' } })).rejects.toThrow(/model key/)
    await expect(service.update({ lastSelectedModels: { omp: '', pi: '', hostile: 'openai/gpt' } })).rejects.toThrow(/not supported/)
    await expect(service.update({ modelRouting: { omp: { main: 'missing-slash', subsession: '', subagent: '' }, pi: { main: '', subsession: '', subagent: '' } } })).rejects.toThrow(/model key/)
    await expect(service.update({ modelRouting: { omp: { main: '', subsession: '', subagent: '' }, pi: { main: '', subsession: '', subagent: '', extra: 'openai/gpt' } } })).rejects.toThrow(/not supported/)
    await expect(service.update({ activeHarness: 'codex' })).rejects.toThrow(/Invalid harness/)
    await expect(service.update({ ompApprovalMode: 'sudo' })).rejects.toThrow(/Invalid OMP approval mode/)
    expect(service.get()).toEqual(before)
  })

  it('accepts project sort modes', async () => {
    const service = makeService()
    await expect(service.update({ projectSortMode: 'alphabetical' })).resolves.toMatchObject({ projectSortMode: 'alphabetical' })
  })

  it('accepts a model route per harness and keeps blank targets automatic', async () => {
    const service = makeService()
    const modelRouting = {
      omp: { main: 'openai/gpt-5.6-luna', subsession: 'openai/gpt-5.6-luna', subagent: '' },
      pi: { main: '', subsession: '', subagent: 'openai/gpt-5.6-luna' },
    }
    await expect(service.update({ modelRouting })).resolves.toMatchObject({ modelRouting })
  })

  it('accepts disabled-provider lists up to the provider catalog cap for every harness', async () => {
    const service = makeService()
    const ids = Array.from({ length: 256 }, (_, index) => `p${index}`)
    for (const key of ['disabledProviders', 'ompDisabledProviders', 'piDisabledProviders'] as const) {
      await expect(service.update({ [key]: ids.slice(0, 129) })).resolves.toMatchObject({ [key]: ids.slice(0, 129) })
      await expect(service.update({ [key]: ids })).resolves.toMatchObject({ [key]: ids })
    }
  })

  it('accepts the pi harness and dedupes piDisabledProviders', async () => {
    const service = makeService()
    const next = await service.update({ activeHarness: 'pi', piDisabledProviders: ['openai', 'openai', 'anthropic'] })
    expect(next.activeHarness).toBe('pi')
    expect(next.piDisabledProviders).toEqual(['openai', 'anthropic'])
  })

  it('routes terminalShell through the injected shell validator', async () => {
    const validateShell = vi.fn(() => '/bin/bash')
    const service = makeService(validateShell)
    const next = await service.update({ terminalShell: '/bin/bash' })
    expect(validateShell).toHaveBeenCalledWith('/bin/bash')
    expect(next.terminalShell).toBe('/bin/bash')
    validateShell.mockImplementation(() => { throw new TypeError('shell is not allowed') })
    await expect(service.update({ terminalShell: '/tmp/evil' })).rejects.toThrow(/not allowed/)
  })

  it('reports the persisted previous and next settings to lifecycle integrations', async () => {
    const onDidUpdate = vi.fn()
    const service = makeService(undefined, onDidUpdate)
    const before = service.get()
    const next = await service.update({ keepRunningInBackground: true })
    expect(onDidUpdate).toHaveBeenCalledWith(before, next)
    expect(next.keepRunningInBackground).toBe(true)
  })

  it('preserves unrelated settings after a refused login item', async () => {
    const service = makeService(undefined, () => { throw new Error('login item refused') })
    await expect(service.update({ launchAtLogin: true, keepRunningInBackground: true, locale: 'ja' })).rejects.toThrow('login item refused')
    expect(service.get()).toMatchObject({ launchAtLogin: false, keepRunningInBackground: true, locale: 'ja' })
  })

  it('serializes lifecycle failures before accepting a newer login-item request', async () => {
    let rejectFirst: (reason: Error) => void = () => undefined
    let enteredFirst: () => void = () => undefined
    const entered = new Promise<void>((resolve) => { enteredFirst = resolve })
    const failed = new Promise<void>((_, reject) => { rejectFirst = reject })
    const onDidUpdate = vi.fn().mockImplementationOnce(() => { enteredFirst(); return failed }).mockResolvedValue(undefined)
    const service = makeService(undefined, onDidUpdate)
    const first = service.update({ launchAtLogin: true })
    const firstFailure = expect(first).rejects.toThrow('first login item refused')
    await entered
    const second = service.update({ launchAtLogin: true, theme: 'dark' })
    expect(onDidUpdate).toHaveBeenCalledTimes(1)
    rejectFirst(new Error('first login item refused'))
    await firstFailure
    await expect(second).resolves.toMatchObject({ launchAtLogin: true, theme: 'dark' })
    expect(service.get()).toMatchObject({ launchAtLogin: true, theme: 'dark' })
    expect(onDidUpdate).toHaveBeenCalledTimes(2)
  })

  it('reverts the saved patch when a lifecycle integration rejects it', async () => {
    const onDidUpdate = vi.fn(() => { throw new Error('macOS needs your approval') })
    const service = makeService(undefined, onDidUpdate)

    await expect(service.update({ launchAtLogin: true })).rejects.toThrow(/approval/)
    expect(onDidUpdate).toHaveBeenCalledOnce()
    expect(service.get().launchAtLogin).toBe(false)
  })
})


it('keeps the existing two-minute questionnaire timeout and validates custom visible time', async () => {
  const service = makeService()
  expect(service.get().askUserTimeoutMs).toBe(120_000)
  expect((await service.update({ askUserTimeoutMs: 0 })).askUserTimeoutMs).toBe(0)
  expect((await service.update({ askUserTimeoutMs: 300_000 })).askUserTimeoutMs).toBe(300_000)
  for (const invalid of [-1, 1.5, '120000', 1_800_001]) {
    await expect(service.update({ askUserTimeoutMs: invalid })).rejects.toThrow()
  }
})

it('validates image endpoints and the chosen image target together', async () => {
  const service = makeService()
  const endpoint = { id: 'sensenova', label: '日日新', protocol: 'openai-images' as const, baseUrl: 'https://token.sensenova.cn/v1', models: ['sensenova-u1-fast'] }
  await expect(service.update({ mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' } })).rejects.toThrow(/not configured/)
  await service.update({ mediaEndpoints: [endpoint] })
  await expect(service.update({ mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' } })).resolves.toMatchObject({ mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' } })
  await expect(service.update({ mediaImage: { endpointId: 'sensenova', model: 'gpt-image-1' } })).rejects.toThrow(/not offered/)
  await expect(service.update({ mediaEndpoints: [{ ...endpoint, id: 'Bad Id' }] })).rejects.toThrow(/lowercase slug/)
  await expect(service.update({ mediaEndpoints: [{ ...endpoint, protocol: 'midjourney' }] })).rejects.toThrow(/protocol/)
  // Custom templates are added before their URL is known; they must save and stay visible.
  const custom = [
    { id: 'custom-openai', label: '自定义 · OpenAI 兼容', protocol: 'openai-images' as const, baseUrl: '', models: [] },
    { id: 'custom-gemini', label: '自定义 · Gemini 原生', protocol: 'gemini' as const, baseUrl: '', models: [] },
  ]
  await expect(service.update({ mediaEndpoints: [endpoint, ...custom] })).resolves.toMatchObject({ mediaEndpoints: [endpoint, ...custom] })
  await expect(service.update({ mediaEndpoints: [{ ...endpoint, baseUrl: 'not a url' }] })).rejects.toThrow(/URL/)
})
