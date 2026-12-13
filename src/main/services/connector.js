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

/**
 * Extract the Windows legacy (FiveM/RedM) build list from the docs page HTML.
 * Combines the "latest" and "recommended" branches, de-duplicated and sorted newest first.
 * Exported for testing.
 */
export function parseBuildList(html) {
  const data = parseNextData(html)
  const legacy = data?.props?.pageProps?.legacy
  if (!legacy) throw new Error('Unexpected response from docs.fivem.net (no legacy builds)')

  const byNumber = new Map()
  for (const channel of ['latest', 'recommended']) {
    for (const b of parseBuildEntries(legacy[channel]?.windows, channel)) {
      if (!byNumber.has(b.buildNumber)) byNumber.set(b.buildNumber, b)
    }
  }
  return [...byNumber.values()].sort((a, b) => b.buildNumber - a.buildNumber)
}

export async function fetchRemoteBuildList() {
  const response = await fetchWithRetry(BUILDS_URL, { timeout: 20000 })
  return parseBuildList(response.data)
}

export async function getLatestBuild() {
  const builds = await fetchRemoteBuildList()
  return builds.length > 0 ? builds[0] : null
}

export async function getBuildById(buildId) {
  const builds = await fetchRemoteBuildList()
  // Match on build number so legacy ids ("38000-<git sha>") still resolve.
  const wanted = parseBuildNumber(buildId)
  if (wanted === null) return null
  return builds.find((b) => b.buildNumber === wanted) || null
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
  const mode = server.update_mode || 'latest'

  if (mode === 'pinned') {
    if (!server.pinned_build)
      throw new Error('Pinned mode selected but no pinned build specified')
    const build = await getBuildById(server.pinned_build)
    if (!build)
      throw new Error(`Pinned build "${server.pinned_build}" not found on remote feed`)
    return { build, mode: 'pinned' }
  }

  const latest = await getLatestBuild()
  if (!latest) throw new Error('Could not fetch remote build list')
  return { build: latest, mode: 'latest' }
}
