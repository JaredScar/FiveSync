import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, utimesSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { newestBackup, backupBuildFromName } from '../main/services/backupFiles.js'

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fivesync-backup-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('newestBackup', () => {
  it('returns the newest folder and its build number', () => {
    const older = join(dir, '2026-01-01T00-00-00-000Z-build-38000')
    const newer = join(dir, '2026-06-01T00-00-00-000Z-build-38790')
    mkdirSync(older)
    mkdirSync(newer)
    utimesSync(older, new Date(2026, 0, 1), new Date(2026, 0, 1))
    utimesSync(newer, new Date(2026, 5, 1), new Date(2026, 5, 1))
    const picked = newestBackup(dir)
    expect(picked.name).toBe('2026-06-01T00-00-00-000Z-build-38790')
    expect(backupBuildFromName(picked.name)).toBe('38790')
  })

  it('returns null when there is no backup', () => {
    expect(newestBackup(join(dir, 'missing'))).toBeNull()
  })
})
