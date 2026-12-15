import axios from 'axios'

// runtime.fivem.net no longer lists builds; the official list now lives on the docs site.
export const BUILDS_URL =
  'https://docs.fivem.net/docs/server-download/?platform=legacy&os=windows&branch=latest'

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache'
}

async function fetchWithRetry(url, options = {}, retries = 3, delayMs = 1500) {
  let lastErr
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await axios.get(url, {
        ...options,
        headers: { ...HEADERS, ...(options.headers || {}) }
      })
    } catch (err) {
      lastErr = err
      if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs * attempt))
    }
  }
  throw lastErr
}

/**
 * Extract the Next.js page data (`__NEXT_DATA__`) from the docs page HTML.
 */
function parseNextData(html) {
  const match = String(html).match(
    /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i
  )
  if (!match) throw new Error('Unexpected response from docs.fivem.net (no page data found)')
  try {
    return JSON.parse(match[1])
  } catch {
    throw new Error('Unexpected response from docs.fivem.net (invalid page data)')
  }
}

/**
 * Turn the docs-page entries ({ subtitle: "build 38790", downloadURL }) into build objects.
 * Exported for testing.
 */
export function parseBuildEntries(entries, channel = 'latest') {
  const builds = []
  for (const entry of entries || []) {
    const num = String(entry?.subtitle || '').match(/build\s+(\d+)/i)
    if (!num || !entry.downloadURL) continue
    builds.push({
      buildNumber: parseInt(num[1], 10),
      buildHash: null,
      buildId: num[1],
      downloadUrl: entry.downloadURL,
      channel
    })
  }
  return builds
}

function collectPlatform(legacy, platform) {
  const recommendedNumbers = new Set(
    parseBuildEntries(legacy.recommended?.[platform], 'recommended').map((b) => b.buildNumber)
  )
  const byNumber = new Map()
  for (const channel of ['latest', 'recommended']) {
    for (const b of parseBuildEntries(legacy[channel]?.[platform], channel)) {
      const existing = byNumber.get(b.buildNumber)
      if (!existing) {
        byNumber.set(b.buildNumber, {
          ...b,
          platform,
          recommended: recommendedNumbers.has(b.buildNumber)
        })
      } else if (recommendedNumbers.has(b.buildNumber)) {
        existing.recommended = true
      }
    }
  }
  return [...byNumber.values()]
}

/**
 * Windows and Linux legacy builds from the docs page.
 * The same build number can exist for both platforms with different download URLs.
 * Exported for testing.
 */
export function parseBuildList(html) {
  const data = parseNextData(html)
  const legacy = data?.props?.pageProps?.legacy
  if (!legacy) throw new Error('Unexpected response from docs.fivem.net (no legacy builds)')

  return [...collectPlatform(legacy, 'windows'), ...collectPlatform(legacy, 'linux')]
    .sort((a, b) => b.buildNumber - a.buildNumber || a.platform.localeCompare(b.platform))
}

export function serverPlatform(server) {
  return server?.platform === 'linux' ? 'linux' : 'windows'
}

/**
 * Pick the build a server should install.
 * Pinned mode wins. Otherwise Recommended follows the stable build and every
 * other channel (including "optional") follows the newest latest build.
 */
export function selectTargetBuild(builds, server) {
  const platform = serverPlatform(server)
  const pool = builds.filter((b) => (b.platform || 'windows') === platform)
  const mode = server?.update_mode || 'latest'
  if (mode === 'pinned') {
    const wanted = parseBuildNumber(server?.pinned_build)
    const build = wanted === null ? null : pool.find((b) => b.buildNumber === wanted) || null
    return { build, mode: 'pinned' }
  }
  if (server?.artifact_channel === 'recommended') {
    return { build: pool.find((b) => b.recommended) || null, mode: 'recommended' }
  }
  return {
    build: pool.find((b) => b.channel === 'latest') || pool[0] || null,
    mode: 'latest'
  }
}

/** Newest builds per platform, always keeping the recommended one, for the pin dropdown. */
export function buildsForPicker(builds, keep = 40) {
  const picked = []
  for (const platform of ['windows', 'linux']) {
    const group = builds
      .filter((b) => (b.platform || 'windows') === platform)
      .sort((a, b) => b.buildNumber - a.buildNumber)
    const chosen = new Map()
    for (const build of group.filter((b) => b.recommended)) chosen.set(build.buildNumber, build)
    for (const build of group.filter((b) => !b.recommended).slice(0, keep)) chosen.set(build.buildNumber, build)
    picked.push(...chosen.values())
  }
  return picked.sort((a, b) => b.buildNumber - a.buildNumber || a.platform.localeCompare(b.platform))
}

/** Cache file name for a build, keeping .7z / .tar.xz / .zip from the download URL. */
export function archiveFileName(build) {
  const leaf = decodeURIComponent(String(build?.downloadUrl || '').split('/').pop()?.split('?')[0] || '')
  const lower = leaf.toLowerCase()
  const ext = lower.endsWith('.tar.xz') ? '.tar.xz' : lower.endsWith('.zip') ? '.zip' : '.7z'
  return `${build.buildNumber}${ext}`
}

export async function fetchRemoteBuildList() {
  const response = await fetchWithRetry(BUILDS_URL, { timeout: 20000 })
  return parseBuildList(response.data)
}

export async function getLatestBuild() {
  const builds = await fetchRemoteBuildList()
  return builds.length > 0 ? builds[0] : null
}

export async function getBuildById(buildId, platform = 'windows') {
  const builds = await fetchRemoteBuildList()
  // Match on build number so legacy ids ("38000-<git sha>") still resolve.
  const wanted = parseBuildNumber(buildId)
  if (wanted === null) return null
  const os = platform === 'linux' ? 'linux' : 'windows'
  return builds.find((b) => b.buildNumber === wanted && (b.platform || 'windows') === os) || null
}

export function parseBuildNumber(buildId) {
  if (!buildId) return null
  const match = String(buildId).match(/^(\d+)/)
  return match ? parseInt(match[1], 10) : null
}

export function compareBuildNumbers(localBuild, remoteBuild) {
  const local = parseBuildNumber(localBuild)
  const remote = parseBuildNumber(remoteBuild)
  if (local === null || remote === null) return null
  return remote - local
}

export async function resolveTargetBuild(server) {
  const builds = await fetchRemoteBuildList()
  const { build, mode } = selectTargetBuild(builds, server)

  if (mode === 'pinned') {
    if (!server?.pinned_build)
      throw new Error('Pinned mode selected but no pinned build specified')
    if (!build)
      throw new Error(`Pinned build "${server.pinned_build}" not found on remote feed`)
    return { build, mode }
  }

  if (!build) {
    throw new Error(
      mode === 'recommended'
        ? 'No recommended build found on docs.fivem.net'
        : 'Could not fetch remote build list'
    )
  }
  return { build, mode }
}
