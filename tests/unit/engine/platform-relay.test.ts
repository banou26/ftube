import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { RELAY_NONCE_HEADER } from '../../../src/engine/relay-nonce'
import { MockWorker } from './mock-worker'

const steps: string[] = []
let exposed = false
const relayWorker = vi.fn(async () => { steps.push('the worker is relayed') })
const cloudFetch = vi.fn(async (_url: string, _init: RequestInit) => {
  steps.push('the page asks')
  return new Response('{}')
})

vi.mock('@fkn/lib', () => ({
  FORGEABLE_HEADERS: ['cookie'],
  cloud: { fetch: cloudFetch },
  relayOf: (response: Response) => response.headers.get('test-relay') ?? undefined,
  isExtensionExposed: () => exposed,
  relayWorker,
  setMissingExtensionHandler: () => {},
}))

vi.mock('../../../src/social', () => ({
  get social() {
    steps.push('Social loads')
    return {}
  },
}))

describe("the relay's requests", () => {
  beforeEach(() => {
    vi.resetModules()
    steps.length = 0
    cloudFetch.mockClear()
    vi.stubGlobal('Worker', MockWorker)
    vi.stubGlobal('fetch', async () => new Response('the code of the worker'))
    vi.stubGlobal('window', { addEventListener: () => {} })
    vi.stubGlobal('document', {
      createElement: () => ({ addEventListener: (type: string, listener: () => void) => { if (type === 'load') queueMicrotask(listener) } }),
      body: { appendChild: () => {} },
    })
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([false, true])('loads Social once the page has its final broker channel (extension: %s)', async extension => {
    exposed = extension
    const { loadLiveActivitySocial } = await import('../../../src/social/live-activity-bridge')
    const first = loadLiveActivitySocial()
    expect(loadLiveActivitySocial()).toBe(first)
    await first
    expect(steps).toEqual(extension ? ['Social loads'] : ['the worker is relayed', 'Social loads'])
    exposed = false
  })

  const start = async () => {
    const { startPlatform } = await import('../../../src/engine/platform')
    return startPlatform()
  }

  it('carries This computer only on the watch page that came without a relay', async () => {
    const { relayFetch } = await start()
    const url = 'https://www.youtube.com/watch?v=dockvid0001'
    expect((await relayFetch(url, {})).fromDevice).toBe(true)
    cloudFetch.mockResolvedValueOnce(new Response('{}', { headers: { 'test-relay': 'one' } }))
    expect((await relayFetch(url, {})).fromDevice).toBe(false)
  })

  // relaying the worker ends the calls that the page has under way
  it.each([false, true])('go out from the page itself, once the worker is relayed (the extension was there at first: %s)', async (extension) => {
    exposed = extension
    const { extFetch, relayFetch } = await start()
    exposed = false
    expect(await extFetch('https://www.youtube.com/iframe_api', { method: 'GET' })).toBeNull()
    await relayFetch('https://www.youtube.com/iframe_api', { method: 'GET', headers: { accept: '*/*' } })
    expect(steps).toEqual(['the worker is relayed', 'the page asks'])
    expect(cloudFetch.mock.lastCall![1].headers).toEqual({ accept: '*/*' })
  })

  it('carry a new nonce each time where the answer must be fresh', async () => {
    const { relayFetch } = await start()
    await relayFetch('https://www.youtube.com/sw.js_data', { method: 'GET' })
    await relayFetch('https://www.youtube.com/sw.js_data', { method: 'GET' })
    const nonces = cloudFetch.mock.calls.map(([, init]) => (init.headers as Record<string, string>)[RELAY_NONCE_HEADER])
    expect(nonces[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(new Set(nonces).size).toBe(2)
  })
})
