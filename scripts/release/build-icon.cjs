// Builds the app icon set from assets/icon-source.png.
// Run with: npm run icon:build
const { app, BrowserWindow, nativeImage } = require('electron')
const { execFileSync } = require('node:child_process')
const { readFileSync, unlinkSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = process.cwd()
const ICON_SIZES = [16, 32, 64, 128, 256, 512]
const TILE_RADIUS_RATIO = 0.22

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')

function icnsChunk(type, png) {
  const header = Buffer.alloc(8)
  header.write(type, 0, 'ascii')
  header.writeUInt32BE(png.length + 8, 4)
  return Buffer.concat([header, png])
}

function writeIcns(path, pngs) {
  const chunks = [
    icnsChunk('ic04', pngs[16]),
    icnsChunk('ic05', pngs[32]),
    icnsChunk('ic06', pngs[64]),
    icnsChunk('ic07', pngs[128]),
    icnsChunk('ic08', pngs[256]),
    icnsChunk('ic09', pngs[512]),
    icnsChunk('ic10', pngs[1024]),
    icnsChunk('ic11', pngs[32]),
    icnsChunk('ic12', pngs[64]),
    icnsChunk('ic13', pngs[256]),
    icnsChunk('ic14', pngs[512]),
  ]
  const body = Buffer.concat(chunks)
  const header = Buffer.alloc(8)
  header.write('icns', 0, 'ascii')
  header.writeUInt32BE(body.length + 8, 4)
  writeFileSync(path, Buffer.concat([header, body]))
}

function decodeDataUrl(dataUrl) {
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
}

app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      width: 1024,
      height: 1024,
      x: -4000,
      y: -4000,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: { offscreen: true, webSecurity: false },
    })
    window.setContentSize(1024, 1024)
    const html = join(root, 'assets', '.icon-build.html')
    writeFileSync(
      html,
      '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}canvas{display:block}</style><canvas id="c" width="1024" height="1024"></canvas><script>window.__source = new Image(); window.__source.src = "icon-source.png";</script>',
    )
    await window.loadFile(html)

    const dataUrl = await window.webContents.executeJavaScript(`(async () => {
    const image = window.__source
    if (!image.complete) await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject })
    const canvas = document.getElementById('c')
    const size = canvas.width
    const context = canvas.getContext('2d')
    const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height)
    const radius = size * ${TILE_RADIUS_RATIO}
    context.globalCompositeOperation = 'destination-in'
    context.beginPath()
    context.moveTo(radius, 0)
    context.lineTo(size - radius, 0)
    context.quadraticCurveTo(size, 0, size, radius)
    context.lineTo(size, size - radius)
    context.quadraticCurveTo(size, size, size - radius, size)
    context.lineTo(radius, size)
    context.quadraticCurveTo(0, size, 0, size - radius)
    context.lineTo(0, radius)
    context.quadraticCurveTo(0, 0, radius, 0)
    context.closePath()
    context.fill()
    return canvas.toDataURL('image/png')
  })()`)
    unlinkSync(html)
    window.destroy()

    const icon = nativeImage.createFromBuffer(decodeDataUrl(dataUrl))
    if (icon.isEmpty()) throw new Error('Icon canvas produced an empty image')
    const pngs = { 1024: icon.toPNG() }
    for (const size of ICON_SIZES) pngs[size] = icon.resize({ width: size, height: size, quality: 'best' }).toPNG()

    writeFileSync(join(root, 'assets', 'icon.png'), pngs[1024])
    writeIcns(join(root, 'assets', 'icon.icns'), pngs)
    execFileSync(process.platform === 'win32' ? 'node.exe' : 'node', ['make-ico.mjs', 'assets/icon.png', 'assets/icon.ico'], { cwd: root })

    writeFileSync(join(root, 'src', 'assets', 'pirig-mascot.png'), icon.resize({ width: 512, height: 512, quality: 'best' }).toPNG())
    console.log('Wrote assets/icon.png, assets/icon.icns, assets/icon.ico and src/assets/pirig-mascot.png')
    app.quit()
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
