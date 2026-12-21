import { describe, expect, it, vi } from 'vitest'
import { bindRuntimeCapabilities, builtInCapabilities, extensionHarnessRuntimeEnvironment } from '../../electron/main/capability-runtime'

function fixture() {
  const bridge = (tokenKey: string, token: string) => ({
    environmentFor: vi.fn(() => ({ [tokenKey]: token })),
    revoke: vi.fn(() => true),
  })
  return {
    settings: { browserEnabled: true, askUserEnabled: true, computerUseEnabled: true, ompSubagentsEnabled: true, ompSubagentMinimalPrompt: false, mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' }, compactKeepTurns: 2, compactTokenCap: 10_000 },
    scheduleBridge: bridge('PIRIG_SCHEDULE_TOKEN', 'schedule'),
    browserBridge: bridge('PIRIG_BROWSER_TOKEN', 'browser'),
    collaborationBridge: bridge('PIRIG_COLLABORATION_TOKEN', 'collaboration'),
    shellJobs: bridge('PIRIG_SHELL_JOB_TOKEN', 'shell-jobs'),
    mediaBridge: { environmentFor: vi.fn(() => ({ PIRIG_MEDIA_TOKEN: 'media', PIRIG_MEDIA_URL: 'http://127.0.0.1:9/v1/call' })), revoke: vi.fn(() => true) },
    extensionPaths: { schedule: '/schedule.ts', browser: '/browser.ts', askUser: '/ask.ts', subagentGuard: '/subagent-guard.ts', subagentRoute: '/subagent-route.ts', subagentPrompt: '/subagent-prompt.ts', image: '/image.ts', compaction: '/compaction.ts' },
    cuaDriver: { executable: vi.fn(() => '/cua') },
    computerUseSkillPath: '/computer-use/SKILL.md',
    piFastModeExtensionPath: '/pi-fast.ts',
    contextPrefixExtensionPath: '/context-prefix.ts',
    subagentGuardExtensionPath: '/subagent-guard.ts',
    subagentRouteExtensionPath: '/subagent-route.ts',
    ompSubagentModel: 'openai/gpt-5.6-luna',
  }
}

describe('extension harness capability construction', () => {
  it('binds every broker to the same discovered session and runtime', () => {
    const bridges = { scheduleBridge: { bindSession: vi.fn() }, browserBridge: { bindSession: vi.fn() }, collaborationBridge: { bindSession: vi.fn() }, mediaBridge: { bindSession: vi.fn() }, shellJobs: { bindSession: vi.fn() } }
    bindRuntimeCapabilities({ PIRIG_SCHEDULE_TOKEN: 'schedule', PIRIG_BROWSER_TOKEN: 'browser', PIRIG_COLLABORATION_TOKEN: 'collaboration', PIRIG_MEDIA_TOKEN: 'media', PIRIG_SHELL_JOB_TOKEN: 'shell-jobs' }, { runtimeId: 'runtime', harness: 'omp', cwd: '/work', isStreaming: false, sessionFile: '/session' }, bridges)
    expect(bridges.scheduleBridge.bindSession).toHaveBeenCalledWith('schedule', '/session', 'runtime')
    expect(bridges.browserBridge.bindSession).toHaveBeenCalledWith('browser', '/session', 'runtime')
    expect(bridges.collaborationBridge.bindSession).toHaveBeenCalledWith('collaboration', '/session', 'runtime')
    expect(bridges.mediaBridge.bindSession).toHaveBeenCalledWith('media', '/session', 'runtime')
    expect(bridges.shellJobs.bindSession).toHaveBeenCalledWith('shell-jobs', '/session', 'runtime')
  })

  it.each(['omp', 'pi'] as const)('cleans every earlier claim when %s collaboration construction fails', (harness) => {
    const deps = fixture()
    deps.collaborationBridge.environmentFor.mockImplementation(() => { throw new Error('Cannot mint collaboration') })
    expect(() => extensionHarnessRuntimeEnvironment({ cwd: '/work', interactive: true }, { ...deps, harness })).toThrow('Cannot mint collaboration')
    expect(deps.scheduleBridge.revoke).toHaveBeenCalledWith('schedule')
    expect(deps.browserBridge.revoke).toHaveBeenCalledWith('browser')
    expect(deps.collaborationBridge.revoke).not.toHaveBeenCalled()
  })

  it.each(['omp', 'pi'] as const)('retains successful %s claims and reads the enabled driver once', (harness) => {
    const deps = fixture()
    const environment = extensionHarnessRuntimeEnvironment({ cwd: '/work', interactive: true }, { ...deps, harness })
    expect(environment).toMatchObject({ PIRIG_SCHEDULE_TOKEN: 'schedule', PIRIG_BROWSER_TOKEN: 'browser', PIRIG_COLLABORATION_TOKEN: 'collaboration', PIRIG_MEDIA_TOKEN: 'media', PIRIG_SHELL_JOB_TOKEN: 'shell-jobs', PIRIG_CUA_DRIVER_PATH: '/cua', PIRIG_COMPUTER_USE_SKILL_PATH: deps.computerUseSkillPath })
    expect(environment.PIRIG_MEDIA_EXTENSION_PATH).toBe('/image.ts')
    expect(environment.PIRIG_COMPACTION_EXTENSION_PATH).toBe('/compaction.ts')
    expect(environment.PIRIG_COMPACT_KEEP_TURNS).toBe('2')
    expect(environment.PIRIG_COMPACT_TOKEN_CAP).toBe('10000')
    expect(environment.PIRIG_PI_FAST_MODE_EXTENSION_PATH).toBe(harness === 'pi' ? '/pi-fast.ts' : undefined)
    expect(environment.PIRIG_OMP_SUBAGENTS_ENABLED).toBe(harness === 'omp' ? '1' : undefined)
    expect(environment.PIRIG_OMP_SUBAGENT_MODEL).toBe(harness === 'omp' ? 'openai/gpt-5.6-luna' : undefined)
    expect(environment.PIRIG_SUBAGENT_GUARD_EXTENSION_PATH).toBe(harness === 'omp' ? '/subagent-guard.ts' : undefined)
    expect(environment.PIRIG_SUBAGENT_ROUTE_EXTENSION_PATH).toBe(harness === 'omp' ? '/subagent-route.ts' : undefined)
    expect(deps.cuaDriver.executable).toHaveBeenCalledTimes(1)
    for (const bridge of [deps.scheduleBridge, deps.browserBridge, deps.collaborationBridge, deps.mediaBridge, deps.shellJobs]) expect(bridge.revoke).not.toHaveBeenCalled()
  })

  it('leaves the image tool out entirely when no image model is chosen', () => {
    const deps = fixture()
    deps.settings.mediaImage = { endpointId: '', model: '' }
    const environment = extensionHarnessRuntimeEnvironment({ cwd: '/work', interactive: true }, { ...deps, harness: 'omp' })
    expect(environment.PIRIG_MEDIA_TOKEN).toBeUndefined()
    expect(environment.PIRIG_MEDIA_EXTENSION_PATH).toBeUndefined()
    expect(deps.mediaBridge.environmentFor).not.toHaveBeenCalled()
  })

  it('attempts all earlier revocations even if one cleanup throws', () => {
    const deps = fixture()
    deps.collaborationBridge.environmentFor.mockImplementation(() => { throw new Error('Original error') })
    deps.scheduleBridge.revoke.mockImplementation(() => { throw new Error('Cleanup failed') })
    expect(() => extensionHarnessRuntimeEnvironment({ cwd: '/work', interactive: true }, { ...deps, harness: 'omp' })).toThrow('Original error')
    expect(deps.browserBridge.revoke).toHaveBeenCalledWith('browser')
  })
})

describe('built-in capability catalog', () => {
  const paths = { scheduleSkill: '/skills/schedule', scheduleExtension: '/schedule.ts', browserSkill: '/skills/browser', browserExtension: '/browser.ts', askUserExtension: '/ask.ts', computerUseSkill: '/skills/computer-use' }

  it.each(['omp', 'omp', 'pi'] as const)('keeps %s capability paths and toggle effects consistent', (harness) => {
    const records = builtInCapabilities(harness, { paths, settings: { browserEnabled: false, askUserEnabled: false, computerUseEnabled: false } })
    expect(records.map((record) => record.id)).toEqual(['omp-work-schedules', 'omp-work-browser', 'pirig-ask-user', 'pirig-computer-use'])
    const browser = records.find((record) => record.name === 'Browser')
    expect(browser).toMatchObject({ kind: 'extension', path: paths.browserExtension, enabled: false, description: expect.stringContaining('terminal_read') })
    expect(records.find((record) => record.id === 'pirig-ask-user')).toMatchObject({ path: paths.askUserExtension, enabled: false })
    expect(records.find((record) => record.id === 'pirig-computer-use')).toMatchObject({ path: paths.computerUseSkill, enabled: false, availability: undefined })
    expect(records[0]).toMatchObject({ path: paths.scheduleExtension, enabled: true })
  })

  it('shows unavailable driver guidance only for an enabled Computer Use capability', () => {
    const options = { paths, settings: { browserEnabled: true, askUserEnabled: true, computerUseEnabled: true }, driverStatus: { available: false, path: null, version: null, detail: 'Install driver', installUrl: 'https://cua.ai/install' } }
    expect(builtInCapabilities('omp', options).find((record) => record.id === 'pirig-computer-use')?.availability).toEqual({ available: false, detail: 'Install driver', actionUrl: 'https://cua.ai/install' })
    expect(builtInCapabilities('omp', { ...options, settings: { ...options.settings, computerUseEnabled: false } }).find((record) => record.id === 'pirig-computer-use')?.availability).toBeUndefined()
  })
})
