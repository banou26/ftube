/// <reference lib="webworker" />

import { Buffer } from 'buffer'
import process from 'process'

import { expose, transfer as transferStream } from 'osra'
import { libcurl } from 'libcurl.js'
import wasmUrl from 'libcurl.js/libcurl.wasm?url'
import { relayOf } from '@fkn/lib'
import * as net from '@fkn/lib/net'

// the node-polyfill plugin misses the production worker chunk, so without this shim every dial dies on process.nextTick as libcurl error 7
const workerGlobal = globalThis as Record<string, unknown>
workerGlobal.process ??= process
workerGlobal.Buffer ??= Buffer
workerGlobal.global ??= globalThis

import type { EgressApi } from './protocol'

import { bringFile } from './line'
import { EGRESS_ABORT_ALL, EGRESS_KEY } from './protocol'
import { withLanguage } from './accept-language'
import { PLAYER_ENDPOINT } from './last-player'

declare const self: DedicatedWorkerGlobalScope

type Pipe = {
  read(): Promise<Uint8Array | null>
  write(data: Uint8Array): Promise<void>
  close(): void
}

/* For minutes at a time YouTube refuses the videos that come by one of FKN's servers, while the same ones begin by another:
   3 of 30 by Prague and 43 of 43 by Hong Kong, side by side for 23 minutes (measured 2026-12-26). */
const left = new Set<string>()
// each connection, and what ends it for curl
const open = new Map<net.Socket, () => void>()
const playerSockets = new WeakSet<net.Socket>()
const playerUrl = new URL(PLAYER_ENDPOINT)
const playerPath = playerUrl.origin + playerUrl.pathname

// Before connect, even a relayed socket has no relay name. Curl can reuse a connection or have
// several to the same host, so only count this as local when all connected candidates agree.
const playerFromDevice = (url: string) => {
  if (url !== playerPath && !url.startsWith(playerPath + '?')) return false
  const sockets = [...open.keys()].filter(socket => playerSockets.has(socket))
  return sockets.length > 0 && sockets.every(socket => relayOf(socket) === undefined)
}

/* @fkn/lib 0.9.122 resolves IPv6 hostnames on the relay via `family: 6`, both on the website and
   inside FKN's sandbox using the hostnames the app already declares. Dial IPv6 first with automatic
   IPv4 fallback when a host lacks AAAA records (`ENOTFOUND`), a relay fails IPv6, or an older FKN
   page ignores `family: 6` and answers IPv4. */
const LEFT_SERVER_ERROR = 'webvpn: the server was left'
const IPV6_PROBE_TIMEOUT_MS = 3_000
const NO_IPV6_HOST_TTL_MS = 60_000
const NO_IPV6_HOST_MAX = 64

let serverEpoch = 0
let preferIpv6 = true
let activeRelay: string | undefined
const ipv6Succeeded = new Set<string>()
const noIpv6 = new Set<string>()
const noIpv6Hosts = new Map<string, number>()

const isAddressLiteral = (host: string) =>
  host === 'localhost' || host.includes(':') || /^\d+(?:\.\d+){3}$/.test(host)

const clearRelayState = () => {
  noIpv6Hosts.clear()
  activeRelay = undefined
}

const hasNoIpv6Host = (host: string) => {
  const expiresAt = noIpv6Hosts.get(host)
  if (expiresAt === undefined) return false
  if (expiresAt > Date.now()) return true
  noIpv6Hosts.delete(host)
  return false
}

const rememberNoIpv6Host = (host: string) => {
  if (noIpv6Hosts.has(host)) {
    noIpv6Hosts.delete(host)
  } else if (noIpv6Hosts.size >= NO_IPV6_HOST_MAX) {
    const oldest = noIpv6Hosts.keys().next().value
    if (oldest !== undefined) noIpv6Hosts.delete(oldest)
  }
  noIpv6Hosts.set(host, Date.now() + NO_IPV6_HOST_TTL_MS)
}

const errorName = (error: unknown) =>
  error && typeof error === 'object' && 'name' in error && typeof error.name === 'string' ? error.name : ''

const errorMessage = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : ''

const errorCode = (error: unknown) =>
  error && typeof error === 'object' && 'code' in error ? error.code : undefined

const isNotFound = (error: unknown) =>
  errorCode(error) === 'ENOTFOUND' || /\bENOTFOUND\b/.test(errorMessage(error))

const isRelayUnavailable = (error: unknown) => errorName(error) === 'RelayUnavailableError'

const isPermissionDenied = (error: unknown) => errorName(error) === 'PermissionDeniedError'

const readRemoteFamily = (socket: net.Socket) => {
  try {
    return socket.remoteFamily
  } catch {
    return undefined
  }
}

