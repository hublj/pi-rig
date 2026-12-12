import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { renameWithWindowsRetry } from '../lib/durable-write'
import { errorCode, isRecord } from '../validation'
import type { AppSettings } from '../../../src/types/api'
import type { DurableStateFile, JsonStateStoreFileSystem } from './durable-file'
import { parseSettings } from './settings-schema'

/** Settings-only snapshot kept beside the authoritative state file. */
export const SETTINGS_BACKUP_FILENAME = 'settings-backup.json'
const SETTINGS_BACKUP_SCHEMA_VERSION = 1
const MAX_SETTINGS_BACKUP_BYTES = 512 * 1024

interface SettingsBackupDocument {
  schemaVersion: typeof SETTINGS_BACKUP_SCHEMA_VERSION
  savedAt: string
  settings: AppSettings
}

/**
 * Reads the settings snapshot. A missing, oversized, unreadable or malformed
 * snapshot is never an error: it only means startup falls back to the
 * authoritative state (or the defaults when that is gone too).
 */
export function readSettingsBackup(filePath: string): AppSettings | null {
  try {
    if (statSync(filePath).size > MAX_SETTINGS_BACKUP_BYTES) return null
    const raw: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!isRecord(raw) || raw.schemaVersion !== SETTINGS_BACKUP_SCHEMA_VERSION || !isRecord(raw.settings)) return null
    return parseSettings(raw.settings)
  } catch (error) {
    // ENOENT is the normal first-run case; anything else must not block startup.
    if (errorCode(error) !== 'ENOENT') {
      console.warn(`PiRig ignored an unreadable settings snapshot at ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
    }
    return null
  }
}

/** Atomically replaces the snapshot so a torn write can never seed a half state. */
export async function writeSettingsBackup(
  filePath: string,
  settings: AppSettings,
  durable: DurableStateFile,
  fileSystem: JsonStateStoreFileSystem,
  platform: NodeJS.Platform,
): Promise<void> {
  const document: SettingsBackupDocument = {
    schemaVersion: SETTINGS_BACKUP_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    settings,
  }
  const serialized = `${JSON.stringify(document, null, 2)}\n`
  const temp = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  let created = false
  try {
    await durable.writeDurableFile(temp, serialized, 'w')
    created = true
    await renameWithWindowsRetry((from, to) => fileSystem.rename(from, to), temp, filePath, platform)
  } finally {
    if (created) await durable.unlinkIfExists(temp)
  }
}
