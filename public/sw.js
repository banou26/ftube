const SHELL_CACHE = 'ftube-shell-__FTUBE_BUILD_ID__'
// the build writes the list here (vite.config.ts)
const FILES = '__FTUBE_FILES__'
const SHELL_KEY = new Request('/', { method: 'GET' })
const SKIP_PREFIXES = ['/__yt_scramjet__/', '/__yt_engine__/', '/__oembed', '/oembed', '/api/', '/embed']
// a connection can be up and dead, and then no request ever ends
const PATIENCE_MS = 4_000

const shouldSkip = (pathname) =>
  pathname === '/sw.js'
  || pathname === '/assets/404.html'
  || SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix))

const isHtmlResponse = (response) =>
  response.status === 200
  && response.type === 'basic'
  && !response.redirected
  && (response.headers.get('content-type') ?? '').includes('text/html')

// It takes over once it holds a whole build, and until then the one before it answers with its own: the page of one
// build opens blank with the files of another. Most of the files come out of the browser's own cache.
// Unbundled worker, so keep the Cache Storage guards inline (trailing `#` lookup for Chromium and verified write
// readback for Firefox 153 full-disk empty/truncated writes).
const INSTALL_CONCURRENCY = 6

const matchHash = (cache, request) => {
  const normalized = request instanceof Request ? request : new Request(request)
  return cache.match(new Request(`${normalized.url}#`, {
    method: normalized.method,
    headers: normalized.headers,
  }))
}

const sizeOf = async (response) => {
  if (!response.body) return (await response.arrayBuffer()).byteLength
  let size = 0
  await response.body.pipeTo(new WritableStream({
    write: ({ byteLength }) => { size += byteLength },
  }))
  return size
}

const hasBytes = async (response) => {
  if (!response.body) return (await response.arrayBuffer()).byteLength > 0
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (value && value.byteLength > 0) {
        void reader.cancel().catch(() => {})
        return true
      }
      if (done) return false
    }
  } finally {
    reader.releaseLock?.()
  }
}

const quotaExceeded = (message) =>
  typeof DOMException === 'function'
    ? new DOMException(message, 'QuotaExceededError')
    : Object.assign(new Error(message), { name: 'QuotaExceededError' })

const isFirefoxQuota = (error) => {
  const name = error && typeof error === 'object' ? error.name : ''
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error ?? '')
  return name === 'NS_ERROR_FILE_NO_DEVICE_SPACE' || message.includes('NS_ERROR_FILE_NO_DEVICE_SPACE')
}

const takeOut = async (cache, request, tries = 5) => {
  try {
    return await cache.delete(request)
  } catch (error) {
    if (tries === 1) throw error
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    return takeOut(cache, request, tries - 1)
  }
}

const verifiedPut = async (cache, request, response, onFail) => {
  const coming = sizeOf(response.clone()).then(
    (size) => ({ ok: true, size }),
    (error) => ({ ok: false, error }),
  )
  try {
    await cache.put(request, response)
  } catch (error) {
    onFail?.()
    void response.body?.cancel?.().catch(() => {})
    throw isFirefoxQuota(error) ? quotaExceeded('the cache has no room for the answer') : error
  }
  const incoming = await coming
  if (!incoming.ok) {
    onFail?.()
    throw incoming.error
  }
  const found = await matchHash(cache, request)
  const kept = found
    ? await sizeOf(found).then(
      (size) => ({ ok: true, size }),
      (error) => ({ ok: false, error }),
    )
    : { ok: true, size: 0 }
  if (!kept.ok) {
    onFail?.()
    await takeOut(cache, request).catch(() => {})
    throw kept.error
  }
  if (incoming.size === 0 || !found || kept.size < incoming.size) {
    onFail?.()
    await takeOut(cache, request).catch(() => {})
    throw incoming.size === 0
      ? new Error('ftube-sw: empty response')
      : quotaExceeded(`the cache has room for ${kept.size} of ${incoming.size} bytes`)
  }
}

const cacheFile = async (cache, file, onFail) => {
  const request = new Request(file, { priority: 'low' })
  const response = await fetch(request)
  if (response.status !== 200) {
    onFail?.()
    throw new Error(`ftube-sw: ${file}, ${response.status}`)
  }
  await verifiedPut(cache, request, response, onFail)
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE)
    try {
      let next = 0
      let failed = false
      const markFailed = () => { failed = true }
      const workers = Array.from({ length: Math.min(INSTALL_CONCURRENCY, FILES.length) }, async () => {
        while (!failed && next < FILES.length) {
          const file = FILES[next++]
          try {
            await cacheFile(cache, file, markFailed)
          } catch (error) {
            failed = true
            throw error
          }
        }
      })
      const results = await Promise.allSettled(workers)
      const failure = results.find((result) => result.status === 'rejected')
      if (failure) throw failure.reason
      const page = await fetch(SHELL_KEY, { cache: 'no-cache' })
      if (!isHtmlResponse(page)) throw new Error(`ftube-sw: no page, ${page.status}`)
      await verifiedPut(cache, SHELL_KEY, page, markFailed)
      await self.skipWaiting()
    } catch (error) {
      await caches.delete(SHELL_CACHE).catch(() => {})
      throw error
    }
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names
          .filter((name) => name.startsWith('ftube-shell-') && name !== SHELL_CACHE)
          .map((name) => caches.delete(name)),
      ))
      .then(() => self.clients.claim()),
  )
})

const kept = async (request, waitUntil) => {
  if (!(await caches.has(SHELL_CACHE))) return undefined
  const cache = await caches.open(SHELL_CACHE)
  const hit = await matchHash(cache, request)
  if (!hit) return undefined
  let clone
  try {
    clone = hit.clone()
  } catch {
    return undefined
  }
  let nonEmpty
  try {
    nonEmpty = await hasBytes(clone)
  } catch {
    return undefined
  }
  if (nonEmpty) return hit
  const removal = takeOut(cache, request).catch(() => {})
  if (waitUntil) waitUntil(removal)
  return undefined
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (shouldSkip(url.pathname)) return
  const waitUntil = typeof event.waitUntil === 'function' ? (promise) => event.waitUntil(promise) : undefined

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(kept(request, waitUntil).then((file) => file ?? fetch(request)))
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const page = await Promise.race([
          fetch(SHELL_KEY, { cache: 'no-cache' }),
          new Promise((_, reject) => { setTimeout(reject, PATIENCE_MS) }),
        ])
        return page.redirected ? fetch(request) : page
      } catch {
        return await kept(SHELL_KEY, waitUntil) ?? fetch(request)
      }
    })())
  }
})
