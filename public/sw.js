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
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE)
    await cache.addAll(FILES.map((file) => new Request(file, { priority: 'low' })))
    const page = await fetch(SHELL_KEY, { cache: 'no-cache' })
    if (!isHtmlResponse(page)) throw new Error(`ftube-sw: no page, ${page.status}`)
    await cache.put(SHELL_KEY, page)
    await self.skipWaiting()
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

const kept = (request) => caches.match(request, { cacheName: SHELL_CACHE })

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (shouldSkip(url.pathname)) return

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(kept(request).then((file) => file ?? fetch(request)))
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
        return await kept(SHELL_KEY) ?? fetch(request)
      }
    })())
  }
})
