import { app, nativeImage, Notification, type BrowserWindow } from 'electron'
import { deflateSync } from 'node:zlib'
import type { AppSettings, TurnCompleteNotificationInput, TurnCompleteNotificationResult } from '../../src/types/api'

const NOTIFICATION_TITLE_LIMIT = 120
const NOTIFICATION_BODY_LIMIT = 240
/** Windows toasts linger in the notification center unless the app dismisses them. */
export const COMPLETION_NOTIFICATION_TIMEOUT_MS = 30_000
const WINDOWS_APP_USER_MODEL_ID = 'app.pirig.desktop'

/** Marks the process as PiRig on Windows so toasts carry the app's identity after install. */
export function applyWindowsAppUserModelId(platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32') return
  try { app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID) } catch { /* Notifications fall back to the OS default. */ }
}

interface CompletionNotificationHandle {
  on(event: 'click' | 'close' | 'failed', listener: () => void): unknown
  show(): void
  close?(): void
}

export interface TurnNotificationDeps {
  getWindow(): BrowserWindow | null
  getSettings(): Pick<AppSettings, 'turnNotifications'>
  /** Brings the app forward and asks the renderer to open this session. */
  openSession(sessionFile: string): void
  platform?: NodeJS.Platform
  notificationSupported?(): boolean
  createNotification?(options: { title: string; body: string }): CompletionNotificationHandle
}

interface PendingCompletion {
  title: string
  body: string
}

function liveWindow(window: BrowserWindow | null): BrowserWindow | null {
  return window && !window.isDestroyed() ? window : null
}

function cleanText(value: string, max: number): string {
  let result = ''
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code < 32 || code === 127) continue
    result += character
  }
  return result.trim().slice(0, max)
}

/**
 * Completion reminders outside the visible chat: one taskbar count per finished
 * session, one system toast, and a chime requested by the renderer when the
 * call reports that an alert was raised.
 */
export class TurnNotificationService {
  private readonly pending = new Map<string, PendingCompletion>()
  private readonly live = new Map<CompletionNotificationHandle, () => void>()
  private readonly platform: NodeJS.Platform

  constructor(private readonly deps: TurnNotificationDeps) {
    this.platform = deps.platform ?? process.platform
  }

  get count(): number { return this.pending.size }

  turnComplete(input: TurnCompleteNotificationInput): TurnCompleteNotificationResult {
    if (!this.deps.getSettings().turnNotifications) return { alert: false }
    const window = liveWindow(this.deps.getWindow())
    // The chat on screen with the window focused is its own reminder.
    if (input.visible && window?.isFocused() === true) return { alert: false }
    const title = cleanText(input.title, NOTIFICATION_TITLE_LIMIT) || 'PiRig'
    const body = cleanText(input.body, NOTIFICATION_BODY_LIMIT)
    this.pending.set(input.sessionFile, { title, body })
    this.refreshBadge()
    this.show(title, body, input.sessionFile)
    return { alert: true }
  }

  clear(): boolean {
    this.pending.clear()
    this.refreshBadge()
    return true
  }

  acknowledge(sessionFile: string): boolean {
    if (this.pending.delete(sessionFile)) this.refreshBadge()
    return true
  }

  dispose(): void {
    this.pending.clear()
    for (const [notification, forget] of [...this.live]) {
      forget()
      try { notification.close?.() } catch { /* The toast may already be gone. */ }
    }
    this.live.clear()
  }

  private show(title: string, body: string, sessionFile: string): void {
    const supported = this.deps.notificationSupported ? this.deps.notificationSupported() : Notification.isSupported()
    if (!supported) return
    try {
      const notification = this.deps.createNotification
        ? this.deps.createNotification({ title, body })
        : new Notification({ title, body, silent: true })
      let timer: ReturnType<typeof setTimeout> | null = null
      const forget = (): void => {
        if (timer !== null) { clearTimeout(timer); timer = null }
        this.live.delete(notification)
      }
      this.live.set(notification, forget)
      notification.on('close', forget)
      notification.on('failed', forget)
      notification.on('click', () => {
        forget()
        if (this.pending.delete(sessionFile)) this.refreshBadge()
        this.deps.openSession(sessionFile)
      })
      notification.show()
      timer = setTimeout(() => {
        forget()
        try { notification.close?.() } catch { /* The toast may already be gone. */ }
      }, COMPLETION_NOTIFICATION_TIMEOUT_MS)
      timer.unref?.()
    } catch (error) {
      console.warn('PiRig completion notification failed:', error instanceof Error ? error.message : error)
    }
  }

