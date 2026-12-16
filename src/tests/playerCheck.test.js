import { describe, it, expect } from 'vitest'
import { parseGamePort, resolveGamePort, countPlayers, playersUrl } from '../main/services/playerCheck.js'

describe('parseGamePort', () => {
  it('reads the tcp endpoint port', () => {
    expect(parseGamePort('endpoint_add_tcp "0.0.0.0:30121"\nendpoint_add_udp "0.0.0.0:30121"')).toBe(30121)
  })

  it('reads an ipv6 endpoint', () => {
    expect(parseGamePort('endpoint_add_tcp "[::]:30110"')).toBe(30110)
  })

  it('returns null when the file has no endpoint', () => {
    expect(parseGamePort('sv_hostname "test"')).toBeNull()
  })
})

describe('resolveGamePort', () => {
  it('prefers the port saved in settings', () => {
    expect(resolveGamePort({ game_port: '30130' }, 'endpoint_add_tcp "0.0.0.0:30120"')).toBe(30130)
  })

  it('uses server.cfg when settings are blank', () => {
    expect(resolveGamePort({ game_port: '' }, 'endpoint_add_tcp "0.0.0.0:30125"')).toBe(30125)
  })

  it('falls back to 30120', () => {
    expect(resolveGamePort({}, '')).toBe(30120)
  })
})

describe('countPlayers', () => {
  it('counts a players.json array', () => {
    expect(countPlayers([{ id: 1 }, { id: 2 }])).toBe(2)
    expect(countPlayers([])).toBe(0)
  })

  it('rejects a non-array body', () => {
    expect(countPlayers({ players: [] })).toBeNull()
  })

  it('builds the local players url', () => {
    expect(playersUrl(30120)).toBe('http://127.0.0.1:30120/players.json')
  })
})
