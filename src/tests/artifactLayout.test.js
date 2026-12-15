import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { findServerBinary, findTarArchive, expectedServerBinary } from '../main/services/artifactLayout.js'

let dir

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fivesync-layout-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('findServerBinary', () => {
  it('finds FXServer.exe a folder down and ignores a linux script', () => {
    const nested = join(dir, 'server')
    mkdirSync(nested)
    writeFileSync(join(nested, 'FXServer.exe'), 'x')
    writeFileSync(join(dir, 'run.sh'), 'x')
    expect(findServerBinary(dir, 'windows')).toBe(join(nested, 'FXServer.exe'))
    expect(expectedServerBinary('windows')).toBe('FXServer.exe')
  })

  it('finds run.sh for a linux artifact and does not accept FXServer.exe', () => {
    mkdirSync(join(dir, 'alpine'))
    writeFileSync(join(dir, 'alpine', 'run.sh'), 'x')
    writeFileSync(join(dir, 'FXServer.exe'), 'x')
    expect(findServerBinary(dir, 'linux')).toBe(join(dir, 'alpine', 'run.sh'))
  })

  it('returns null when the launcher is missing', () => {
    writeFileSync(join(dir, 'readme.txt'), 'x')
    expect(findServerBinary(dir, 'windows')).toBeNull()
  })

  it('finds an inner tar left by a first-pass xz extract', () => {
    mkdirSync(join(dir, 'inner'))
    writeFileSync(join(dir, 'inner', 'fx.tar'), 'x')
    expect(findTarArchive(dir)).toBe(join(dir, 'inner', 'fx.tar'))
  })
})
