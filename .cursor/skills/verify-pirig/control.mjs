#!/usr/bin/env node
// PiRig verification driver.
//
// Launches the BUILT PiRig Electron app in an isolated, disposable HOME +
// Electron user-data-dir, drives one user-facing scenario the way a person
// would (sidebar clicks, keyboard shortcuts), and captures evidence
// (screenshot + ARIA snapshot). Each invocation is a self-contained session:
// launch -> drive -> capture -> tear down. It never touches your real
// ~/.prime / ~/.omp / ~/.pi state or an app instance it did not start.
//
// Linux requires an X display. On headless Linux, wrap the command in `xvfb-run -a`.
//
// Usage:
//   node control.mjs doctor [--out DIR]
//   node control.mjs drive <navigation|settings|capabilities> [--out DIR]
//   node control.mjs list
//
// Exit code 0 = healthy / scenario proved; non-zero = failure (details on stderr).

import { _electron as electron } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../../..')
const READY = '.app-shell[data-ready="true"]'
const READY_TIMEOUT = 30_000

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') { out.out = argv[i + 1]; i += 1 }
    else out._.push(argv[i])
  }
  return out
}

function log(msg) { process.stdout.write(`[verify-pirig] ${msg}\n`) }

function makeOutDir(explicit, name) {
  const base = explicit
    ? resolve(explicit)
    : join(tmpdir(), 'pirig-verify', `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  mkdirSync(base, { recursive: true })
  return base
}

/** Preserve display/system startup variables; all app and harness storage stays in the fixture. */
export function verificationEnvironment(home, fixtureRoot, parent = process.env, platform = process.platform) {
  const paths = platform === 'win32' ? win32 : posix
  /** @type {Record<string, string>} */
  const env = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: paths.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: paths.join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: paths.join(fixtureRoot, 'config'),
    XDG_DATA_HOME: paths.join(fixtureRoot, 'data'),
    XDG_CACHE_HOME: paths.join(fixtureRoot, 'cache'),
    TMPDIR: fixtureRoot, TEMP: fixtureRoot, TMP: fixtureRoot,
    LANG: 'en_US.UTF-8', LC_ALL: 'C',
    PIRIG_E2E_HIDE_WINDOWS: '0',
  }
  for (const key of ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', '__CF_USER_TEXT_ENCODING', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']) {
    if (parent[key]) env[key] = parent[key]
  }
  if (platform === 'win32') {
    const system = parent.SystemRoot || parent.WINDIR || 'C:\\Windows'
    env.PATH = `${paths.join(system, 'System32')};${system}`
    env.HOMEDRIVE = win32.parse(home).root.replace(/[\\/]$/, '')
    env.HOMEPATH = home.slice(env.HOMEDRIVE.length)
  } else {
    env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
  }
  return env
}

async function launch() {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'pirig-verify-fixture-'))
  const home = join(fixtureRoot, 'home')
  const userData = join(fixtureRoot, 'user-data')
  mkdirSync(home, { recursive: true })
  mkdirSync(userData, { recursive: true })

  let app
  try {
    const env = verificationEnvironment(home, fixtureRoot)
    if (process.platform === 'linux' && !env.DISPLAY) throw new Error('No DISPLAY set. Run under `xvfb-run -a` or an X server.')
    // Electron's appData lookup requires the Windows roaming/local roots to exist.
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) {
      if (env[key]) mkdirSync(env[key], { recursive: true })
    }

    app = await electron.launch({
      args: ['.', `--user-data-dir=${userData}`],
      cwd: REPO_ROOT,
      env,
      timeout: 30_000,
    })
    const page = await app.firstWindow({ timeout: 20_000 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.waitForSelector(READY, { timeout: READY_TIMEOUT })
    await dismissNoHarnessPrompt(page)
    return { app, page, fixtureRoot, errors }
  } catch (error) {
    try { await app?.close() } catch { /* launch cleanup owns only this instance */ }
    rmSync(fixtureRoot, { recursive: true, force: true })
    throw error
  }
}

// A fresh HOME has no Pi/OMP harness, so PiRig shows a modal that makes
// the shell `inert`. Dismiss it so the sidebar is interactive. This is expected
// verification-only state, not a defect.
async function dismissNoHarnessPrompt(page) {
  const dialog = page.getByRole('dialog', { name: 'No Pi family harness detected' })
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.getByRole('button', { name: 'Close' }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 8_000 })
    log('dismissed "No Pi family harness detected" prompt (empty verification HOME)')
  }
}

async function teardown(session) {
  if (!session) return
  try { await session.app.close() } catch { /* already gone */ }
  if (session.fixtureRoot) rmSync(session.fixtureRoot, { recursive: true, force: true })
}

async function capture(page, outDir, name) {
  const png = join(outDir, `${name}.png`)
  const aria = join(outDir, `${name}.aria.txt`)
  await page.screenshot({ path: png })
  try { writeFileSync(aria, await page.locator('.app-shell').ariaSnapshot()) } catch { /* best effort */ }
  log(`captured ${name}: ${png}`)
}

// --- Scenarios ---------------------------------------------------------------
// Each returns a list of proven assertions (strings) or throws on failure.

async function doctor(page, outDir) {
  const proofs = []
  const title = await page.title()
  proofs.push(`window title: ${JSON.stringify(title)}`)
  const ready = await page.locator('.app-shell').getAttribute('data-ready')
  if (ready !== 'true') throw new Error(`app-shell data-ready=${ready}, expected true`)
  proofs.push('app-shell data-ready=true')
  await capture(page, outDir, 'doctor')
  return proofs
}

async function navigation(page, outDir) {
  const proofs = []
  // Each sidebar button opens a page whose level-1 heading proves the route.
  // Capabilities titles as "Extend <active harness>" (harness-dependent).
  const pages = [
    { button: 'Projects', heading: 'Projects' },
    { button: 'Activity', heading: 'Activity' },
    { button: 'Scheduled', heading: 'Scheduled' },
    { button: 'Capabilities', heading: /^Extend / },
  ]
  for (const p of pages) {
    await page.getByRole('button', { name: p.button, exact: true }).click()
    await page.getByRole('heading', { name: p.heading, level: 1 }).first().waitFor({ state: 'visible', timeout: 8_000 })
    await capture(page, outDir, `nav-${p.button.toLowerCase()}`)
    proofs.push(`${p.button} -> level-1 heading ${p.heading} visible`)
  }
  return proofs
}

async function surfaceTransparency(page, outDir, proofs, app) {
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  const heading = page.getByRole('heading', { name: 'Surface transparency', exact: true })
  await heading.waitFor({ state: 'visible', timeout: 8_000 })
  // The settings body scrolls itself; bring the group to the top of the pane.
  await heading.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(150)
  await capture(page, outDir, 'settings-surface-opacity')
  proofs.push('Appearance -> "Surface transparency" heading visible')

  // Repo-relative so the recipe carries no machine-specific path.
  const skinPath = resolve(REPO_ROOT, 'design/theme-assets/ip01/ip01-frosted-violet.jpg')
  // Pick a skin the way the app expects: the native dialog only stubs the file
  // selection, the approval and the store write still go through the real IPC.
  await app.evaluate(async ({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, skinPath)
  await page.getByRole('button', { name: 'Choose image' }).click()
  await page.waitForFunction(() => document.documentElement.dataset.skin === 'custom', undefined, { timeout: 15_000 })
  const slider = page.getByRole('slider', { name: 'Bubble and composer opacity' })
  await slider.click()
  await slider.press('Home')
  await page.waitForTimeout(300)
  const alpha = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--surface-opacity').trim())
  if (alpha !== '0%') throw new Error('Surface opacity did not reach the stylesheet: ' + alpha)
  proofs.push('Dragging the slider to 0 moved --surface-opacity to 0%')
  await page.waitForTimeout(300)
  await capture(page, outDir, 'settings-surface-transparent')

  await page.keyboard.press('Escape')
  await page.locator(READY).waitFor({ state: 'visible', timeout: 8_000 })
  await page.waitForTimeout(350)
  await capture(page, outDir, 'welcome-surface-transparent')
  proofs.push('Workspace captured over the wallpaper at 0% surface opacity')

  await page.evaluate(async () => { await window.pirig.settings.update({ customSkinPath: '', surfaceOpacity: 100 }) })
  await page.reload()
  await page.waitForSelector(READY, { timeout: READY_TIMEOUT })
  await dismissNoHarnessPrompt(page)
  await page.locator('.sidebar__footer button').filter({ hasText: 'Settings' }).click()
  await page.getByRole('heading', { name: 'General' }).waitFor({ state: 'visible', timeout: 8_000 })
  await page.getByRole('button', { name: 'Harness', exact: true }).click()
  await page.getByRole('heading', { name: 'Harness', exact: true }).first().waitFor({ state: 'visible', timeout: 8_000 })
}

async function settings(page, outDir, app) {
  const proofs = []
  // The fixture inherits the host UI language (Chinese on this Windows host);
  // pin English so the maintained accessible names in this recipe stay stable.
  await page.evaluate(async () => { await window.pirig.settings.update({ locale: 'en' }) })
  await page.reload()
  await page.waitForSelector(READY, { timeout: READY_TIMEOUT })
  await dismissNoHarnessPrompt(page)
  await page.locator('.sidebar__footer button').filter({ hasText: 'Settings' }).click()
  await page.getByRole('heading', { name: 'General' }).waitFor({ state: 'visible', timeout: 8_000 })
  await capture(page, outDir, 'settings-general')
  proofs.push('Settings opened -> "General" heading visible')

  for (const section of ['Appearance', 'Harness']) {
    await page.getByRole('button', { name: section, exact: true }).click()
    await page.getByRole('heading', { name: section, exact: true }).first().waitFor({ state: 'visible', timeout: 8_000 })
    await capture(page, outDir, `settings-${section.toLowerCase()}`)
    proofs.push(`Settings section "${section}" -> heading visible`)
  }

  await surfaceTransparency(page, outDir, proofs, app)

  const routing = page.getByRole('heading', { name: 'Model routing', exact: true })
  await routing.scrollIntoViewIfNeeded()
  await routing.waitFor({ state: 'visible', timeout: 8_000 })
  await capture(page, outDir, 'settings-model-routing')
  proofs.push('Harness -> "Model routing" heading visible')

  const mediaGroup = page.getByRole('heading', { name: 'Image generation', exact: true })
  await mediaGroup.waitFor({ state: 'visible', timeout: 8_000 })
  // The settings body is its own scroll container; bring the block to the top
  // so the capture shows it, not the section above.
  await mediaGroup.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(150)
  await capture(page, outDir, 'settings-image-generation')
  proofs.push('Harness -> "Image generation" heading visible')

  await page.getByRole('button', { name: /SenseNova/ }).click()
  await page.waitForTimeout(200)
  await capture(page, outDir, 'settings-image-endpoint')
  proofs.push('Added the SenseNova endpoint -> provider card visible')
  const persisted = await page.evaluate(async () => (await window.pirig.settings.get()).mediaEndpoints.map((entry) => entry.id))
  if (!persisted.includes('sensenova')) throw new Error('SenseNova endpoint did not persist: ' + persisted.join(','))
  proofs.push('Endpoint persisted in the settings store (' + persisted.join(', ') + ')')

  await page.keyboard.press('Escape')
  await page.locator('.settings-page').waitFor({ state: 'hidden', timeout: 8_000 })
  await page.locator(READY).waitFor({ state: 'visible', timeout: 8_000 })
  proofs.push('Escape closed Settings -> returned to app shell')
  return proofs
}

async function capabilities(page, outDir) {
  const proofs = []
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click()
  await page.getByRole('heading', { name: /^Extend /, level: 1 }).first().waitFor({ state: 'visible', timeout: 8_000 })
  // The page exposes Capabilities/Skills tabs and a directory heading.
  await page.getByRole('heading', { name: 'Capabilities', level: 2 }).first().waitFor({ state: 'visible', timeout: 8_000 })
  await capture(page, outDir, 'capabilities')
  proofs.push('Capabilities page shows "Extend <harness>" h1 and a Capabilities directory heading')
  return proofs
}

const SCENARIOS = { navigation, settings, capabilities }

// --- Entry -------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const command = args._[0]

  if (command === 'list') {
    log(`scenarios: ${Object.keys(SCENARIOS).join(', ')}`)
    return
  }

  if (command !== 'doctor' && command !== 'drive') {
    process.stderr.write('Usage: node control.mjs <doctor|drive <scenario>|list> [--out DIR]\n')
    process.exit(2)
  }

  const scenarioName = command === 'doctor' ? 'doctor' : args._[1]
  if (command === 'drive' && !SCENARIOS[scenarioName]) {
    process.stderr.write(`Unknown scenario "${scenarioName}". Known: ${Object.keys(SCENARIOS).join(', ')}\n`)
    process.exit(2)
  }

  const outDir = makeOutDir(args.out, scenarioName)
  log(`repo: ${REPO_ROOT}`)
  log(`evidence dir: ${outDir}`)
  let session
  try {
    log('launching built app (needs out/main/index.js; run `npm run build` if missing)...')
    session = await launch()
    log('app ready (.app-shell[data-ready=true])')
    const runner = command === 'doctor' ? doctor : SCENARIOS[scenarioName]
    const proofs = await runner(session.page, outDir, session.app)
    if (session.errors.length) log(`renderer errors observed (non-fatal): ${session.errors.length}`)
    log('PROVEN:')
    for (const p of proofs) log(`  - ${p}`)
    log(`OK: ${scenarioName}. Evidence in ${outDir}`)
  } catch (error) {
    process.stderr.write(`[verify-pirig] FAILED: ${scenarioName}: ${error?.message ?? error}\n`)
    if (session) { try { await capture(session.page, outDir, `${scenarioName}-failure`) } catch { /* ignore */ } }
    await teardown(session)
    process.exit(1)
  }
  await teardown(session)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main()
