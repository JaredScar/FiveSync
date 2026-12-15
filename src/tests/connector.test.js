import { describe, it, expect } from 'vitest'
import {
  parseBuildNumber,
  compareBuildNumbers,
  parseBuildList,
  parseBuildEntries,
  selectTargetBuild,
  archiveFileName,
  buildsForPicker
} from '../main/services/connector.js'

const entry = (n, guid) => ({
  displayName: 'server.7z',
  subtitle: `build ${n}`,
  downloadURL: `https://cfx-downloads.akamaized.net/prod/${guid}/server.7z`
})

const pageHtml = (legacy) =>
  `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { legacy, enhanced: {} } }
  })}</script></body></html>`

describe('parseBuildList (docs.fivem.net)', () => {
  const legacy = {
    latest: { windows: [entry(38790, 'a'), entry(38788, 'b'), entry(38435, 'c')], linux: [] },
    recommended: { windows: [entry(38435, 'c')], linux: [] }
  }

  it('returns windows builds sorted newest first and de-duplicated', () => {
    const builds = parseBuildList(pageHtml(legacy))
    expect(builds.map((b) => b.buildNumber)).toEqual([38790, 38788, 38435])
  })

  it('uses the build number as buildId and keeps the download url', () => {
    const [first] = parseBuildList(pageHtml(legacy))
    expect(first.buildId).toBe('38790')
    expect(first.downloadUrl).toBe('https://cfx-downloads.akamaized.net/prod/a/server.7z')
  })

  it('includes recommended builds missing from the latest list', () => {
    const builds = parseBuildList(
      pageHtml({ latest: { windows: [entry(38790, 'a')] }, recommended: { windows: [entry(38435, 'c')] } })
    )
    expect(builds.map((b) => b.buildNumber)).toEqual([38790, 38435])
  })

  it('throws when the page has no embedded data', () => {
    expect(() => parseBuildList('<html></html>')).toThrow(/docs\.fivem\.net/)
  })

  it('throws when legacy builds are missing', () => {
    expect(() => parseBuildList(pageHtml(undefined))).toThrow(/legacy/)
  })

  it('marks the recommended build even when it is also in the latest list', () => {
    const builds = parseBuildList(pageHtml(legacy))
    expect(builds.find((b) => b.buildNumber === 38435).recommended).toBe(true)
    expect(builds.find((b) => b.buildNumber === 38790).recommended).toBe(false)
  })

  it('follows the recommended channel instead of the newest build', () => {
    const builds = parseBuildList(pageHtml(legacy))
    const picked = selectTargetBuild(builds, { update_mode: 'latest', artifact_channel: 'recommended' })
    expect(picked.mode).toBe('recommended')
    expect(picked.build.buildNumber).toBe(38435)
  })

  it('follows the newest build on the latest channel', () => {
    const builds = parseBuildList(pageHtml(legacy))
    const picked = selectTargetBuild(builds, { update_mode: 'latest', artifact_channel: 'latest' })
    expect(picked.mode).toBe('latest')
    expect(picked.build.buildNumber).toBe(38790)
  })

  it('downloads the linux archive when the server platform is linux', () => {
    const linux = (n, guid) => ({
      displayName: 'fx.tar.xz',
      subtitle: `build ${n}`,
      downloadURL: `https://cfx-downloads.akamaized.net/prod/${guid}/fx.tar.xz`
    })
    const builds = parseBuildList(pageHtml({
      latest: { windows: [entry(38790, 'a')], linux: [linux(38790, 'L'), linux(38435, 'R')] },
      recommended: { windows: [entry(38435, 'c')], linux: [linux(38435, 'R')] }
    }))
    const windows = selectTargetBuild(builds, { platform: 'windows', artifact_channel: 'latest' })
    const linuxLatest = selectTargetBuild(builds, { platform: 'linux', artifact_channel: 'latest' })
    const linuxRecommended = selectTargetBuild(builds, { platform: 'linux', artifact_channel: 'recommended' })
    expect(windows.build.downloadUrl).toContain('/server.7z')
    expect(linuxLatest.build.downloadUrl).toContain('/fx.tar.xz')
    expect(linuxLatest.build.buildNumber).toBe(38790)
    expect(linuxRecommended.build.buildNumber).toBe(38435)
    expect(archiveFileName(linuxLatest.build)).toBe('38790.tar.xz')
    expect(archiveFileName(windows.build)).toBe('38790.7z')
  })

  it('keeps the recommended build in the picker even when it is older than the cap', () => {
    const many = Array.from({ length: 45 }, (_, i) => ({
      buildNumber: 40000 - i,
      platform: 'linux',
      recommended: false,
      channel: 'latest'
    }))
    many.push({ buildNumber: 100, platform: 'linux', recommended: true, channel: 'recommended' })
    const picked = buildsForPicker(many, 40)
    expect(picked.some((b) => b.buildNumber === 100)).toBe(true)
    expect(picked.filter((b) => b.platform === 'linux').length).toBe(41)
  })

  it('lets a pinned build override the channel', () => {
    const builds = parseBuildList(pageHtml(legacy))
    const picked = selectTargetBuild(builds, { update_mode: 'pinned', pinned_build: '38788', artifact_channel: 'recommended' })
    expect(picked.mode).toBe('pinned')
    expect(picked.build.buildNumber).toBe(38788)
  })

  it('skips malformed entries', () => {
    const out = parseBuildEntries([{ subtitle: 'nope', downloadURL: 'x' }, { subtitle: 'build 5' }, entry(7, 'z')])
    expect(out.map((b) => b.buildNumber)).toEqual([7])
  })
})

describe('parseBuildNumber', () => {
  it('extracts number from full build id', () => {
    expect(parseBuildNumber('7290-abcd1234')).toBe(7290)
  })

  it('extracts number from plain build number string', () => {
    expect(parseBuildNumber('7295')).toBe(7295)
  })

  it('returns null for null input', () => {
    expect(parseBuildNumber(null)).toBeNull()
  })

  it('returns null for undefined input', () => {
    expect(parseBuildNumber(undefined)).toBeNull()
  })

  it('returns null for non-numeric string', () => {
    expect(parseBuildNumber('abcdef')).toBeNull()
  })

  it('handles numeric input directly', () => {
    expect(parseBuildNumber(7300)).toBe(7300)
  })
})

describe('compareBuildNumbers', () => {
  it('returns positive when remote is newer', () => {
    expect(compareBuildNumbers('7290-abc', '7295-def')).toBe(5)
  })

  it('returns zero when builds are the same', () => {
    expect(compareBuildNumbers('7295-abc', '7295-def')).toBe(0)
  })

  it('returns negative when local is ahead of remote', () => {
    expect(compareBuildNumbers('7295-abc', '7290-def')).toBe(-5)
  })

  it('returns null when local build is null', () => {
    expect(compareBuildNumbers(null, '7295')).toBeNull()
  })

  it('returns null when remote build is null', () => {
    expect(compareBuildNumbers('7290', null)).toBeNull()
  })
})
