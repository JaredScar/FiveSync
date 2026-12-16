/**
 * The TCP port FiveM is listening on, from a server.cfg `endpoint_add_tcp` line.
 * Returns null when the file does not name one.
 */
export function parseGamePort(text) {
  if (!text) return null
  const re = /endpoint_add_tcp\s+["']?(?:\[[^\]]+\]|[^"'\s:]+):(\d{1,5})/gi
  let match
  while ((match = re.exec(String(text)))) {
    const port = Number.parseInt(match[1], 10)
    if (port >= 1 && port <= 65535) return port
  }
  return null
}

/** Explicit Settings port, then server.cfg, then FiveM's default. */
export function resolveGamePort(server, serverCfgText) {
  const explicit = Number.parseInt(String(server?.game_port ?? '').trim(), 10)
  if (Number.isInteger(explicit) && explicit >= 1 && explicit <= 65535) return explicit
  return parseGamePort(serverCfgText) || 30120
}

export function playersUrl(port) {
  return `http://127.0.0.1:${port}/players.json`
}

/** players.json is a JSON array. Anything else is not a player list. */
export function countPlayers(body) {
  return Array.isArray(body) ? body.length : null
}
