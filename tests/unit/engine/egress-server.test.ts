import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EgressApi } from '../../../src/engine/protocol'

import { EGRESS_KEY } from '../../../src/engine/protocol'

type Listener = (...args: unknown[]) => void

const SERVERS = ['one', 'two']
const expose = vi.fn()
const sockets: { server: string, destroyed: boolean }[] = []

// FKN takes the first of its servers that the choice leaves, and refuses a choice that leaves none
const connect = vi.fn(({ relay }: { relay?: { exclude: string[] } }) => {
  const listeners = new Map<string, Listener[]>()
  const emit = (event: string, ...args: unknown[]) => listeners.get(event)?.forEach((listener) => listener(...args))
  const server = SERVERS.find((name) => !relay?.exclude.includes(name))
  const socket = {
    server: server ?? '',
    destroyed: false,
    on: (event: string, listener: Listener) => { listeners.set(event, [...listeners.get(event) ?? [], listener]) },
    write: () => true,
    destroy: () => {
      socket.destroyed = true
      emit('close')
    },
  }
  queueMicrotask(() => {
    if (!server) return emit('error', Object.assign(new Error('no relay is left'), { name: 'RelayUnavailableError' }))
    sockets.push(socket)
    emit('connect')
  })
  return socket
})

vi.mock('@fkn/lib', () => ({ relayOf: (socket: { server: string }) => socket.server }))
vi.mock('@fkn/lib/net', () => ({ connect }))
vi.mock('osra', () => ({ expose, transfer: <T>(value: T) => value }))
// each request opens a connection of its own through what the worker gave it
vi.mock('libcurl.js', () => {
  const libcurl = {
    load_wasm: async () => {},
    set_websocket: () => {},
    transport: class { onopen = () => {}; onerror = (_error: unknown) => {} } as new (url: string) => { onopen: () => void, onerror: (error: unknown) => void },
    fetch: async (url: string) => {
      const socket = new libcurl.transport(`wss://webvpn.invalid/${new URL(url).host}:443`)
      await new Promise<void>((resolve, reject) => {
        socket.onopen = resolve
        socket.onerror = reject
      })
      return new Response('answer')
    },
  }
  return { libcurl }
})

describe('the server of FKN that the tunnel goes by (APP-2508)', () => {
  let api: EgressApi
  let asked = 0
  const ask = () => api.libcurlFetch(`frame:1:${++asked}`, 'https://www.youtube.com/youtubei/v1/player', { method: 'POST' })
  const used = () => sockets.map(({ server }) => server)

  beforeEach(async () => {
    vi.resetModules()
    sockets.length = 0
    connect.mockClear()
    const listeners: ((event: { data: unknown }) => void)[] = []
    vi.stubGlobal('self', { addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.push(listener) })
    vi.stubGlobal('fetch', async () => new Response())
    await import('../../../src/engine/egress.worker')
    for (const listener of listeners) listener({ data: { type: EGRESS_KEY, port: { start: () => {}, close: () => {} } } })
    api = expose.mock.lastCall![0] as EgressApi
  })

  afterEach(() => { vi.unstubAllGlobals() })

  it('is the one that FKN picks, until it is left for another', async () => {
    await ask()
    expect(connect.mock.lastCall![0].relay).toBeUndefined()
    expect(await api.leaveServer()).toBe(true)
    expect(sockets[0]!.destroyed).toBe(true)
    await ask()
    await ask()
    expect(used()).toEqual(['one', 'two', 'two'])
  })

  it('is the first again once each of them was left', async () => {
    for (let tries = 0; tries < 4; tries += 1) {
      await ask()
      await api.leaveServer()
    }
    expect(used()).toEqual(['one', 'two', 'one', 'two'])
  })

  it('is not left where nothing came by it', async () => {
    expect(await api.leaveServer()).toBe(false)
    await ask()
    expect(connect.mock.lastCall![0].relay).toBeUndefined()
  })
})
