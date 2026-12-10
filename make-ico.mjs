// 纯 Node 生成 .ico：解析 PNG（8-bit RGB/RGBA，非隔行），缩放到多尺寸，
// 每个尺寸写成 32bpp BMP 结构块（NSIS 的经典安装器图标必须吃 BMP 格式）。
import { readFileSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

const SIZES = [16, 24, 32, 48, 64, 128, 256]

function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG')
  let offset = 8
  let width = 0, height = 0, colorType = 6, bitDepth = 8, interlace = 0
  const idat = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') break
    offset += 12 + length
  }
  if (bitDepth !== 8) throw new Error(`仅支持 8-bit，实际 ${bitDepth}`)
  if (interlace !== 0) throw new Error('不支持隔行 PNG')
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
  if (!channels) throw new Error(`不支持颜色类型 ${colorType}`)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const rgba = Buffer.alloc(width * height * 4)
  let previous = Buffer.alloc(stride)
  let pos = 0
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos]
    pos += 1
    const line = Buffer.from(raw.subarray(pos, pos + stride))
    pos += stride
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? line[x - channels] : 0
      const up = previous[x]
      const upLeft = x >= channels ? previous[x - channels] : 0
      if (filter === 1) line[x] = (line[x] + left) & 0xff
      else if (filter === 2) line[x] = (line[x] + up) & 0xff
      else if (filter === 3) line[x] = (line[x] + ((left + up) >> 1)) & 0xff
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft)
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
        line[x] = (line[x] + predictor) & 0xff
      }
    }
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const s = x * channels
      const r = line[s]
      const g = channels >= 3 ? line[s + 1] : r
      const b = channels >= 3 ? line[s + 2] : r
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = colorType === 6 ? line[s + 3] : colorType === 4 ? line[s + 1] : 255
    }
    previous = line
  }
  return { width, height, rgba }
}

/** 面积平均缩放（比最近邻干净，接近高质量重采样）。 */
function resize({ width, height, rgba }, size) {
  const out = Buffer.alloc(size * size * 4)
  const scaleX = width / size
  const scaleY = height / size
  for (let y = 0; y < size; y += 1) {
    const y0 = Math.floor(y * scaleY)
    const y1 = Math.min(height, Math.max(y0 + 1, Math.floor((y + 1) * scaleY)))
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor(x * scaleX)
      const x1 = Math.min(width, Math.max(x0 + 1, Math.floor((x + 1) * scaleX)))
      let r = 0, g = 0, b = 0, a = 0, count = 0
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * width + sx) * 4
          const alpha = rgba[i + 3] / 255
          // 预乘 alpha 后平均，避免透明边缘发黑
          r += rgba[i] * alpha
          g += rgba[i + 1] * alpha
          b += rgba[i + 2] * alpha
          a += rgba[i + 3]
          count += 1
        }
      }
      const o = (y * size + x) * 4
      const alphaAvg = a / count
      const unpremultiply = alphaAvg > 0 ? 255 / alphaAvg : 0
      out[o] = Math.min(255, Math.round((r / count) * unpremultiply))
      out[o + 1] = Math.min(255, Math.round((g / count) * unpremultiply))
      out[o + 2] = Math.min(255, Math.round((b / count) * unpremultiply))
      out[o + 3] = Math.round(alphaAvg)
    }
  }
  return out
}

/** 32bpp BMP 图标块：BITMAPINFOHEADER + 自下而上 BGRA + AND 掩码。 */
function toDib(pixels, size) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8) // XOR + AND 两张图
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(size * size * 4, 20)
  const xor = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    const srcRow = (size - 1 - y) * size * 4
    for (let x = 0; x < size; x += 1) {
      const s = srcRow + x * 4
      const d = (y * size + x) * 4
      xor[d] = pixels[s + 2]     // B
      xor[d + 1] = pixels[s + 1] // G
      xor[d + 2] = pixels[s]     // R
      xor[d + 3] = pixels[s + 3] // A
    }
  }
  const maskStride = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskStride * size, 0)
  return Buffer.concat([header, xor, mask])
}

const source = decodePng(readFileSync(process.argv[2] ?? 'assets/icon.png'))
console.log(`源图 ${source.width}x${source.height}`)
const images = SIZES.map((size) => ({ size, data: toDib(resize(source, size), size) }))

const directory = Buffer.alloc(6)
directory.writeUInt16LE(0, 0)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(images.length, 4)

const entries = []
let offset = 6 + images.length * 16
for (const image of images) {
  const entry = Buffer.alloc(16)
  entry[0] = image.size === 256 ? 0 : image.size
  entry[1] = image.size === 256 ? 0 : image.size
  entry[2] = 0
  entry[3] = 0
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(image.data.length, 8)
  entry.writeUInt32LE(offset, 12)
  entries.push(entry)
  offset += image.data.length
}

const output = process.argv[3] ?? 'assets/icon.ico'
writeFileSync(output, Buffer.concat([directory, ...entries, ...images.map((i) => i.data)]))
console.log(`已生成 ${output}（${SIZES.join('/')}），${(offset / 1024).toFixed(0)} KB`)