  private refreshBadge(): void {
    const count = this.pending.size
    if (this.platform === 'win32') {
      const window = liveWindow(this.deps.getWindow())
      if (!window) return
      try {
        const icon = count > 0 ? nativeImage.createFromBuffer(badgePng(count)) : null
        window.setOverlayIcon(icon, count > 0 ? `${count} finished` : '')
      } catch (error) {
        console.warn('PiRig taskbar badge failed:', error instanceof Error ? error.message : error)
      }
      return
    }
    try { app.setBadgeCount(count) } catch { /* Platforms without a dock badge simply skip it. */ }
  }
}

const BADGE_SIZE = 32
const BADGE_FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
}

/** A 32×32 transparent PNG: red disc with the count in white, capped at 9+. */
export function badgePng(count: number): Buffer {
  const rounded = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1
  const label = rounded > 9 ? '9+' : String(rounded)
  const pixels = Buffer.alloc(BADGE_SIZE * BADGE_SIZE * 4)
  const paint = (x: number, y: number, red: number, green: number, blue: number, alpha: number): void => {
    if (x < 0 || y < 0 || x >= BADGE_SIZE || y >= BADGE_SIZE) return
    const offset = (y * BADGE_SIZE + x) * 4
    const nextAlpha = alpha / 255
    const existing = pixels[offset + 3] / 255
    const outAlpha = nextAlpha + existing * (1 - nextAlpha)
    if (outAlpha <= 0) return
    pixels[offset] = Math.round((red * nextAlpha + pixels[offset] * existing * (1 - nextAlpha)) / outAlpha)
    pixels[offset + 1] = Math.round((green * nextAlpha + pixels[offset + 1] * existing * (1 - nextAlpha)) / outAlpha)
    pixels[offset + 2] = Math.round((blue * nextAlpha + pixels[offset + 2] * existing * (1 - nextAlpha)) / outAlpha)
    pixels[offset + 3] = Math.round(outAlpha * 255)
  }
  // Badge disc, with a one-pixel soft edge instead of a jagged aliased ring.
  const center = (BADGE_SIZE - 1) / 2
  const radius = BADGE_SIZE / 2 - 1
  for (let y = 0; y < BADGE_SIZE; y++) {
    for (let x = 0; x < BADGE_SIZE; x++) {
      const distance = Math.hypot(x - center, y - center)
      const coverage = Math.max(0, Math.min(1, radius - distance + 0.5))
      if (coverage > 0) paint(x, y, 229, 72, 77, Math.round(coverage * 255))
    }
  }
  const scale = label.length === 1 ? 3 : 2
  const textWidth = label.length * 5 * scale + (label.length - 1) * scale
  const textHeight = 7 * scale
  const startX = Math.round((BADGE_SIZE - textWidth) / 2)
  const startY = Math.round((BADGE_SIZE - textHeight) / 2)
  for (let index = 0; index < label.length; index++) {
    const glyph = BADGE_FONT[label[index]!]
    const originX = startX + index * 6 * scale
    for (let row = 0; row < glyph.length; row++) {
      for (let column = 0; column < glyph[row]!.length; column++) {
        if (glyph[row]![column] !== '1') continue
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) paint(originX + column * scale + dx, startY + row * scale + dy, 255, 255, 255, 255)
        }
      }
    }
  }
  const stride = BADGE_SIZE * 4 + 1
  const raw = Buffer.alloc(stride * BADGE_SIZE)
  for (let y = 0; y < BADGE_SIZE; y++) {
    raw[y * stride] = 0
    pixels.copy(raw, y * stride + 1, y * BADGE_SIZE * 4, (y + 1) * BADGE_SIZE * 4)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(BADGE_SIZE, 0)
  header.writeUInt32BE(BADGE_SIZE, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let value = n
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[n] = value >>> 0
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0)
  return Buffer.concat([length, typeBytes, data, checksum])
}