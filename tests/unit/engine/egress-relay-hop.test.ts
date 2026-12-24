import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EgressApi } from '../../../src/engine/protocol'

import { EGRESS_KEY } from '../../../src/engine/protocol'
import { RELAY_NONCE_HEADER } from '../../../src/engine/relay-nonce'

const fetchWithFkn = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 200 }))
const expose = vi.fn()
const loadWasm = vi.fn(async (_url: string) => {})
const libcurlFetch = vi.fn(async (_url: string) => new Response('media'))
const wasmFile = vi.fn(async (_url: string) => new Response())

vi.mock('@fkn/lib', () => ({ fetch: fetchWithFkn }))
vi.mock('@fkn/lib/net', () => ({ connect: () => ({ on: () => {}, write: () => {}, destroy: () => {} }) }))
vi.mock('osra', () => ({ expose, transfer: <T>(value: T) => value }))
vi.mock('libcurl.js', () => ({ libcurl: { load_wasm: loadWasm, set_websocket: () => {}, fetch: libcurlFetch } }))

// the worker exposes its api only once the engine hands it a port, so this plays the engine
const exposedApi = async () => {
  const listeners: ((event: { data: unknown }) => void)[] = []
  vi.stubGlobal('self', { addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.push(listener) })
  vi.stubGlobal('fetch', wasmFile)
  await import('../../../src/engine/egress.worker')
  for (const listener of listeners) listener({ data: { type: EGRESS_KEY, port: { start: () => {}, close: () => {} } } })
  return expose.mock.lastCall![0] as EgressApi
}

const sentHeaders = () => fetchWithFkn.mock.calls.map(([, init]) => init.headers as Record<string, string> | undefined)

describe('the egress worker relay hop', () => {
  beforeEach(() => {
    vi.resetModules()
    fetchWithFkn.mockClear()
    expose.mockClear()
    loadWasm.mockClear()
    wasmFile.mockReset().mockImplementation(async () => new Response())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('sends the session bootstrap to the relay with a new nonce each time', async () => {
    const api = await exposedApi()
    await api.fknFetch('https://www.youtube.com/sw.js_data', { method: 'GET' })
    await api.fknFetch('https://www.youtube.com/sw.js_data', { method: 'GET' })
    const [first, second] = sentHeaders().map((headers) => headers?.[RELAY_NONCE_HEADER])
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).toMatch(/^[0-9a-f-]{36}$/)
    expect(first).not.toBe(second)
  })

  it("sends the relay's own rate limit refusal again", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fetchWithFkn.mockResolvedValueOnce(new Response('{"error":"rate limit exceeded"}', { status: 429 }))
    const api = await exposedApi()
    const response = api.fknFetch('https://www.youtube.com/iframe_api', { method: 'GET' })
    await vi.advanceTimersByTimeAsync(500)
    expect((await response).status).toBe(200)
    expect(fetchWithFkn).toHaveBeenCalledTimes(2)
  })

  it("answers through the relay while libcurl's wasm is still on its way", async () => {
    wasmFile.mockImplementation(() => new Promise(() => {}))
    const api = await exposedApi()
    expect((await api.fknFetch('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { method: 'GET' })).status).toBe(200)
    expect(wasmFile).toHaveBeenCalledOnce()
    expect(loadWasm).not.toHaveBeenCalled()
  })

  it.each([
    ['a connection that was lost', async () => { throw new TypeError('Failed to fetch') }],
    ['a file that a deploy removed', async () => new Response('', { status: 404 })],
  ])("asks for libcurl's wasm again after %s, and hands it to libcurl only once it is there", async (_name, answer) => {
    // as the worker starts, and for the first request
    wasmFile.mockImplementationOnce(answer).mockImplementationOnce(answer)
    const api = await exposedApi()
    await expect(api.libcurlFetch('frame:1:1', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).rejects.toThrow()
    expect(loadWasm).not.toHaveBeenCalled()
    expect((await api.libcurlFetch('frame:1:2', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).status).toBe(200)
    expect(loadWasm).toHaveBeenCalledOnce()
    expect(loadWasm.mock.lastCall![0]).toBe(wasmFile.mock.lastCall![0])
    expect(loadWasm.mock.lastCall![0]).toMatch(/libcurl\.wasm$/)
  })

  it('sends a shared read to the relay unchanged', async () => {
    const api = await exposedApi()
    await api.fknFetch('https://www.youtube.com/iframe_api', { method: 'GET', headers: { accept: '*/*' } })
    expect(sentHeaders()).toEqual([{ accept: '*/*' }])
  })
})
