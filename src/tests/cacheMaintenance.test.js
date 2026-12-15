import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync, utimesSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pruneArchives, pruneOldestDirs } from '../main/services/cacheMaintenance.js'

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fivesync-cache-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('pruneArchives', () => {
  it('keeps the two newest archives', () => {
    for (const name of ['38000.7z', '38790.7z', '38435.7z', 'notes.txt']) {
      writeFileSync(join(dir, name), 'x')
    }
    const removed = pruneArchives(dir, 2)
    expect(removed).toEqual(['38000.7z'])
    expect(existsSync(join(dir, '38790.7z'))).toBe(true)
    expect(existsSync(join(dir, '38435.7z'))).toBe(true)
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true)
  })

  it('prunes old linux archives the same way', () => {
    for (const name of ['38000.tar.xz', '38790.tar.xz', '38435.tar.xz']) {
      writeFileSync(join(dir, name), 'x')
    }
    const removed = pruneArchives(dir, 2)
    expect(removed).toEqual(['38000.tar.xz'])
    expect(existsSync(join(dir, '38790.tar.xz'))).toBe(true)
  })
})

describe('pruneOldestDirs', () => {
  it('keeps the two newest backup folders', () => {
    const base = Date.now()
    ;['old', 'mid', 'new'].forEach((name, i) => {
      const full = join(dir, name)
      mkdirSync(full)
      const t = new Date(base + i * 1000)
      utimesSync(full, t, t)
    })
    const removed = pruneOldestDirs(dir, 2)
    expect(removed).toEqual(['old'])
    expect(existsSync(join(dir, 'new'))).toBe(true)
    expect(existsSync(join(dir, 'mid'))).toBe(true)
  })
})
