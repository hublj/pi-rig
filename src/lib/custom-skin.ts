export type CustomSkinBase = 'light' | 'dark'

export interface CustomSkinPalette {
  base: CustomSkinBase
  canvas: string
  sidebar: string
  surface: string
  subtle: string
  hover: string
  selected: string
  text: string
  textSecondary: string
  textTertiary: string
  border: string
  borderStrong: string
  accent: string
  accentSoft: string
}

export interface CustomSkinAnalysis {
  palette: CustomSkinPalette
  average: string
  accent: string
  width: number
  height: number
}

type Rgb = [number, number, number]

const WHITE: Rgb = [255, 255, 255]
const DARK_FALLBACK_ACCENT: Rgb = [165, 149, 255]
const LIGHT_FALLBACK_ACCENT: Rgb = [91, 108, 255]

/**
 * Scales a colour down (or up) to `peak` on its brightest channel while keeping
 * hue and saturation. Mixing toward a fixed ink instead collapses every wallpaper
 * onto the same cold grey, which is why bubbles and cards looked detached from
 * the picture; this keeps a warm wallpaper's panels warm and a cold one's cold.
 */
function shade(source: Rgb, peak: number): Rgb {
  const brightest = Math.max(source[0], source[1], source[2])
  if (brightest <= 0.5) return [peak, peak, peak]
  const ratio = peak / brightest
  return [source[0] * ratio, source[1] * ratio, source[2] * ratio]
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`
}

function mix(a: Rgb, b: Rgb, weight: number): Rgb {
  const t = Math.max(0, Math.min(1, weight))
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const v = value / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a: Rgb, b: Rgb): number {
  const high = Math.max(luminance(a), luminance(b))
  const low = Math.min(luminance(a), luminance(b))
  return (high + 0.05) / (low + 0.05)
}

function saturation([r, g, b]: Rgb): number {
  const max = Math.max(r, g, b) / 255
  const min = Math.min(r, g, b) / 255
  return max === 0 ? 0 : (max - min) / max
}

function readableAccent(candidate: Rgb, canvas: Rgb, base: CustomSkinBase): Rgb {
  if (contrast(candidate, canvas) >= 3) return candidate
  return base === 'dark' ? DARK_FALLBACK_ACCENT : LIGHT_FALLBACK_ACCENT
}

export function customSkinPalette(average: Rgb, accent: Rgb, base: CustomSkinBase): CustomSkinPalette {
  // 深色皮肤保留壁纸的色相，只压低亮度：混固定墨色会让每张图都收敛到同一个冷灰，
  // 气泡、输入框与子代理卡片就会像一块块"黑块"，和壁纸的色调脱节。
  // 亮度取 42/30/96：面板要淡到像一层磨砂玻璃，100% 时也不能压成深色板，
  // 但仍要托得住浅色文字（#f0f1f2 落在 96 上对比度约 4.6:1）。
  const canvas = base === 'light' ? mix(average, WHITE, 0.88) : shade(average, 42)
  const sidebar = base === 'light' ? mix(average, WHITE, 0.78) : shade(average, 30)
  const surface = base === 'light' ? mix(canvas, WHITE, 0.55) : shade(average, 96)
  const text: Rgb = base === 'light' ? [31, 32, 35] : [240, 241, 242]
  const accentHex = readableAccent(accent, canvas, base)
  return {
    base,
    canvas: rgbToHex(canvas),
    sidebar: rgbToHex(sidebar),
    surface: rgbToHex(surface),
    // 次级层（卡片、标签条、列表项）跟着面板一起提亮：它比面板略深一档，
// 但不能重新掉回"深色块"，否则设置页与定时任务页又会出现发黑的卡片。
    subtle: rgbToHex(mix(canvas, surface, 0.78)),
    // Hover and selection sit on top of panels, so a dark skin lifts them from
    // the panel colour; deriving them from the canvas would make them darker
    // than the surface they sit on.
    hover: rgbToHex(base === 'light' ? mix(canvas, text, 0.055) : mix(surface, text, 0.07)),
    selected: rgbToHex(base === 'light' ? mix(canvas, text, 0.09) : mix(surface, text, 0.13)),
    text: rgbToHex(text),
    textSecondary: rgbToHex(mix(text, canvas, base === 'light' ? 0.38 : 0.34)),
    textTertiary: rgbToHex(mix(text, canvas, base === 'light' ? 0.52 : 0.48)),
    border: rgbToHex(mix(text, canvas, 0.84)),
    borderStrong: rgbToHex(mix(text, canvas, 0.72)),
    accent: rgbToHex(accentHex),
    accentSoft: rgbToHex(mix(canvas, accentHex, base === 'light' ? 0.14 : 0.22)),
  }
}

/** Analyze the chosen image once; its palette is the only thing that reaches the CSS token contract. */
export async function analyzeCustomSkin(dataUrl: string): Promise<CustomSkinAnalysis> {
  const image = await loadImage(dataUrl)
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Custom skin analysis is unavailable')
  context.drawImage(image, 0, 0, size, size)
  const pixels = context.getImageData(0, 0, size, size).data
  let count = 0
  const sum: Rgb = [0, 0, 0]
  let accent: Rgb = LIGHT_FALLBACK_ACCENT
  let accentScore = -1
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3]
    if (alpha < 128) continue
    const pixel: Rgb = [pixels[index], pixels[index + 1], pixels[index + 2]]
    sum[0] += pixel[0]
    sum[1] += pixel[1]
    sum[2] += pixel[2]
    count += 1
    const score = saturation(pixel) * (0.35 + luminance(pixel))
    if (score > accentScore) {
      accentScore = score
      accent = pixel
    }
  }
  if (!count) throw new Error('Custom skin image has no opaque pixels')
  const average: Rgb = [sum[0] / count, sum[1] / count, sum[2] / count]
  const base: CustomSkinBase = luminance(average) > 0.52 ? 'light' : 'dark'
  return {
    palette: customSkinPalette(average, accent, base),
    average: rgbToHex(average),
    accent: rgbToHex(accent),
    width: image.naturalWidth,
    height: image.naturalHeight,
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Custom skin image could not be loaded'))
    image.src = src
  })
}
