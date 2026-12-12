import { chromium } from 'playwright'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const html = pathToFileURL(path.join(here, 'index.html')).href
const outDir = path.join(here, 'shots')

const shots = [
  ['01-mist-blue-shared', 'theme=mistBlue&scheme=shared-main'],
  ['02-frosted-violet-shared', 'theme=frostedViolet&scheme=shared-main'],
  ['03-lavender-shared', 'theme=lavender&scheme=shared-main'],
  ['04-mist-blue-all-shared', 'theme=mistBlue&scheme=all-shared&preset=clear'],
  ['05-mist-blue-debug', 'theme=mistBlue&scheme=shared-main&debug=1'],
  ['06-mist-blue-balanced', 'theme=mistBlue&scheme=shared-main&rail=35&main=55&sceneOpacity=85'],
  ['07-frosted-violet-balanced', 'theme=frostedViolet&scheme=shared-main&rail=38&main=58&sceneOpacity=88'],
  ['08-mist-blue-readable', 'theme=mistBlue&scheme=shared-main&rail=48&main=75&sceneOpacity=88'],
  ['09-rose-shared', 'theme=rose&scheme=shared-main'],
  ['10-native-light', 'theme=nativeLight&scheme=shared-main'],
  ['11-native-dark', 'theme=nativeDark&scheme=shared-main'],
]

const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
for (const [name, query] of shots) {
  await page.goto(`${html}?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => {
    const img = document.getElementById('sceneImage')
    return document.querySelector('.theme-card') && (!img || img.complete)
  })
  await page.waitForTimeout(250)
  await page.screenshot({ path: path.join(outDir, `${name}.png`) })
  console.log(name)
}

const customShots = [
  ['13-custom-lavender', 'ip01-lavender.jpg', null],
  ['14-custom-dark', 'ip01-frosted-violet.jpg', '76'],
]
await page.goto(html, { waitUntil: 'load' })
for (const [name, file, position] of customShots) {
  await page.setInputFiles('#customFile', path.join(here, '..', 'theme-assets', 'ip01', file))
  await page.waitForFunction((fileName) => document.getElementById('customName').textContent.includes(fileName), file)
  if (position) await page.locator(`#customPos [data-pos="${position}"]`).click()
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(outDir, `${name}.png`) })
  console.log(name)
}
await browser.close()
