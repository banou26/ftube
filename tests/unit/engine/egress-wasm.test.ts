import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EgressApi } from '../../../src/engine/protocol'

import { EGRESS_KEY } from '../../../src/engine/protocol'

const expose = vi.fn()
const loadWasm = vi.fn(async (_url: string) => {})
const libcurlFetch = vi.fn(async (_url: string) => new Response('media'))
const wasmFile = vi.fn(async (_url: string) => new Response())

vi.mock('@fkn/lib/dns', () => ({ lookup: async () => undefined }))
vi.mock('@fkn/lib/net', () => ({ connect: () => ({ on: () => {}, write: () => {}, destroy: () => {} }) }))
vi.mock('osra', () => ({ expose, transfer: <T>(value: T) => value }))
vi.mock('libcurl.js', () => ({ libcurl: { load_wasm: loadWasm, set_websocket: () => {}, fetch: libcurlFetch } }))

// the worker exposes its api only once the engine hands it a port, so this plays the engine
const startWorker = async () => {
  const listeners: ((event: { data: unknown }) => void)[] = []
  vi.stubGlobal('self', { postMessage: () => {}, addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.push(listener) })
  vi.stubGlobal('fetch', wasmFile)
  await import('../../../src/engine/egress.worker')
  for (const listener of listeners) listener({ data: { type: EGRESS_KEY, port: { start: () => {}, close: () => {} } } })
  return expose.mock.lastCall![0] as EgressApi
}

describe("the egress worker's libcurl", () => {
  beforeEach(() => {
    vi.resetModules()
    expose.mockClear()
    loadWasm.mockClear()
    wasmFile.mockReset().mockImplementation(async () => new Response())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is loaded once, with the first request, and not as the worker starts', async () => {
    const api = await startWorker()
    expect(wasmFile).not.toHaveBeenCalled()
    await Promise.all([1, 2].map(id => api.libcurlFetch(`frame:1:${id}`, 'https://www.google.com/generate_204', { method: 'GET' })))
    expect(wasmFile).toHaveBeenCalledOnce()
    expect(loadWasm).toHaveBeenCalledOnce()
  })

  it('waits for its file over a line that is gone', async () => {
    vi.useFakeTimers()
    let gone = true
    wasmFile.mockImplementation(async () => {
      if (gone) throw new TypeError('Failed to fetch')
      return new Response('wasm')
    })
    const api = await startWorker()
    const answer = api.libcurlFetch('frame:1:1', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(loadWasm).not.toHaveBeenCalled()
    gone = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await answer).status).toBe(200)
    expect(loadWasm).toHaveBeenCalledOnce()
    // a private window of Safari keeps no file, so the one that came is handed over
    expect(loadWasm.mock.lastCall![0]).toMatch(/^blob:/)
  })

  it('is asked for again after a file that a deploy removed, and starts only once its file is there', async () => {
    let removed = true
    wasmFile.mockImplementation(async () => new Response('', { status: removed ? 404 : 200 }))
    const api = await startWorker()
    await expect(api.libcurlFetch('frame:1:1', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).rejects.toThrow('404')
    await expect(api.libcurlFetch('frame:1:2', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).rejects.toThrow('404')
    expect(loadWasm).not.toHaveBeenCalled()
    removed = false
    expect((await api.libcurlFetch('frame:1:3', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).status).toBe(200)
    expect(loadWasm).toHaveBeenCalledOnce()
  })
})
