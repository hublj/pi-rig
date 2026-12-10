import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** User-data folders written before the app was renamed to PiRig. */
const LEGACY_DIR_NAMES = ['GooeyPi', 'gooeypi']
/** Files worth carrying across the rename; caches and browser data rebuild themselves. */
const MIGRATED_FILES = ['prime-work-state-v4.json', 'prime-work-state.json', 'agent-message-signing.key']

/**
 * Copies desktop state from a pre-rename user-data folder once. Runs before the
 * state store opens, never deletes the legacy folder, and treats a partially
 * copied file set as non-fatal so a failed migration cannot block startup.
 */
export function migrateLegacyUserData(appDataPath: string, userDataPath: string): void {
  if (existsSync(join(userDataPath, MIGRATED_FILES[0]))) return
  for (const name of LEGACY_DIR_NAMES) {
    const legacy = join(appDataPath, name)
    if (legacy === userDataPath || !existsSync(join(legacy, MIGRATED_FILES[0]))) continue
    try {
      mkdirSync(userDataPath, { recursive: true })
      for (const file of MIGRATED_FILES) {
        const source = join(legacy, file)
        const target = join(userDataPath, file)
        if (existsSync(source) && !existsSync(target)) copyFileSync(source, target)
      }
      console.info(`PiRig migrated desktop state from ${legacy}`)
    } catch (error) {
      console.warn(`PiRig could not migrate desktop state from ${legacy}:`, error)
    }
    return
  }
}
