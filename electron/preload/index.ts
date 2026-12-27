import { contextBridge, ipcRenderer } from 'electron'
import type { AgentBrowserActivityEvent, AgentBrowserPointerEvent, AgentBrowserState, AppUpdateState, AgentEventEnvelope, PiRigApi, ProviderAuthEvent, ScheduleChangeEvent, SessionChangeEvent, TerminalDataEvent, TerminalExitEvent, TurnSessionOpenEvent } from '../../src/types/api'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  if (typeof callback !== 'function') throw new TypeError('callback must be a function')
  const listener = (_event: Electron.IpcRendererEvent, payload: unknown): void => {
    if (typeof payload === 'object' && payload !== null) callback(payload as T)
  }
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

function subscribeSignal(channel: string, callback: () => void): () => void {
  if (typeof callback !== 'function') throw new TypeError('callback must be a function')
  const listener = (): void => callback()
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args).catch((error: unknown) => {
    if (!(error instanceof Error)) throw error
    const match = /^Error invoking remote method '[^']+': (?:[A-Za-z_$][\w$]*): ([\s\S]*)$/.exec(error.message)
    if (!match) throw error
    console.error('Electron IPC invocation failed:', error)
    throw new Error(match[1])
  })
}

const api: PiRigApi = {
  app: {
    getMeta: () => invoke('app:get-meta'),
    refreshHarnesses: () => invoke('app:refresh-harnesses'),
    openExternal: (url) => invoke('app:open-external', url),
    openPath: (path) => invoke('app:open-path', path),
    revealPath: (path) => invoke('app:reveal-path', path),
    openLogFolder: () => invoke('app:open-log-folder'),
    popupMenu: (menu, x, y) => invoke('app:popup-menu', menu, x, y),
    setTitleBarTheme: (theme, tint) => invoke('app:set-title-bar-theme', theme, tint),
    onOpenSettings: (callback) => subscribeSignal('app:open-settings', callback),
    onHarnessesChanged: (callback) => subscribeSignal('app:harnesses-changed', callback),
  },
  updates: {
    getState: () => invoke('updates:get-state'),
    check: () => invoke('updates:check'),
    downloadAndInstall: () => invoke('updates:download-and-install'),
    onChanged: (callback) => subscribe<AppUpdateState>('updates:changed', callback),
  },
  notifications: {
    turnComplete: (input) => invoke('notifications:turn-complete', input),
    clear: () => invoke('notifications:clear'),
    acknowledge: (sessionFile) => invoke('notifications:acknowledge', sessionFile),
    onOpenSession: (callback) => subscribe<TurnSessionOpenEvent>('notifications:open-session', callback),
  },
  kernel: {
    health: (force) => invoke('kernel:health', force),
  },
  projects: {
    list: (harness) => invoke('projects:list', harness),
    listFiles: (root, harness, mode) => invoke('projects:list-files', root, harness, mode),
    listCheckouts: (projectId, harness) => invoke('projects:list-checkouts', projectId, harness),
    executeCheckout: (projectId, action, harness) => invoke('projects:execute-checkout', projectId, action, harness),
    add: (harness) => invoke('projects:add', harness),
    clone: (url, harness) => invoke('projects:clone', url, harness),
    grantInferred: (path, harness) => invoke('projects:grant-inferred', path, harness),
    remove: (id, harness) => invoke('projects:remove', id, harness),
    touch: (id, harness) => invoke('projects:touch', id, harness),
    setPinned: (id, pinned, harness) => invoke('projects:pin', id, pinned, harness),
    updateScripts: (id, scripts, harness) => invoke('projects:update-scripts', id, scripts, harness),
    markSetupStarted: (id, setup, harness) => invoke('projects:mark-setup-started', id, setup, harness),
    finishSetup: (id, setup, exitCode, harness) => invoke('projects:finish-setup', id, setup, exitCode, harness),
  },
  sessions: {
    list: (projectPath, includeArchived, harness, force) => invoke('sessions:list', projectPath, includeArchived, harness, force),
    read: (filePath) => invoke('sessions:read', filePath),
    followUp: (filePath, message, intent) => invoke('sessions:follow-up', filePath, message, intent),
    rename: (filePath, title) => invoke('sessions:rename', filePath, title),
    archive: (filePath, archived) => invoke('sessions:archive', filePath, archived),
    onChanged: (callback) => subscribe<SessionChangeEvent>('sessions:changed', callback),
  },
  subagents: {
    list: (parent, harness) => invoke('subagents:list', parent, harness),
    history: (parent, childId, options, harness) => invoke('subagents:history', parent, childId, options, harness),
    runningCounts: (parents) => invoke('subagents:running-counts', parents),
  },
  agent: {
    start: (options) => invoke('agent:start', options),
    command: (runtimeId, command) => invoke('agent:command', runtimeId, command),
    stop: (runtimeId) => invoke('agent:stop', runtimeId),
    cancelBackgroundTask: (runtimeId, toolCallId) => invoke('agent:cancel-background-task', runtimeId, toolCallId),
    list: () => invoke('agent:list'),
    onEvent: (callback) => subscribe<AgentEventEnvelope>('agent:event', callback),
  },
  providers: {
    catalog: (force, harness) => invoke('providers:catalog', force, harness),
    saveApiKey: (providerId, apiKey, harness) => invoke('providers:save-api-key', providerId, apiKey, harness),
    logout: (providerId, harness) => invoke('providers:logout', providerId, harness),
    setEnabled: (providerId, enabled, harness) => invoke('providers:set-enabled', providerId, enabled, harness),
    setDisabled: (providerIds, harness) => invoke('providers:set-disabled', providerIds, harness),
    setModelEnabled: (modelKey, enabled, harness) => invoke('providers:set-model-enabled', modelKey, enabled, harness),
    startOAuth: (providerId, harness) => invoke('providers:start-oauth', providerId, harness),
    respondOAuth: (flowId, promptId, value) => invoke('providers:respond-oauth', flowId, promptId, value),
    cancelOAuth: (flowId) => invoke('providers:cancel-oauth', flowId),
    onAuthEvent: (callback) => subscribe<ProviderAuthEvent>('providers:auth-event', callback),
    customList: (harness) => invoke('providers:custom:list', harness),
    customSave: (input, harness) => invoke('providers:custom:save', input, harness),
    customDelete: (providerId, harness) => invoke('providers:custom:delete', providerId, harness),
    customProbe: (request) => invoke('providers:custom:probe', request),
  },
  terminal: {
    create: (options) => invoke('terminal:create', options),
    bindSession: (terminalId, sessionPath) => invoke('terminal:bind-session', terminalId, sessionPath),
    input: (terminalId, data) => { ipcRenderer.send('terminal:input', terminalId, data) },
    resize: (terminalId, cols, rows) => { ipcRenderer.send('terminal:resize', terminalId, cols, rows) },
    setActiveContext: (terminalId, context) => { ipcRenderer.send('terminal:set-active-context', terminalId, context) },
    clearActiveContext: (terminalId) => { ipcRenderer.send('terminal:clear-active-context', terminalId) },
    kill: (terminalId) => invoke('terminal:kill', terminalId),
    onData: (callback) => subscribe<TerminalDataEvent>('terminal:data', callback),
    onExit: (callback) => subscribe<TerminalExitEvent>('terminal:exit', callback),
  },
  git: {
    status: (cwd) => invoke('git:status', cwd),
    diff: (cwd, path, staged) => invoke('git:diff', cwd, path, staged),
    stage: (cwd, paths) => invoke('git:stage', cwd, paths),
    unstage: (cwd, paths) => invoke('git:unstage', cwd, paths),
    restore: (cwd, paths) => invoke('git:restore', cwd, paths),
    commit: (cwd, message) => invoke('git:commit', cwd, message),
    fetch: (cwd) => invoke('git:fetch', cwd),
    pull: (cwd) => invoke('git:pull', cwd),
    push: (cwd) => invoke('git:push', cwd),
    log: (cwd) => invoke('git:log', cwd),
    showCommit: (cwd, hash) => invoke('git:show-commit', cwd, hash),
    deleteBranch: (cwd, branch) => invoke('git:delete-branch', cwd, branch),
    branches: (cwd) => invoke('git:branches', cwd),
    createBranch: (cwd, branch) => invoke('git:create-branch', cwd, branch),
    switchBranch: (cwd, branch) => invoke('git:switch-branch', cwd, branch),
    mergeBranch: (cwd, branch) => invoke('git:merge-branch', cwd, branch),
    abortMerge: (cwd) => invoke('git:abort-merge', cwd),
    stashList: (cwd) => invoke('git:stash-list', cwd),
    stashSave: (cwd, message) => invoke('git:stash-save', cwd, message),
    stashApply: (cwd, index) => invoke('git:stash-apply', cwd, index),
    stashPop: (cwd, index) => invoke('git:stash-pop', cwd, index),
    stashDrop: (cwd, index) => invoke('git:stash-drop', cwd, index),
    tags: (cwd) => invoke('git:tags', cwd),
    createTag: (cwd, name, message) => invoke('git:create-tag', cwd, name, message),
    deleteTag: (cwd, name) => invoke('git:delete-tag', cwd, name),
    remotes: (cwd) => invoke('git:remotes', cwd),
    addRemote: (cwd, name, url) => invoke('git:add-remote', cwd, name, url),
    removeRemote: (cwd, name) => invoke('git:remove-remote', cwd, name),
    amendCommit: (cwd, message) => invoke('git:amend-commit', cwd, message),
    stagePatch: (cwd, patch, reverse) => invoke('git:stage-patch', cwd, patch, reverse),
  },
  plugins: {
    list: (projectPath, harness) => invoke('plugins:list', projectPath, harness),
    install: (source, harness) => invoke('plugins:install', source, harness),
    installExtension: (input, harness) => invoke('plugins:install-extension', input, harness),
    setMcpSupport: (enabled, harness) => invoke('plugins:set-mcp-support', enabled, harness),
    connectMcp: (input, harness) => invoke('plugins:connect-mcp', input, harness),
    setMcpEnabled: (input, harness) => invoke('plugins:set-mcp-enabled', input, harness),
    mutateCapability: (input, harness) => invoke('plugins:mutate-capability', input, harness),
    setSkillEnabled: (path, enabled, harness) => invoke('plugins:set-skill-enabled', path, enabled, harness),
    removeSkill: (path, harness) => invoke('plugins:remove-skill', path, harness),
  },
  attachments: {
    saveImage: (input) => invoke('attachments:save-image', input),
  },
  media: {
    keys: () => invoke('media:key-presence'),
    setKey: (endpointId, key) => invoke('media:set-key', { endpointId, key }),
    test: (endpointId, model) => invoke('media:test', { endpointId, model }),
    readImage: (path) => invoke('media:read-image', path),
  },
  tts: {
    speak: (text) => invoke('tts:speak', text),
    voices: () => invoke('tts:voices'),
    keys: () => invoke('tts:key-presence'),
    setKey: (endpointId, values) => invoke('tts:set-key', { endpointId, values }),
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    agentShells: () => invoke('settings:agent-shells'),
    resetBrowserData: () => invoke('settings:reset-browser-data'),
    chooseCustomSkin: () => invoke('settings:choose-custom-skin'),
    readCustomSkin: (path?: string) => invoke('settings:custom-skin', path),
    onCustomSkinChanged: (callback) => subscribeSignal('settings:custom-skin-changed', callback),
  },
  browser: {
    state: () => invoke('browser:state'),
    attachTab: (tabId, webContentsId) => invoke('browser:attach-tab', tabId, webContentsId),
    selectTab: (tabId) => invoke('browser:select-tab', tabId),
    closeTab: (tabId) => invoke('browser:close-tab', tabId),
    setPreviewContext: (webContentsId, sessionFile) => invoke('browser:set-preview-context', webContentsId, sessionFile),
    navigateTab: (tabId, action, url) => invoke('browser:navigate-tab', tabId, action, url),
    onChanged: (callback) => subscribe<AgentBrowserState>('browser:changed', callback),
    onPointer: (callback) => subscribe<AgentBrowserPointerEvent>('browser:pointer', callback),
    onActivity: (callback) => subscribe<AgentBrowserActivityEvent>('browser:activity', callback),
  },
  schedules: {
    list: (harness) => invoke('schedules:list', harness),
    preview: (timing, count) => invoke('schedules:preview', timing, count),
    create: (input, harness) => invoke('schedules:create', input, harness),
    update: (id, patch) => invoke('schedules:update', id, patch),
    pause: (id) => invoke('schedules:pause', id),
    resume: (id) => invoke('schedules:resume', id),
    delete: (id) => invoke('schedules:delete', id),
    runNow: (id) => invoke('schedules:run-now', id),
    onChanged: (callback) => subscribe<ScheduleChangeEvent>('schedules:changed', callback),
  },
}

for (const domain of Object.values(api)) Object.freeze(domain)
contextBridge.exposeInMainWorld('pirig', Object.freeze(api))
