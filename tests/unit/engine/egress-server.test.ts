import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EgressApi } from '../../../src/engine/protocol'

import { EGRESS_KEY } from '../../../src/engine/protocol'

type Listener = (...args: unknown[]) => void
type Transport = { readyState: number, onopen: () => void, onerror: (error: unknown) => void }
type ConnectOpts = { host: string, port: number, family?: number, relay?: { exclude: string[] } }

const SERVERS = ['one', 'two']
const expose = vi.fn()
const sockets: { server: string, host: string, family?: number, destroyed: boolean, destroy: () => void }[] = []
const idle: Transport[] = []
let slow = false
let failIpv6 = false
let slowIpv6 = false
let notFoundHosts = new Set<string>()
let notFoundAsPlainObject = false
let denyPermission = false
let denyAsPlainObject = false
let relayUnavailableAsPlainObject = false
let ignoreFamily6 = false
let remoteFamilyThrows = false
let remoteFamilyUndefined = false

// FKN takes the first of its servers that the choice leaves, and refuses a choice that leaves none
const connect = vi.fn(({ host, port, family, relay }: ConnectOpts) => {
  const listeners = new Map<string, Listener[]>()
  const emit = (event: string, ...args: unknown[]) => listeners.get(event)?.forEach((listener) => listener(...args))
  const server = SERVERS.find((name) => !relay?.exclude.includes(name))
  const remoteFamilyValue = remoteFamilyUndefined ? undefined : (family === 6 && !ignoreFamily6 ? 'IPv6' : 'IPv4')
  const socket = {
    server: server ?? '',
    host,
    port,
    family,
    get remoteFamily () {
      if (remoteFamilyThrows) throw new Error('Socket is not connected')
      return remoteFamilyValue
    },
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
      const err = relayUnavailableAsPlainObject
        ? { name: 'RelayUnavailableError', message: 'no relay is left' }
        : Object.assign(new Error('no relay is left'), { name: 'RelayUnavailableError' })
      emit('error', err)
      return emit('close')
    }
    if (denyPermission) {
      emit('end')
      const err = denyAsPlainObject
        ? { name: 'PermissionDeniedError', message: 'Permission denied: webvpn' }
        : Object.assign(new Error('Permission denied: webvpn'), { name: 'PermissionDeniedError' })
      emit('error', err)
      return emit('close')
    }
    if (slow || (slowIpv6 && family === 6)) return
    if (family === 6 && notFoundHosts.has(host)) {
      emit('end')
      const err = notFoundAsPlainObject
        ? { message: `getaddrinfo ENOTFOUND ${host}` }
        : Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
      emit('error', err)
      return emit('close')
    }
    if (failIpv6 && family === 6) {
      emit('end')
      emit('error', new Error('ENETUNREACH'))
      return emit('close')
    }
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
  const ask = (url = 'https://www.youtube.com/youtubei/v1/player') => api.libcurlFetch(`frame:1:${++asked}`, url, { method: 'POST' })
  const used = () => sockets.map(({ server }) => server)

  const loadWorker = async (opts?: { location?: { origin: string, hostname: string } }) => {
    vi.resetModules()
    sockets.length = 0
    idle.length = 0
    slow = false
    failIpv6 = false
    slowIpv6 = false
    notFoundHosts = new Set()
    notFoundAsPlainObject = false
    denyPermission = false
    denyAsPlainObject = false
    relayUnavailableAsPlainObject = false
    ignoreFamily6 = false
    remoteFamilyThrows = false
    remoteFamilyUndefined = false
    relayOf.mockReset().mockImplementation((socket: { server: string }) => socket.server)
    connect.mockClear()
    const listeners: ((event: { data: unknown }) => void)[] = []
    vi.stubGlobal('self', {
      postMessage: () => {},
      addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.push(listener),
      ...(opts?.location ? { location: opts.location } : {}),
    })
    vi.stubGlobal('fetch', async () => new Response())
    await import('../../../src/engine/egress.worker')
    for (const listener of listeners) listener({ data: { type: EGRESS_KEY, port: { start: () => {}, close: () => {} } } })
    api = expose.mock.lastCall![0] as EgressApi
  }

  beforeEach(async () => {
    await loadWorker()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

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

  it('dials hostnames directly with family 6 including on sandbox origins and keeps fromDevice accurate', async () => {
    await loadWorker({ location: { origin: 'https://abc.sdbx.app', hostname: 'abc.sdbx.app' } })
    relayOf.mockReturnValue(undefined)
    const answers = await Promise.all([ask(), ask()])
    expect(answers.every(answer => answer.fromDevice)).toBe(true)
    expect(connect).toHaveBeenCalledTimes(2)
    expect(connect.mock.calls.every(([opts]) => opts.host === 'www.youtube.com' && opts.port === 443 && opts.family === 6)).toBe(true)
  })

  it('falls back to IPv4 per host on ENOTFOUND (including plain cross-realm objects) without poisoning other hosts and clears on leaveServer', async () => {
    notFoundHosts.add('v4only.example.com')
    await ask('https://v4only.example.com/a')
    expect(connect.mock.calls.map(([opts]) => [opts.host, opts.family])).toEqual([
      ['v4only.example.com', 6],
      ['v4only.example.com', undefined],
    ])
    idle.length = 0
    await ask('https://v4only.example.com/b')
    expect(connect.mock.calls.at(-1)?.[0].host).toBe('v4only.example.com')
    expect(connect.mock.calls.at(-1)?.[0]).not.toHaveProperty('family')

    // Another host still dials with family: 6 on the same relay.
    idle.length = 0
    await ask('https://www.youtube.com/youtubei/v1/player')
    expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'www.youtube.com', family: 6 })

    // Plain object (non-Error instance) carrying ENOTFOUND in message behaves the same.
    notFoundAsPlainObject = true
    notFoundHosts.add('v4plain.example.com')
    idle.length = 0
    await ask('https://v4plain.example.com/a')
    expect(connect.mock.calls.slice(-2).map(([opts]) => [opts.host, opts.family])).toEqual([
      ['v4plain.example.com', 6],
      ['v4plain.example.com', undefined],
    ])
    idle.length = 0
    await ask('https://other.example.com/a')
    expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'other.example.com', family: 6 })

    // Leaving the relay clears the per-host no-IPv6 cache so the next relay probes IPv6 again.
    await api.leaveServer()
    notFoundHosts.clear()
    await ask('https://v4only.example.com/c')
    expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'v4only.example.com', family: 6, relay: { exclude: ['one'] } })
  })

  it('expires per-host ENOTFOUND entries after 60 s and caps the cache at 64 entries', async () => {
    const start = Date.now()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(start)
    try {
      notFoundHosts.add('ttl.example.com')
      await ask('https://ttl.example.com/a')
      idle.length = 0
      await ask('https://ttl.example.com/b')
      expect(connect.mock.calls.at(-1)?.[0]).not.toHaveProperty('family')

      nowSpy.mockReturnValue(start + 60_001)
      notFoundHosts.clear()
      idle.length = 0
      await ask('https://ttl.example.com/c')
      expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'ttl.example.com', family: 6 })

      // Fill 64 other hosts so the first one is evicted.
      notFoundHosts.add('evict-0.example.com')
      idle.length = 0
      await ask('https://evict-0.example.com/')
      for (let i = 1; i <= 64; i += 1) {
        const host = `evict-${i}.example.com`
        notFoundHosts.add(host)
        idle.length = 0
        await ask(`https://${host}/`)
      }
      notFoundHosts.delete('evict-0.example.com')
      idle.length = 0
      await ask('https://evict-0.example.com/')
      expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'evict-0.example.com', family: 6 })
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('falls back to IPv4 on IPv6 connect failure and skips IPv6 for that server only', async () => {
    failIpv6 = true
    await ask()
    expect(connect.mock.calls.map(([opts]) => [opts.host, opts.family])).toEqual([
      ['www.youtube.com', 6],
      ['www.youtube.com', undefined],
    ])
    idle.length = 0
    await ask()
    expect(connect.mock.calls.map(([opts]) => [opts.host, opts.family])).toEqual([
      ['www.youtube.com', 6],
      ['www.youtube.com', undefined],
      ['www.youtube.com', undefined],
    ])

    failIpv6 = false
    await api.leaveServer()
    await ask()
    expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'www.youtube.com', family: 6 })
  })

  it('falls back to IPv4 when the first IPv6 connect times out and disables the probe timeout after IPv6 succeeds', async () => {
    vi.useFakeTimers()
    slowIpv6 = true
    const pending = ask()
    await vi.advanceTimersByTimeAsync(2_999)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect.mock.lastCall![0]).toMatchObject({ host: 'www.youtube.com', family: 6 })
    await vi.advanceTimersByTimeAsync(20)
    await pending
    expect(connect).toHaveBeenCalledTimes(2)
    expect(connect.mock.lastCall![0].host).toBe('www.youtube.com')
    expect(connect.mock.lastCall![0]).not.toHaveProperty('family')

    // On a fresh relay where IPv6 succeeds once, a slow follow-up IPv6 connect does not time out at 3 s.
    await api.leaveServer()
    slowIpv6 = false
    const firstOnTwo = ask()
    await vi.advanceTimersByTimeAsync(20)
    await firstOnTwo
    idle.length = 0
    slowIpv6 = true
    let settled = false
    const second = ask().then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(settled).toBe(false)
    expect(connect.mock.lastCall![0]).toMatchObject({ host: 'www.youtube.com', family: 6 })
    slowIpv6 = false
    await api.leaveServer()
    await vi.advanceTimersByTimeAsync(20)
    await second
  })

  it('does not fall back to IPv4 on PermissionDeniedError (same-realm or plain object)', async () => {
    denyPermission = true
    await expect(ask()).rejects.toThrow(/Permission denied/)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect.mock.lastCall![0]).toMatchObject({ host: 'www.youtube.com', family: 6 })

    connect.mockClear()
    denyAsPlainObject = true
    await expect(ask()).rejects.toMatchObject({ name: 'PermissionDeniedError' })
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('skips further IPv6 probes on a relay when an older FKN page answers IPv4 to family 6', async () => {
    ignoreFamily6 = true
    await ask()
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect.mock.calls[0]?.[0]).toMatchObject({ host: 'www.youtube.com', family: 6 })
    idle.length = 0
    await ask()
    expect(connect).toHaveBeenCalledTimes(2)
    expect(connect.mock.calls[1]?.[0].host).toBe('www.youtube.com')
    expect(connect.mock.calls[1]?.[0]).not.toHaveProperty('family')

    // Next relay is probed again.
    ignoreFamily6 = false
    await api.leaveServer()
    await ask()
    expect(connect.mock.calls.at(-1)?.[0]).toMatchObject({ host: 'www.youtube.com', family: 6 })
  })

  it('does not poison noIpv6 when remoteFamily throws or returns undefined', async () => {
    remoteFamilyThrows = true
    await ask()
    idle.length = 0
    remoteFamilyThrows = false
    remoteFamilyUndefined = true
    await ask()
    expect(connect.mock.calls.every(([opts]) => opts.family === 6)).toBe(true)
  })

  it('does not fall back to IPv4 when leaveServer aborts an in-flight IPv6 connect', async () => {
    slow = true
    const pending = ask().then(() => 'answered', () => 'failed')
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1))
    expect(await api.leaveServer()).toBe(true)
    expect(await pending).toBe('failed')
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('flips IPv6 preference once when concurrent callers exhaust all servers (including plain error objects)', async () => {
    for (let tries = 0; tries < 2; tries += 1) {
      await ask()
      await api.leaveServer()
    }
    relayUnavailableAsPlainObject = true
    connect.mockClear()
    await Promise.all([ask(), ask(), ask()])
    // All 3 hit the exhausted relay set once, then wrap around to IPv4 on server 'one'.
    expect(connect.mock.calls.slice(0, 3).every(([opts]) => opts.family === 6)).toBe(true)
    expect(connect.mock.calls.slice(3).every(([opts]) => opts.host === 'www.youtube.com' && !('family' in opts))).toBe(true)
    expect(used()).toEqual(['one', 'two', 'one', 'one', 'one'])
  })

  it('skips family 6 for localhost and IP literals', async () => {
    await ask('https://localhost/a')
    idle.length = 0
    await ask('https://127.0.0.1/b')
    idle.length = 0
    await ask('https://[2001:db8::1]/c')
    expect(connect.mock.calls.map(([opts]) => [opts.host, opts.family])).toEqual([
      ['localhost', undefined],
      ['127.0.0.1', undefined],
      ['2001:db8::1', undefined],
    ])
  })
})
