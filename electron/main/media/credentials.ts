import { safeStorage } from 'electron'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Holds the API keys for image endpoints outside of settings.
 *
 * Settings travel to the renderer on every window load, so a secret must never
 * live there. Endpoint metadata stays in settings; only the key goes here, and
 * it never leaves the main process — the injected image tool reaches the
 * provider through the capability broker, not with the secret in its env.
 *
 * The file is encrypted with Electron `safeStorage` whenever the OS keychain is
 * available. On a Linux box without a keyring `safeStorage` refuses, and the
 * fallback keeps the file owner-readable only (0600) rather than silently
 * pretending the secret is protected.
 */
export interface SecretCipher {
  available(): boolean
  encrypt(text: string): Buffer
  decrypt(buffer: Buffer): string
}

export const electronSecretCipher: SecretCipher = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (buffer) => safeStorage.decryptString(buffer),
}

/**
 * Image endpoints take an opaque ASCII token. A key pasted together with a
 * console label ("sk-… 日日新") cannot travel in an HTTP header at all: the
 * fetch layer rejects any value above U+00FF with an opaque ByteString error
 * long before the provider sees the call. Fail at both the save boundary and
 * the request boundary with a message that names the offending position.
 */
export function assertUsableMediaKey(key: string, endpointLabel: string): void {
  for (let index = 0; index < key.length; index += 1) {
    const code = key.charCodeAt(index)
    if (code < 0x20 || code > 0x7e) {
      const hex = code.toString(16).toUpperCase().padStart(4, '0')
      throw new TypeError(
        `The API key for ${endpointLabel} contains a non-ASCII character at position ${index + 1} (U+${hex}); paste only the key itself in Settings → Image generation`,
      )
    }
  }
}

interface KeyFile {
  version: 1
  /** `enc:<base64>` when the OS keychain is available, `plain:<key>` otherwise. */
  keys: Record<string, string>
}

export class MediaCredentials {
  private cache: KeyFile | undefined
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly filePath: string, private readonly cipher: SecretCipher = electronSecretCipher) {}

  async has(id: string): Promise<boolean> {
    return Boolean(await this.read(id))
  }

  /** Returns only which endpoints have a key, which is all the renderer may know. */
  async presence(ids: readonly string[]): Promise<Record<string, boolean>> {
    const file = await this.load()
    const presence: Record<string, boolean> = {}
    for (const id of ids) presence[id] = Boolean(file.keys[id])
    return presence
  }

  async set(id: string, key: string): Promise<void> {
    await this.mutate((file) => {
      if (!key) delete file.keys[id]
      else file.keys[id] = this.encode(key)
    })
  }

  async remove(id: string): Promise<void> {
    await this.mutate((file) => { delete file.keys[id] })
  }

  /** Drops keys for endpoints the user deleted, so orphans cannot accumulate. */
  async prune(ids: readonly string[]): Promise<void> {
    const keep = new Set(ids)
    await this.mutate((file) => {
      for (const id of Object.keys(file.keys)) if (!keep.has(id)) delete file.keys[id]
    })
  }

  /** Main-process only: the plaintext key for one endpoint. */
  async read(id: string): Promise<string | undefined> {
    const stored = (await this.load()).keys[id]
    if (!stored) return undefined
    const [kind, value] = [stored.slice(0, stored.indexOf(':')), stored.slice(stored.indexOf(':') + 1)]
    if (kind === 'enc') {
      try {
        return this.cipher.decrypt(Buffer.from(value, 'base64'))
      } catch {
        return undefined
      }
    }
    return kind === 'plain' ? value : undefined
  }

  private encode(key: string): string {
    if (!this.cipher.available()) return `plain:${key}`
    return `enc:${this.cipher.encrypt(key).toString('base64')}`
  }

  private async load(): Promise<KeyFile> {
    if (this.cache) return this.cache
    try {
      const parsed: unknown = JSON.parse(await readFile(this.filePath, 'utf8'))
      const keys = (parsed as KeyFile | undefined)?.keys
      this.cache = { version: 1, keys: typeof keys === 'object' && keys !== null ? { ...keys } : {} }
    } catch {
      this.cache = { version: 1, keys: {} }
    }
    return this.cache
  }

  private mutate(change: (file: KeyFile) => void): Promise<void> {
    const next = this.queue.then(async () => {
      const file = await this.load()
      change(file)
      await mkdir(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      await writeFile(temporary, JSON.stringify(file), { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, this.filePath)
      await chmod(this.filePath, 0o600).catch(() => undefined)
    })
    this.queue = next.catch(() => undefined)
    return next
  }
}