const connect = (host: string, port: number, epoch: number, family?: 6, connectTimeoutMs?: number) => new Promise<{ pipe: Pipe, relay: string }>((resolve, reject) => {
  const socket = net.connect({
    host,
    port,
    ...(family === 6 ? { family: 6 } : {}),
    relay: left.size > 0 ? { exclude: [...left] } : undefined,
  })
  const chunks: (Uint8Array | null)[] = []
  let waiting: ((chunk: Uint8Array | null) => void) | undefined
  let closed = false
  let settled = false
  const push = (chunk: Uint8Array | null) => {
    if (waiting) {
      const receive = waiting
      waiting = undefined
      receive(chunk)
    } else {
      chunks.push(chunk)
    }
  }
  const finish = () => {
    if (closed) return
    closed = true
    push(null)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }
  if (connectTimeoutMs !== undefined) {
    timer = setTimeout(() => {
      if (settled) return
      settled = true
      timer = undefined
      open.delete(socket)
      finish()
      socket.destroy()
      reject(Object.assign(new Error('webvpn: ipv6 connect timed out'), { name: 'Ipv6ConnectTimeoutError' }))
    }, connectTimeoutMs)
  }
  open.set(socket, () => {
    clear()
    settled = true
    finish()
    // heard only where the connection is still being made
    reject(new Error(LEFT_SERVER_ERROR))
  })
  socket.on('connect', () => {
    if (settled) return
    settled = true
    clear()
    if (host === playerUrl.hostname && port === 443) playerSockets.add(socket)
    const server = relayOf(socket) ?? ''
    if (epoch === serverEpoch) activeRelay = server
    if (family === 6) {
      const remoteFamily = readRemoteFamily(socket)
      if (remoteFamily === 'IPv6') {
        ipv6Succeeded.add(server)
        noIpv6.delete(server)
      } else if (remoteFamily === 'IPv4' && !ipv6Succeeded.has(server)) {
        // Older FKN pages ignore family: 6 and dial IPv4 directly; skip further IPv6 probes on this relay.
        noIpv6.add(server)
      }
    }
    resolve({
      pipe: {
        read: () => new Promise((receive) => {
          if (chunks.length) return receive(chunks.shift() ?? null)
          if (closed) return receive(null)
          waiting = receive
        }),
        write: async (data) => { socket.write(data) },
        close: () => socket.destroy(),
      },
      relay: server,
    })
  })
  socket.on('data', (chunk: ArrayBuffer | Uint8Array) => {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)
    push(bytes.slice())
  })
  // of a connection that could not be made it says `end` before `error`
  socket.on('end', finish)
  socket.on('close', () => {
    clear()
    open.delete(socket)
    finish()
  })
  socket.on('error', (error: unknown) => {
    clear()
    open.delete(socket)
    finish()
    if (!settled) {
      settled = true
      reject(error)
    }
  })
})

const dialOnce = async (host: string, port: number): Promise<Pipe> => {
  const epoch = serverEpoch
  const shouldTryIpv6 = preferIpv6
    && !isAddressLiteral(host)
    && !hasNoIpv6Host(host)
    && !(activeRelay !== undefined && !left.has(activeRelay) && noIpv6.has(activeRelay))
  if (shouldTryIpv6) {
    const probeTimeout = activeRelay !== undefined && !left.has(activeRelay) && ipv6Succeeded.has(activeRelay)
      ? undefined
      : IPV6_PROBE_TIMEOUT_MS
    try {
      return (await connect(host, port, epoch, 6, probeTimeout)).pipe
    } catch (error) {
      if (isRelayUnavailable(error) || isPermissionDenied(error) || errorMessage(error) === LEFT_SERVER_ERROR) {
        throw error
      }
      if (epoch !== serverEpoch) throw new Error(LEFT_SERVER_ERROR)
      if (isNotFound(error)) {
        rememberNoIpv6Host(host)
        return (await connect(host, port, epoch)).pipe
      }
      const fallback = await connect(host, port, epoch)
      if (!ipv6Succeeded.has(fallback.relay)) noIpv6.add(fallback.relay)
      return fallback.pipe
    }
  }
  return (await connect(host, port, epoch)).pipe
}

// once every server was left there is none to go by, and the first has its turn again
const dial = (host: string, port: number) => {
  const epoch = serverEpoch
  return dialOnce(host, port).catch((error: unknown) => {
    if (!isRelayUnavailable(error)) throw error
    if (epoch === serverEpoch) {
      left.clear()
      serverEpoch += 1
      clearRelayState()
      preferIpv6 = !preferIpv6
    }
    return dialOnce(host, port)
  })
}

class WebvpnSocket {
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  readyState = this.CONNECTING
  binaryType = 'arraybuffer'
  onopen: () => void = () => {}
  onmessage: (event: { data: ArrayBuffer }) => void = () => {}
  onclose: () => void = () => {}
  onerror: (error: unknown) => void = () => {}
  #pipe?: Pipe

