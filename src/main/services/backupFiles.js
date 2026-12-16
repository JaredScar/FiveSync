import { readdirSync, statSync } from 'fs'
import { join } from 'path'

export function backupBuildFromName(name) {
  const match = String(name || '').match(/-build-(\d+)$/)
  return match ? match[1] : null
}

/** Backup folders under a server backup directory, newest first. */
export function listBackupDirs(parentDir) {
  let names
  try {
    names = readdirSync(parentDir)
  } catch {
    return []
  }
  return names
    .map((name) => {
      const full = join(parentDir, name)
      try {
        const st = statSync(full)
        return st.isDirectory() ? { name, full, mtime: st.mtimeMs } : null
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime)
}

export function newestBackup(parentDir) {
  return listBackupDirs(parentDir)[0] || null
}
