let warmed: readonly string[] = []
let waiting: string[] = []

const warm = () => {
  const batch = waiting
  waiting = []
  return Promise.allSettled(batch.map(href => fetch(href, { priority: 'low' })
    .then(response => response.ok ? response.arrayBuffer() : Promise.reject(response.status))
    .then(() => {
      const link = document.createElement('link')
      link.rel = 'modulepreload'
      // the same request mode as Vite's own preload links and the import
      link.crossOrigin = ''
      link.href = href
      document.head.append(link)
    }, (status: unknown) => {
      if (status !== 404) waiting.push(href)
    })))
}

/**
 * Hands each service worker that takes over from now on the files the page has loaded so far. It begins with an empty
 * cache, deletes the one before it and keeps only what passes through it, so without this the site would not open
 * offline after a first visit or a deploy. The files come out of the browser's own cache.
 */
export const fillNewWorkers = () => {
  navigator.serviceWorker?.addEventListener('controllerchange', () => {
    const loaded = performance.getEntriesByType('resource').map(({ name }) => name.replace(location.origin, ''))
    // that list ends at 250 entries, pictures included, and the lazy files come late in it
    for (const href of new Set([...loaded, ...warmed])) {
      if (href.startsWith('/assets/')) void fetch(href, { priority: 'low' }).catch(() => {})
    }
  })
}

/**
 * Downloads each file of code in `hrefs` and adds it to the document without running it, so a page opened later still
 * has its code during a network drop, or after a deploy removed its files.
 *
 * Each file is fetched before its modulepreload link is added: Firefox and WebKit keep a failed modulepreload, or a
 * failed import, for the life of the document, while a failed fetch leaves nothing behind (measured 2026-11-10 in
 * Firefox 151 and WebKit 26.5). The link then reads the file from the HTTP cache the fetch filled. A failed file is
 * fetched again when the browser comes back online and every `retryMs`; one answering 404 (a deploy removed it) is not.
 */
export const warmLazyCode = (hrefs: readonly string[], retryMs = 30_000) => {
  warmed = hrefs
  waiting = [...hrefs]
  addEventListener('online', () => void warm())
  setInterval(() => {
    if (waiting.length > 0) void warm()
  }, retryMs)
  void warm()
}

/**
 * Reloads the page once every file `warmLazyCode` still waits for was fetched again. WebKit hands a module whose
 * modulepreload link failed (Vite adds one with each import) on to the next document from its memory cache, so a plain
 * reload fails that page once more; a fetch of the file that works replaces it (measured 2026-11-11, WebKit 26.5).
 */
export const reloadPage = async () => {
  await warm()
  location.reload()
}

/** The files the build listed in the app's `index.html` for `warmLazyCode`; none under the dev server. */
export const lazyCodeList = (): string[] => JSON.parse(document.getElementById('lazy-code')?.textContent ?? '[]')
