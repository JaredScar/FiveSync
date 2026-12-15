import { readdirSync, rmSync, statSync } from 'fs'
import { join } from 'path'
import { parseBuildNumber } from './connector'

function isArchive(name) {
  const lower = name.toLowerCase()
  return lower.endsWith('.7z') || lower.endsWith('.tar.xz') || lower.endsWith('.zip')
}

/** Delete all but the newest `keep` artifact archives in a server cache directory. */
export function pruneArchives(cacheDir, keep = 2) {
  let names
  try {
    names = readdirSync(cacheDir)
  } catch {
    return []
  }
  const ranked = names
    .filter(isArchive)
    .map((name) => ({ name, n: parseBuildNumber(name) ?? -1 }))
    .sort((a, b) => b.n - a.n)
  const removed = []
  for (const extra of ranked.slice(keep)) {
    rmSync(join(cacheDir, extra.name), { force: true })
    removed.push(extra.name)
  }
  return removed
}

/** Delete all but the newest `keep` subdirectories, by modification time. */
export function pruneOldestDirs(parentDir, keep = 2) {
  let names
  try {
    names = readdirSync(parentDir)
  } catch {
    return []
  }
  const dirs = names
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
  const removed = []
  for (const extra of dirs.slice(keep)) {
    rmSync(extra.full, { recursive: true, force: true })
    removed.push(extra.name)
  }
  return removed
}
