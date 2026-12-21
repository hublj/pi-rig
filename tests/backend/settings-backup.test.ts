import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CURRENT_DESKTOP_STATE_FILENAME, defaultSettings, JsonStateStore } from '../../electron/main/store'
import { readSettingsBackup, SETTINGS_BACKUP_FILENAME } from '../../electron/main/store/settings-backup'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function makeDirectory(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pirig-settings-backup-'))
  dirs.push(dir)
  return dir
}

function savedSettings(path: string) {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { settings: Record<string, unknown> }
  return {
    inspectorOpen: raw.settings.inspectorOpen,
    residentSessions: raw.settings.residentSessions,
    compactThreshold: raw.settings.compactThreshold,
    compactKeepTurns: raw.settings.compactKeepTurns,
    compactTokenCap: raw.settings.compactTokenCap,
  }
}

describe('settings snapshot', () => {
  it('restores General settings when the authoritative state file is gone', async () => {
    const dir = makeDirectory()
    const statePath = join(dir, CURRENT_DESKTOP_STATE_FILENAME)
    const snapshotPath = join(dir, SETTINGS_BACKUP_FILENAME)
    const store = new JsonStateStore(statePath)

    await store.update((state) => {
      state.settings.inspectorOpen = true
      state.settings.residentSessions = 1
      state.settings.compactThreshold = 90
      state.settings.compactKeepTurns = 3
      state.settings.compactTokenCap = 30_000
    })

    expect(existsSync(snapshotPath)).toBe(true)
    const snapshot = readSettingsBackup(snapshotPath)
    expect(snapshot).toMatchObject({ inspectorOpen: true, residentSessions: 1, compactThreshold: 90, compactKeepTurns: 3, compactTokenCap: 30_000 })

    // Simulates a wipe, a quarantine reset, or a future schema break that drops state.
    rmSync(statePath)
    const recovered = new JsonStateStore(statePath)
    await recovered.ready()
    expect(recovered.getSettings()).toMatchObject({ inspectorOpen: true, residentSessions: 1, compactThreshold: 90, compactKeepTurns: 3, compactTokenCap: 30_000 })
    expect(savedSettings(statePath)).toEqual({ inspectorOpen: true, residentSessions: 1, compactThreshold: 90, compactKeepTurns: 3, compactTokenCap: 30_000 })
  })

  it('never lets an unreadable snapshot override or block a readable state file', async () => {
    const dir = makeDirectory()
    const statePath = join(dir, CURRENT_DESKTOP_STATE_FILENAME)
    writeFileSync(statePath, JSON.stringify({
      version: 4,
      projects: [],
      settings: { ...defaultSettings(), theme: 'dark', residentSessions: 6 },
      archivedSessions: [],
      dismissedProjectPaths: [],
      schedules: [],
    }))
    writeFileSync(join(dir, SETTINGS_BACKUP_FILENAME), '{"schemaVersion":1,"settings":')

    const store = new JsonStateStore(statePath)
    await store.ready()
    expect(store.getSettings()).toMatchObject({ theme: 'dark', residentSessions: 6 })
  })

  it('writes a default snapshot on a fresh install so later changes always have a base', async () => {
    const dir = makeDirectory()
    const statePath = join(dir, CURRENT_DESKTOP_STATE_FILENAME)
    const store = new JsonStateStore(statePath)
    await store.ready()

    expect(existsSync(join(dir, SETTINGS_BACKUP_FILENAME))).toBe(true)
    expect(readSettingsBackup(join(dir, SETTINGS_BACKUP_FILENAME))).toMatchObject({ residentSessions: defaultSettings().residentSessions })
  })

  it('keeps the snapshot in step with every settings change', async () => {
    const dir = makeDirectory()
    const statePath = join(dir, CURRENT_DESKTOP_STATE_FILENAME)
    const snapshotPath = join(dir, SETTINGS_BACKUP_FILENAME)
    const store = new JsonStateStore(statePath)

    await store.update((state) => { state.settings.compactThreshold = 70 })
    expect(readSettingsBackup(snapshotPath)?.compactThreshold).toBe(70)

    await store.update((state) => { state.settings.compactThreshold = 0 })
    expect(readSettingsBackup(snapshotPath)?.compactThreshold).toBe(0)
  })
})
