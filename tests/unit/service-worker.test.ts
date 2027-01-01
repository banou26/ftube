import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import worker from '../../public/sw.js?raw'

const ORIGIN = 'https://youtube.fkn.app'

const createRequestClass = () => class FakeRequest {
  url: string
  method: string
  headers: Headers
  mode?: string
  priority?: string
  constructor(input: string | FakeRequest | URL, init?: { method?: string, headers?: HeadersInit, mode?: string, priority?: string }) {
    this.url = input instanceof FakeRequest
      ? input.url
      : input instanceof URL
        ? input.href
        : input.startsWith('/')
          ? `${ORIGIN}${input}`
          : input
    this.method = init?.method ?? (input instanceof FakeRequest ? input.method : 'GET')
    this.headers = new Headers(init?.headers ?? (input instanceof FakeRequest ? input.headers : undefined))
    this.mode = init?.mode ?? (input instanceof FakeRequest ? input.mode : undefined)
    this.priority = init?.priority
  }
}

const htmlResponse = (body = '<!doctype html><title>FTube</title>', status = 200) => {
  const response = new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
  Object.defineProperty(response, 'type', { value: 'basic' })
  return response
}

const keyOf = (input: string | { url: string } | URL) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const full = raw.startsWith('/') ? `${ORIGIN}${raw}` : raw
  return full.replace(/#.*$/, '')
}

type FakeCache = {
  match: ReturnType<typeof vi.fn>
  put: ReturnType<typeof vi.fn>
  delete: ReturnType<typeof vi.fn>
}

const setupWorker = (opts: {
  files?: string[]
  fetchImpl?: (request: { url: string }) => Promise<Response>
  putTransform?: (key: string, body: Uint8Array) => Uint8Array | Error | 'drop'
  matchTransform?: (key: string, response: Response) => Response
  deleteErrors?: number
} = {}) => {
  const RequestClass = createRequestClass()
  const listeners = new Map<string, (event: unknown) => void>()
  const skipWaiting = vi.fn(async () => {})
  const stores = new Map<string, Map<string, Uint8Array>>()
  const cacheDeletes: string[] = []
  const matchedUrls: string[] = []
  const cacheObjects = new Map<string, FakeCache>()
  let remainingDeleteErrors = opts.deleteErrors ?? 0

  const getCache = (name: string) => {
    let store = stores.get(name)
    if (!store) {
      store = new Map<string, Uint8Array>()
      stores.set(name, store)
    }
    let cache = cacheObjects.get(name)
    if (!cache) {
      cache = {
        match: vi.fn(async (input: string | { url: string } | URL) => {
          const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          matchedUrls.push(rawUrl)
          const key = keyOf(input)
          const bytes = store!.get(key)
          if (bytes === undefined) return undefined
          const response = new Response(bytes.slice())
          return opts.matchTransform ? opts.matchTransform(key, response) : response
        }),
        put: vi.fn(async (input: string | { url: string } | URL, response: Response) => {
          const key = keyOf(input)
          const raw = new Uint8Array(await response.arrayBuffer())
          const next = opts.putTransform ? opts.putTransform(key, raw) : raw
          if (next === 'drop') return
          if (next instanceof Error) throw next
          store!.set(key, next)
        }),
        delete: vi.fn(async (input: string | { url: string } | URL) => {
          if (remainingDeleteErrors > 0) {
            remainingDeleteErrors -= 1
            throw Object.assign(new Error('NS_ERROR_FILE_NO_DEVICE_SPACE'), { name: 'NS_ERROR_FILE_NO_DEVICE_SPACE' })
          }
          return store!.delete(keyOf(input))
        }),
      }
      cacheObjects.set(name, cache)
    }
    return cache
  }

  const cachesMock = {
    has: vi.fn(async (name: string) => stores.has(name)),
    open: vi.fn(async (name: string) => getCache(name)),
    keys: vi.fn(async () => [...stores.keys()]),
    delete: vi.fn(async (name: string) => {
      cacheDeletes.push(name)
      cacheObjects.delete(name)
      return stores.delete(name)
    }),
  }

  const source = worker
    .replace('__FTUBE_BUILD_ID__', 'test1')
    .replace("'__FTUBE_FILES__'", JSON.stringify(opts.files ?? ['/assets/app.js']))

  const fetchMock = vi.fn(async (request: { url: string }) => {
    if (opts.fetchImpl) return opts.fetchImpl(request)
    if (request.url.endsWith('/')) return htmlResponse()
    return new Response('console.log("ok")', {
      status: 200,
      headers: { 'content-type': 'text/javascript' },
    })
  })

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, hear: (event: unknown) => void) => { listeners.set(type, hear) },
    skipWaiting,
    clients: { claim: vi.fn(async () => {}) },
  }

  // oxlint-disable-next-line typescript/no-implied-eval
  new Function('self', 'Request', 'caches', 'fetch', 'setTimeout', source)(
    self,
    RequestClass,
    cachesMock,
    fetchMock,
    setTimeout,
  )

  const install = async () => {
    let wait: Promise<unknown> | undefined
    listeners.get('install')!({ waitUntil: (promise: Promise<unknown>) => { wait = promise } })
    await wait
  }

  const fetchEvent = async (path: string, mode = 'cors') => {
    let response: Promise<Response> | undefined
    const waited: Promise<unknown>[] = []
    listeners.get('fetch')!({
      request: new RequestClass(`${ORIGIN}${path}`, { method: 'GET', mode }),
      respondWith: (promise: Promise<Response>) => { response = promise },
      waitUntil: (promise: Promise<unknown>) => { waited.push(promise) },
    })
    return { response: response ? await response : undefined, waited }
  }

  const fetchAsset = async (path: string) => (await fetchEvent(path, 'cors')).response

  return { listeners, skipWaiting, stores, cacheDeletes, matchedUrls, cachesMock, fetchMock, getCache, install, fetchEvent, fetchAsset }
}

