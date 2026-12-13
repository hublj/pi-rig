import { app, Menu, type MenuItemConstructorOptions } from 'electron'

export type MenuLocale = 'en' | 'zh-CN' | 'ja'

interface ApplicationMenuOptions {
  checkForUpdates(): void
  closeWindow(): void
  /** Manual checks are only possible in builds where the update service runs. */
  updatesEnabled?: boolean
  platform?: NodeJS.Platform
  appName?: string
  /** Locale preference from settings; `system` follows the OS. */
  locale?: string
}

interface MenuLabels {
  file: string
  edit: string
  view: string
  window: string
  help: string
  about: (appName: string) => string
  checkForUpdates: string
  services: string
  hide: (appName: string) => string
  hideOthers: string
  unhide: string
  quit: (appName: string) => string
  close: string
  minimize: string
  zoom: string
  front: string
  undo: string
  redo: string
  cut: string
  copy: string
  paste: string
  pasteAndMatchStyle: string
  delete: string
  selectAll: string
  addToDictionary: string
  copyImage: string
  startSpeaking: string
  stopSpeaking: string
  reload: string
  forceReload: string
  toggleDevTools: string
  resetZoom: string
  zoomIn: string
  zoomOut: string
  toggleFullScreen: string
}

const LABELS: Record<MenuLocale, MenuLabels> = {
  'zh-CN': {
    file: '文件',
    edit: '编辑',
    view: '视图',
    window: '窗口',
    help: '帮助',
    about: (appName) => `关于 ${appName}`,
    checkForUpdates: '检查更新…',
    services: '服务',
    hide: () => '隐藏',
    hideOthers: '隐藏其他',
    unhide: '全部显示',
    quit: (appName) => `退出 ${appName}`,
    close: '关闭窗口',
    minimize: '最小化',
    zoom: '缩放',
    front: '前置全部窗口',
    undo: '撤销',
    redo: '重做',
    cut: '剪切',
    copy: '复制',
    paste: '粘贴',
    pasteAndMatchStyle: '粘贴并匹配样式',
    delete: '删除',
    selectAll: '全选',
    addToDictionary: '添加到词典',
    copyImage: '复制图片',
    startSpeaking: '开始朗读',
    stopSpeaking: '停止朗读',
    reload: '重新加载',
    forceReload: '强制重新加载',
    toggleDevTools: '切换开发者工具',
    resetZoom: '实际大小',
    zoomIn: '放大',
    zoomOut: '缩小',
    toggleFullScreen: '切换全屏',
  },
  en: {
    file: 'File',
    edit: 'Edit',
    view: 'View',
    window: 'Window',
    help: 'Help',
    about: (appName) => `About ${appName}`,
    checkForUpdates: 'Check for Updates…',
    services: 'Services',
    hide: () => 'Hide',
    hideOthers: 'Hide Others',
    unhide: 'Show All',
    quit: (appName) => `Quit ${appName}`,
    close: 'Close Window',
    minimize: 'Minimize',
    zoom: 'Zoom',
    front: 'Bring All to Front',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    pasteAndMatchStyle: 'Paste and Match Style',
    delete: 'Delete',
    selectAll: 'Select All',
    addToDictionary: 'Add to Dictionary',
    copyImage: 'Copy Image',
    startSpeaking: 'Start Speaking',
    stopSpeaking: 'Stop Speaking',
    reload: 'Reload',
    forceReload: 'Force Reload',
    toggleDevTools: 'Toggle Developer Tools',
    resetZoom: 'Actual Size',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    toggleFullScreen: 'Toggle Full Screen',
  },
  ja: {
    file: 'ファイル',
    edit: '編集',
    view: '表示',
    window: 'ウインドウ',
    help: 'ヘルプ',
    about: (appName) => `${appName} について`,
    checkForUpdates: 'アップデートを確認…',
    services: 'サービス',
    hide: (appName) => `${appName} を隠す`,
    hideOthers: 'ほかを隠す',
    unhide: 'すべてを表示',
    quit: (appName) => `${appName} を終了`,
    close: 'ウインドウを閉じる',
    minimize: 'しまう',
    zoom: '拡大/縮小',
    front: 'すべてを手前に移動',
    undo: '取り消す',
    redo: 'やり直す',
    cut: 'カット',
    copy: 'コピー',
    paste: 'ペースト',
    pasteAndMatchStyle: 'ペーストしてスタイルを合わせる',
    delete: '削除',
    selectAll: 'すべてを選択',
    addToDictionary: '辞書に追加',
    copyImage: '画像をコピー',
    startSpeaking: '読み上げを開始',
    stopSpeaking: '読み上げを停止',
    reload: '再読み込み',
    forceReload: '強制的に再読み込み',
    toggleDevTools: 'デベロッパーツール',
    resetZoom: '実際のサイズ',
    zoomIn: '拡大',
    zoomOut: '縮小',
    toggleFullScreen: 'フルスクリーン',
  },
}

/** Labels for native surfaces that are not part of the application menu bar. */
export function menuLabels(locale: MenuLocale): MenuLabels {
  return LABELS[locale]
}