  constructor(url: string) {
    const address = url.split('/').at(-1) ?? ''
    const separator = address.lastIndexOf(':')
    const rawHost = address.slice(0, separator)
    const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost
    const port = Number(address.slice(separator + 1))
    void (async () => {
      try {
        this.#pipe = await dial(host, port)
        this.readyState = this.OPEN
        this.onopen()
        for (;;) {
          const chunk = await this.#pipe.read()
          if (!chunk) break
          this.onmessage({ data: Uint8Array.from(chunk).buffer as ArrayBuffer })
        }
        this.readyState = this.CLOSED
        this.onclose()
      } catch (error) {
        this.readyState = this.CLOSED
        this.onerror(error)
        this.onclose()
      }
    })()
  }

  send(data: ArrayBuffer | Uint8Array) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    void this.#pipe?.write(bytes)
  }

  close() {
    this.readyState = this.CLOSING
    this.#pipe?.close()
  }
}

let ready: Promise<void> | undefined
const prepare = () => (ready ??= (async () => {
  // libcurl loads its wasm once, and a load that fails leaves it waiting for good, so it gets the file that came. By its address a
  // private window of Safari, which keeps no file, would bring all 640 KB again.
  const wasm = URL.createObjectURL(await bringFile(wasmUrl))
  await libcurl.load_wasm(wasm)
  URL.revokeObjectURL(wasm)
  libcurl.set_websocket('wss://webvpn.invalid/')
  libcurl.transport = WebvpnSocket
})().catch((error: unknown) => {
  ready = undefined
  throw error
}))

const requests = new Map<string, AbortController>()

const untilAborted = (signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true })
})

const api = {
  libcurlFetch: async (requestId, url, options) => {
    const controller = new AbortController()
    requests.set(requestId, controller)
    // libcurl.js 0.7.4 and 0.7.5 drop a transfer's handle at once on abort but leave curl 1 ms later, and a first byte or
    // end landing in between reads the answer of that null handle (measured 2026-11-06): 0.7.4 traps the wasm in curl's
    // write callback and every later request hangs until reload, 0.7.5 reads a garbage status. So libcurl is aborted
    // only once it answered, and a cancel before that answers the caller at once.
    const transfer = new AbortController()
    let response: Awaited<ReturnType<typeof libcurl.fetch>>
    try {
      await prepare()
      if (controller.signal.aborted) throw controller.signal.reason
      const fetchOptions = {
        method: options.method,
        headers: withLanguage(options.headers),
        body: options.body ? new Uint8Array(options.body) : undefined,
        redirect: options.redirect,
        signal: transfer.signal,
      }
      const answer = libcurl.fetch(url, fetchOptions)
      void answer.then(() => {
        if (controller.signal.aborted) transfer.abort()
        else controller.signal.addEventListener('abort', () => transfer.abort(), { once: true })
      }, () => {})
      response = await Promise.race([answer, untilAborted(controller.signal)])
    } catch (error) {
      requests.delete(requestId)
      throw error
    }
    const headers: [string, string][] = response.raw_headers ?? []
    if (!headers.length) response.headers.forEach((value, name) => headers.push([name, value]))
    const reader = response.body?.getReader()
    if (!reader) requests.delete(requestId)
    const body = reader ? new ReadableStream<Uint8Array>({
      async pull(stream) {
        try {
          const chunk = await reader.read()
          if (chunk.done) {
            requests.delete(requestId)
            stream.close()
          } else {
            stream.enqueue(chunk.value)
          }
        } catch (error) {
          requests.delete(requestId)
          stream.error(error)
        }
      },
      async cancel(reason) {
        requests.delete(requestId)
        controller.abort()
        await reader.cancel(reason).catch(() => {})
      },
    }) : null
    return {
      fromDevice: playerFromDevice(url),
      status: response.status,
      statusText: response.statusText,
      headers,
      body: body ? transferStream(body) : null,
    }
  },
  cancelLibcurlFetch: async (requestId) => {
    requests.get(requestId)?.abort()
    requests.delete(requestId)
  },
  leaveServer: async () => {
    // Two players can ask together. Report the connections each saw at the time
    // of its call, but let only one close each socket, even if its close event is late.
    const connections = [...open]
    if (!connections.length) return false
    await Promise.resolve()
    let closedAny = false
    for (const [socket, end] of connections) {
      if (!open.delete(socket)) continue
      closedAny = true
      const server = relayOf(socket)
      if (server) left.add(server)
      socket.destroy()
      // the socket says so only later, and curl would send its next request over it
      end()
    }
    if (closedAny) {
      serverEpoch += 1
      clearRelayState()
    }
    return true
  },
} satisfies EgressApi

let livePort: MessagePort | undefined

self.addEventListener('message', (event) => {
  if (event.data?.type === EGRESS_ABORT_ALL) {
    for (const controller of requests.values()) controller.abort()
    requests.clear()
    return
  }
  if (event.data?.type !== EGRESS_KEY || !event.data.port) return
  const port = event.data.port as MessagePort
  // one live port: the worker outlives the engine, so an old port strands an osra listener
  livePort?.close()
  livePort = port
  port.start()
  void expose(api, {
    key: EGRESS_KEY,
    transport: { receive: port, emit: port },
  })
})

// tells the page that this code runs
self.postMessage('here')
