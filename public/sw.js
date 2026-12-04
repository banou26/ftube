const SHELL_CACHE = 'ftube-shell-__FTUBE_BUILD_ID__'
const SHELL_KEY = new Request('/', { method: 'GET' })
const SKIP_PREFIXES = ['/__yt_scramjet__/', '/__yt_engine__/', '/__oembed', '/oembed', '/api/']

const shouldSkip = (pathname) =>
  pathname === '/sw.js'
  || pathname === '/assets/404.html'
  || SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix))

const isHtmlResponse = (response) =>
  response.status === 200
  && response.type === 'basic'
  && !response.redirected
  && (response.headers.get('content-type') ?? '').includes('text/html')

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(async (cache) => {
        const response = await fetch(SHELL_KEY, { cache: 'no-cache' })
        if (isHtmlResponse(response)) await cache.put(SHELL_KEY, response)
      })
      .catch(() => {})
      .then(() => self.skipWaiting()),
  )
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

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (shouldSkip(url.pathname)) return

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) return cached
        const response = await fetch(request)
        if (response.status === 200 && response.type === 'basic' && !response.redirected) {
          void cache.put(request, response.clone()).catch(() => {})
        }
        return response
      }),
    )
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        try {
          const response = await fetch(SHELL_KEY, { cache: 'no-cache' })
          if (isHtmlResponse(response)) {
            void cache.put(SHELL_KEY, response.clone()).catch(() => {})
            return response
          }
          if (response.redirected) return fetch(request)
          return response
        } catch {
          const cached = await cache.match(SHELL_KEY)
          if (cached) return cached
          throw new Error('ftube-sw: navigation failed offline')
        }
      }),
    )
  }
})