/** Whether public/sw.js answers a page of its site itself. */
const answersPage = (path: string) => {
  const listeners = new Map<string, (event: unknown) => void>()
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, hear: (event: unknown) => void) => { listeners.set(type, hear) },
  }
  // oxlint-disable-next-line typescript/no-implied-eval
  new Function('self', 'Request', 'fetch', 'setTimeout', worker)(self, class {}, () => new Promise(() => {}), () => {})
  const respondWith = vi.fn()
  listeners.get('fetch')!({ request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}${path}` }, respondWith })
  return respondWith.mock.calls.length > 0
}

afterEach(() => {
  vi.useRealTimers()
})

it('leaves an embed to the site, which has a lighter page for it than the app', () => {
  expect(['/embed/aqz-KE-bpKQ', '/embed?list=PLTEST1'].filter(answersPage)).toEqual([])
})

it('leaves the page that asks YouTube for ftube.fkn.app to the site, or the whole app would open in its hidden frame', () => {
  expect(answersPage('/watch?v=aqz-KE-bpKQ')).toBe(true)
  expect(answersPage('/__yt_engine__/ask')).toBe(false)
})

describe('public/sw.js Cache Storage guards', () => {
  it('installs verified files, looks up with a trailing #, and serves non-empty assets from cache', async () => {
    const sw = setupWorker({ files: ['/assets/app.js', '/assets/style.css'] })
    await sw.install()
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1)
    expect(sw.stores.has('ftube-shell-test1')).toBe(true)
    sw.fetchMock.mockClear()
    sw.matchedUrls.length = 0

    const response = await sw.fetchAsset('/assets/app.js')
    expect(await response?.text()).toBe('console.log("ok")')
    expect(sw.fetchMock).not.toHaveBeenCalled()
    expect(sw.matchedUrls).toEqual([`${ORIGIN}/assets/app.js#`])
  })

  it('installs with an empty file list', async () => {
    const sw = setupWorker({ files: [] })
    await sw.install()
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1)
    expect(sw.stores.get('ftube-shell-test1')?.has(`${ORIGIN}/`)).toBe(true)
  })

  it('rejects install with QuotaExceededError and removes partial cache when a later file writes 0 bytes', async () => {
    const sw = setupWorker({
      files: ['/assets/first.js', '/assets/second.js'],
      putTransform: (key, body) => key.endsWith('/second.js') ? new Uint8Array(0) : body,
    })
    await expect(sw.install()).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(sw.skipWaiting).not.toHaveBeenCalled()
    expect(sw.cacheDeletes).toContain('ftube-shell-test1')
    expect(sw.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('rejects install with QuotaExceededError on truncated 65,536-byte writes and retries delete refusals', async () => {
    vi.useFakeTimers()
    const bigBody = new Uint8Array(130_000).fill(7)
    const sw = setupWorker({
      files: ['/assets/large.js'],
      fetchImpl: async (request) => {
        if (request.url.endsWith('/')) return htmlResponse()
        return new Response(bigBody, { status: 200, headers: { 'content-type': 'text/javascript' } })
      },
      putTransform: () => new Uint8Array(65_536).fill(7),
      deleteErrors: 2,
    })
    const installPromise = sw.install().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1_000)
    const error = await installPromise
    expect(error).toMatchObject({ name: 'QuotaExceededError' })
    expect(sw.skipWaiting).not.toHaveBeenCalled()
    expect(sw.cacheDeletes).toContain('ftube-shell-test1')
    expect(sw.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('still rejects with QuotaExceededError when all 5 cache.delete retries fail', async () => {
    vi.useFakeTimers()
    const sw = setupWorker({
      files: ['/assets/small.js'],
      putTransform: () => new Uint8Array(0),
      deleteErrors: 10,
    })
    const installPromise = sw.install().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(2_000)
    const error = await installPromise
    expect(error).toMatchObject({ name: 'QuotaExceededError' })
    expect(sw.cacheDeletes).toContain('ftube-shell-test1')
    expect(sw.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('fails install when SHELL_KEY writes 0 bytes, when response is empty, or when cache.put silently drops a write', async () => {
    const shellEmpty = setupWorker({
      files: ['/assets/ok.js'],
      putTransform: (key, body) => key === `${ORIGIN}/` ? new Uint8Array(0) : body,
    })
    await expect(shellEmpty.install()).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(shellEmpty.skipWaiting).not.toHaveBeenCalled()
    expect(shellEmpty.stores.has('ftube-shell-test1')).toBe(false)

    const emptyAsset = setupWorker({
      files: ['/assets/empty.js'],
      fetchImpl: async (request) => request.url.endsWith('/') ? htmlResponse() : new Response(null, { status: 200 }),
    })
    await expect(emptyAsset.install()).rejects.toThrow('ftube-sw: empty response')
    expect(emptyAsset.stores.has('ftube-shell-test1')).toBe(false)

    const dropped = setupWorker({
      files: ['/assets/dropped.js'],
      putTransform: () => 'drop',
    })
    await expect(dropped.install()).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(dropped.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('rejects 204 and 206 responses and preserves non-Firefox cache.put errors', async () => {
    for (const status of [204, 206]) {
      const sw = setupWorker({
        files: ['/assets/bad.js'],
        fetchImpl: async (request) => request.url.endsWith('/') ? htmlResponse() : new Response(status === 204 ? null : 'part', { status }),
      })
      await expect(sw.install()).rejects.toThrow(`ftube-sw: /assets/bad.js, ${status}`)
      expect(sw.stores.has('ftube-shell-test1')).toBe(false)
    }

    const otherError = Object.assign(new Error('unexpected storage failure'), { name: 'UnknownError' })
    const sw = setupWorker({
      files: ['/assets/err.js'],
      putTransform: () => otherError,
    })
    await expect(sw.install()).rejects.toBe(otherError)
    expect(sw.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('maps Firefox NS_ERROR_FILE_NO_DEVICE_SPACE (by name or message) to QuotaExceededError and removes the partial cache', async () => {
    const byName = setupWorker({
      files: ['/assets/big.js'],
      putTransform: () => Object.assign(new Error('no space'), { name: 'NS_ERROR_FILE_NO_DEVICE_SPACE' }),
    })
    await expect(byName.install()).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(byName.skipWaiting).not.toHaveBeenCalled()
    expect(byName.cacheDeletes).toContain('ftube-shell-test1')
    expect(byName.stores.has('ftube-shell-test1')).toBe(false)

    const byMessage = setupWorker({
      files: ['/assets/big.js'],
      putTransform: () => new Error('NS_ERROR_FILE_NO_DEVICE_SPACE while writing'),
    })
    await expect(byMessage.install()).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(byMessage.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('bounds install concurrency to 6 and waits for in-flight workers before deleting partial cache', async () => {
    let active = 0
    let maxActive = 0
    let releaseSlow!: () => void
    const slowGate = new Promise<void>((resolve) => { releaseSlow = resolve })
    const files = Array.from({ length: 8 }, (_, i) => `/assets/f${i}.js`)
    const events: string[] = []
    const sw = setupWorker({
      files,
      fetchImpl: async (request) => {
        if (request.url.endsWith('/')) return htmlResponse()
        active += 1
        maxActive = Math.max(maxActive, active)
        if (request.url.endsWith('/f0.js')) {
          await slowGate
          active -= 1
          events.push('slow-done')
          return new Response('slow', { status: 200 })
        }
        await Promise.resolve()
        active -= 1
        if (request.url.endsWith('/f1.js')) return new Response('bad', { status: 500 })
        return new Response('ok', { status: 200 })
      },
    })
    const installPromise = sw.install().catch((error: unknown) => error)
    await vi.waitFor(() => expect(maxActive).toBe(6))
    events.push('before-release')
    releaseSlow()
    const error = await installPromise
    expect(error).toBeInstanceOf(Error)
    expect(events).toEqual(['before-release', 'slow-done'])
    expect(sw.stores.has('ftube-shell-test1')).toBe(false)
  })

  it('treats a pre-existing 0-byte cached asset or shell page as missing, deletes it via waitUntil, and falls back to network', async () => {
    const sw = setupWorker({
      files: ['/assets/app.js'],
      fetchImpl: async () => new Response('fresh from network', { status: 200 }),
    })
    sw.stores.set('ftube-shell-test1', new Map([
      [`${ORIGIN}/assets/app.js`, new Uint8Array(0)],
      [`${ORIGIN}/`, new Uint8Array(0)],
    ]))
    const asset = await sw.fetchEvent('/assets/app.js', 'cors')
    expect(await asset.response?.text()).toBe('fresh from network')
    expect(asset.waited.length).toBe(1)
    await Promise.all(asset.waited)
    expect(sw.stores.get('ftube-shell-test1')?.has(`${ORIGIN}/assets/app.js`)).toBe(false)

    sw.fetchMock.mockImplementationOnce(async () => { throw new Error('offline') })
    sw.fetchMock.mockImplementationOnce(async () => htmlResponse('<!doctype html>fallback'))
    const nav = await sw.fetchEvent('/watch?v=test', 'navigate')
    expect(await nav.response?.text()).toBe('<!doctype html>fallback')
    expect(nav.waited.length).toBe(1)
    await Promise.all(nav.waited)
    expect(sw.stores.get('ftube-shell-test1')?.has(`${ORIGIN}/`)).toBe(false)
  })

  it('handles empty leading chunks in hasBytes, response.body === null, and hit.clone() errors without deleting valid cache', async () => {
    const sw = setupWorker({
      matchTransform: (key, response) => {
        if (key.endsWith('/chunked.js')) {
          return new Response(new ReadableStream({
            start (controller) {
              controller.enqueue(new Uint8Array(0))
              controller.enqueue(new Uint8Array([65]))
              controller.close()
            },
          }))
        }
        if (key.endsWith('/throw-clone.js')) {
          Object.defineProperty(response, 'clone', { value: () => { throw new Error('clone failed') } })
        }
        return response
      },
      fetchImpl: async () => new Response('network fallback', { status: 200 }),
    })
    sw.stores.set('ftube-shell-test1', new Map([
      [`${ORIGIN}/assets/chunked.js`, new Uint8Array([65])],
      [`${ORIGIN}/assets/throw-clone.js`, new Uint8Array([66])],
    ]))

    const chunked = await sw.fetchAsset('/assets/chunked.js')
    expect(await chunked?.text()).toBe('A')

    const cloned = await sw.fetchAsset('/assets/throw-clone.js')
    expect(await cloned?.text()).toBe('network fallback')
    expect(sw.stores.get('ftube-shell-test1')?.has(`${ORIGIN}/assets/throw-clone.js`)).toBe(true)
  })

  it('does not create an empty shell cache when kept runs before any install', async () => {
    const sw = setupWorker({
      fetchImpl: async () => new Response('network'),
    })
    const response = await sw.fetchAsset('/assets/app.js')
    expect(await response?.text()).toBe('network')
    expect(sw.cachesMock.has).toHaveBeenCalledWith('ftube-shell-test1')
    expect(sw.cachesMock.open).not.toHaveBeenCalled()
    expect(sw.stores.has('ftube-shell-test1')).toBe(false)
  })
})
