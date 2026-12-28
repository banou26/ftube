import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EgressApi } from '../../../src/engine/protocol'

import { EGRESS_KEY } from '../../../src/engine/protocol'

type Listener = (...args: unknown[]) => void
type Transport = { readyState: number, onopen: () => void, onerror: (error: unknown) => void }

const SERVERS = ['one', 'two']
const expose = vi.fn()
const sockets: { server: string, destroyed: boolean, destroy: () => void }[] = []
const idle: Transport[] = []
let slow = false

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
    destroy: vi.fn(() => {
      socket.destroyed = true
      // FKN ends the connection first, and says so then
      setTimeout(() => emit('close'), 5)
    }),
  }
  queueMicrotask(() => {
    if (!server) {
      emit('end')
      emit('error', Object.assign(new Error('no relay is left'), { name: 'RelayUnavailableError' }))
      return emit('close')
    }
    if (slow) return
    sockets.push(socket)
    emit('connect')
  })
  return socket
})

const relayOf = vi.fn((socket: { server: string }): string | undefined => socket.server)
vi.mock('@fkn/lib', () => ({ relayOf }))
vi.mock('@fkn/lib/net', () => ({ connect }))
vi.mock('osra', () => ({ expose, transfer: <T>(value: T) => value }))
// as curl: a request goes over a connection that is still there from one before, or opens its own through what the worker gave it
vi.mock('libcurl.js', () => {
  const libcurl = {
    load_wasm: async () => {},
    set_websocket: () => {},
    transport: class { readyState = 0; onopen = () => {}; onerror = (_error: unknown) => {} } as new (url: string) => Transport,
    fetch: async (url: string) => {
      const kept = idle.splice(0).filter(({ readyState }) => readyState === 1)
      const socket = kept.pop() ?? new libcurl.transport(`wss://webvpn.invalid/${new URL(url).host}:443`)
      idle.push(...kept)
      if (socket.readyState !== 1) await new Promise<void>((resolve, reject) => {
        socket.onopen = resolve
        socket.onerror = reject
      })
      await new Promise((resolve) => setTimeout(resolve, 10))
      if (socket.readyState !== 1) throw new Error('Failed sending data to the peer')
      idle.push(socket)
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
    idle.length = 0
    slow = false
    relayOf.mockReset()
    connect.mockClear()
    const listeners: ((event: { data: unknown }) => void)[] = []
    vi.stubGlobal('self', { postMessage: () => {}, addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.push(listener) })
    vi.stubGlobal('fetch', async () => new Response())
    await import('../../../src/engine/egress.worker')
    for (const listener of listeners) listener({ data: { type: EGRESS_KEY, port: { start: () => {}, close: () => {} } } })
    api = expose.mock.lastCall![0] as EgressApi
  })

  afterEach(() => { vi.unstubAllGlobals() })

  it('identifies a player answer on a connected socket with no relay, including a reused socket', async () => {
    relayOf.mockReturnValue(undefined)
    expect((await ask()).fromDevice).toBe(true)
    expect((await ask()).fromDevice).toBe(true)
    expect(sockets).toHaveLength(1)
  })

  it('does not label a relayed answer as a request from this device', async () => {
    expect((await ask()).fromDevice).not.toBe(true)
  })

  it('keeps the answer unmarked while sockets to the player disagree', async () => {
    relayOf.mockReturnValueOnce(undefined)
    const pair = await Promise.all([ask(), ask()])
    expect(pair.every(answer => !answer.fromDevice)).toBe(true)
    expect(sockets).toHaveLength(2)
  })

  it('is the one that FKN picks, until it is left for another', async () => {
    await ask()
    expect(connect.mock.lastCall![0].relay).toBeUndefined()
    // two videos refused at once both hear that the next try goes by another
    expect(await Promise.all([api.leaveServer(), api.leaveServer()])).toEqual([true, true])
    expect(sockets[0]!.destroyed).toBe(true)
    expect(sockets[0]!.destroy).toHaveBeenCalledTimes(1)
    expect(await api.leaveServer()).toBe(false)
    await ask()
    await ask()
    expect(used()).toEqual(['one', 'two'])
  })

  it('is the first again once each of them was left', async () => {
    for (let tries = 0; tries < 4; tries += 1) {
      await ask()
      await api.leaveServer()
    }
    expect(used()).toEqual(['one', 'two', 'one', 'two'])
  })

  it('is the first again for all that ask at once', async () => {
    for (let tries = 0; tries < 2; tries += 1) {
      await ask()
      await api.leaveServer()
    }
    await Promise.all([ask(), ask(), ask()])
    expect(used()).toEqual(['one', 'two', 'one', 'one', 'one'])
  })

  it('takes a request with it that still waits for its connection', async () => {
    slow = true
    const asked = ask().then(() => 'answered', () => 'failed')
    await vi.waitFor(() => expect(connect).toHaveBeenCalled())
    expect(await api.leaveServer()).toBe(true)
    expect(await Promise.race([asked, new Promise((resolve) => setTimeout(() => resolve('waits for good'), 500))])).toBe('failed')
  })

  it('is not left where nothing came by it', async () => {
    expect(await api.leaveServer()).toBe(false)
    await ask()
    expect(connect.mock.lastCall![0].relay).toBeUndefined()
  })
})
