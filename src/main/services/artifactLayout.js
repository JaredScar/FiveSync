import { readdirSync } from 'fs'
import { join } from 'path'

export function expectedServerBinary(platform) {
  return platform === 'linux' ? 'run.sh' : 'FXServer.exe'
}

/** Look a few folders down for the server launcher. Returns its path, or null. */
export function findServerBinary(root, platform) {
  const want = expectedServerBinary(platform).toLowerCase()

  function walk(dir, depth) {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return null
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === want) return join(dir, entry.name)
    }
    if (depth >= 3) return null
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = walk(join(dir, entry.name), depth + 1)
      if (found) return found
    }
    return null
  }

  return walk(root, 0)
}

export function findTarArchive(root) {
  function walk(dir, depth) {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return null
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.tar')) return join(dir, entry.name)
    }
    if (depth >= 2) return null
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = walk(join(dir, entry.name), depth + 1)
      if (found) return found
    }
    return null
  }
  return walk(root, 0)
}