/**
 * Resolves the menu language. `system` follows the OS locale and mirrors the
 * renderer's `resolveLocale` so the native menu and the app never disagree.
 */
export function resolveMenuLocale(preference: string | undefined, systemLocale: string): MenuLocale {
  // No explicit preference means "unset" — English, the same neutral default
  // the renderer catalog uses, and what the menu tests expect.
  if (preference === undefined) return 'en'
  if (preference !== 'system') {
    return preference === 'zh-CN' || preference === 'ja' || preference === 'en' ? preference : 'en'
  }
  const tag = systemLocale.toLowerCase()
  if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-CN'
  if (tag === 'ja' || tag.startsWith('ja-')) return 'ja'
  return 'en'
}

function fileMenu(labels: MenuLabels, platform: NodeJS.Platform, appName: string): MenuItemConstructorOptions {
  return {
    id: 'file',
    label: labels.file,
    submenu: platform === 'darwin'
      ? [{ role: 'close', label: labels.close }]
      : [{ role: 'quit', label: labels.quit(appName) }],
  }
}

function editMenu(labels: MenuLabels, platform: NodeJS.Platform): MenuItemConstructorOptions {
  const items: MenuItemConstructorOptions[] = [
    { role: 'undo', label: labels.undo },
    { role: 'redo', label: labels.redo },
    { type: 'separator' },
    { role: 'cut', label: labels.cut },
    { role: 'copy', label: labels.copy },
    { role: 'paste', label: labels.paste },
  ]
  if (platform === 'darwin') items.push({ role: 'pasteAndMatchStyle', label: labels.pasteAndMatchStyle })
  items.push(
    { role: 'delete', label: labels.delete },
    { type: 'separator' },
    { role: 'selectAll', label: labels.selectAll },
  )
  if (platform === 'darwin') {
    items.push(
      { type: 'separator' },
      { role: 'startSpeaking', label: labels.startSpeaking },
      { role: 'stopSpeaking', label: labels.stopSpeaking },
    )
  }
  return { id: 'edit', label: labels.edit, submenu: items }
}

function viewMenu(labels: MenuLabels): MenuItemConstructorOptions {
  return {
    id: 'view',
    label: labels.view,
    submenu: [
      { role: 'reload', label: labels.reload },
      { role: 'forceReload', label: labels.forceReload },
      { role: 'toggleDevTools', label: labels.toggleDevTools },
      { type: 'separator' },
      { role: 'resetZoom', label: labels.resetZoom },
      { role: 'zoomIn', label: labels.zoomIn },
      { role: 'zoomOut', label: labels.zoomOut },
      { type: 'separator' },
      { role: 'togglefullscreen', label: labels.toggleFullScreen },
    ],
  }
}

function windowMenu(labels: MenuLabels, platform: NodeJS.Platform): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = platform === 'darwin'
    ? [
      { role: 'minimize', label: labels.minimize },
      { role: 'zoom', label: labels.zoom },
      { type: 'separator' },
      { role: 'front', label: labels.front },
    ]
    : [
      { role: 'minimize', label: labels.minimize },
      { role: 'close', label: labels.close },
    ]
  return { id: 'window', label: labels.window, submenu }
}

function updateMenuItem(labels: MenuLabels, checkForUpdates: () => void, enabled: boolean): MenuItemConstructorOptions {
  return {
    id: 'check-for-updates',
    label: labels.checkForUpdates,
    enabled,
    click: () => checkForUpdates(),
  }
}

export function buildApplicationMenuTemplate(options: ApplicationMenuOptions): MenuItemConstructorOptions[] {
  const platform = options.platform ?? process.platform
  const appName = options.appName ?? app.name
  const updatesEnabled = options.updatesEnabled ?? true
  const labels = LABELS[resolveMenuLocale(
    options.locale,
    // Guarded: the unit tests mock a minimal `app` without locale support.
    typeof app.getLocale === 'function' ? app.getLocale() : 'en',
  )]
  const standardMenus: MenuItemConstructorOptions[] = [
    fileMenu(labels, platform, appName),
    editMenu(labels, platform),
    viewMenu(labels),
    windowMenu(labels, platform),
  ]

  if (platform === 'darwin') {
    return [{
      label: appName,
      submenu: [
        { role: 'about', label: labels.about(appName) },
        updateMenuItem(labels, options.checkForUpdates, updatesEnabled),
        { type: 'separator' },
        { role: 'services', label: labels.services },
        { type: 'separator' },
        { role: 'hide', label: labels.hide(appName) },
        { role: 'hideOthers', label: labels.hideOthers },
        { role: 'unhide', label: labels.unhide },
        { type: 'separator' },
        { label: labels.quit(appName), accelerator: 'CommandOrControl+Q', click: () => options.closeWindow() },
      ],
    }, ...standardMenus]
  }

  return [...standardMenus, {
    id: 'help',
    role: 'help',
    label: labels.help,
    submenu: [updateMenuItem(labels, options.checkForUpdates, updatesEnabled)],
  }]
}

export function installApplicationMenu(options: ApplicationMenuOptions): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildApplicationMenuTemplate(options)))
}
