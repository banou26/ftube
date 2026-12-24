import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EgressApi } from '../../../src/engine/protocol'

import { EGRESS_KEY } from '../../../src/engine/protocol'

const expose = vi.fn()
const loadWasm = vi.fn(async (_url: string) => {})
const libcurlFetch = vi.fn(async (_url: string) => new Response('media'))
const wasmFile = vi.fn(async (_url: string) => new Response())

vi.mock('@fkn/lib/net', () => ({ connect: () => ({ on: () => {}, write: () => {}, destroy: () => {} }) }))
vi.mock('osra', () => ({ expose, transfer: <T>(value: T) => value }))
vi.mock('libcurl.js', () => ({ libcurl: { load_wasm: loadWasm, set_websocket: () => {}, fetch: libcurlFetch } }))

// the worker exposes its api only once the engine hands it a port, so this plays the engine
const startWorker = async () => {
  const listeners: ((event: { data: unknown }) => void)[] = []
  vi.stubGlobal('self', { addEventListener: (_type: string, listener: (event: { data: unknown }) => void) => listeners.push(listener) })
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
    vi.unstubAllGlobals()
  })

  it('is loaded once, with the first request, and not as the worker starts', async () => {
    const api = await startWorker()
    expect(wasmFile).not.toHaveBeenCalled()
    await Promise.all([1, 2].map(id => api.libcurlFetch(`frame:1:${id}`, 'https://www.google.com/generate_204', { method: 'GET' })))
    expect(wasmFile).toHaveBeenCalledOnce()
    expect(loadWasm).toHaveBeenCalledOnce()
  })

  it.each([
    ['a connection that was lost', async () => { throw new TypeError('Failed to fetch') }],
    ['a file that a deploy removed', async () => new Response('', { status: 404 })],
  ])('is asked for again after %s, and starts only once its file is there', async (_name, answer) => {
    wasmFile.mockImplementationOnce(answer).mockImplementationOnce(answer)
    const api = await startWorker()
    await expect(api.libcurlFetch('frame:1:1', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).rejects.toThrow()
    await expect(api.libcurlFetch('frame:1:2', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).rejects.toThrow()
    expect(loadWasm).not.toHaveBeenCalled()
    expect((await api.libcurlFetch('frame:1:3', 'https://rr1.googlevideo.com/videoplayback', { method: 'POST' })).status).toBe(200)
    expect(loadWasm).toHaveBeenCalledOnce()
    expect(loadWasm.mock.lastCall![0]).toBe(wasmFile.mock.lastCall![0])
    expect(loadWasm.mock.lastCall![0]).toMatch(/libcurl\.wasm$/)
  })
})
