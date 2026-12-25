import { lineAnswers, lineWasGone } from './engine/line'
import { startupTiming } from './perf'

let waiting: string[] = []

const preload = (href: string) => {
  const link = document.createElement('link')
  link.rel = 'modulepreload'
  // the same request mode as Vite's own preload links and the import
  link.crossOrigin = ''
  link.href = href
  document.head.append(link)
}

const warm = () => {
  const batch = waiting
  waiting = []
  return Promise.allSettled(batch.map(href => fetch(href, { priority: 'low' })
    .then(response => response.ok ? response.arrayBuffer() : Promise.reject(response.status))
    .then(() => preload(href), (status: unknown) => {
      if (status !== 404) waiting.push(href)
    })))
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
  waiting = [...hrefs]
  addEventListener('online', () => void warm())
  setInterval(() => {
    if (waiting.length > 0) void warm()
  }, retryMs)
  void warm()
}

/**
 * Reloads the page once every file it starts with, and every one `warmLazyCode` still waits for, was fetched again. WebKit
 * hands a module whose modulepreload link failed on to the next document from its memory cache, so a plain reload fails
 * that page once more; a fetch of the file that works replaces it (measured 2026-11-11, WebKit 26.5).
 */
export const reloadPage = async () => {
  const preloads = [...document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload]')]
  await Promise.all([warm(), ...preloads.map(({ href }) => fetch(href).catch(() => {}))])
  location.reload()
}

/**
 * For a file of code that failed more than once: whether only a reload brings it. Firefox, Safari and Chromium 149 never ask again
 * for one that failed, Chrome 159 does (measured 2026-12-26). Where the line was gone until now and nothing has played yet, the
 * page reloads by itself.
 */
export const onlyReloadHelps = async () => {
  const wasGone = lineWasGone()
  if (!await lineAnswers()) return false
  if (wasGone && startupTiming('first-frame') === undefined) void reloadPage()
  return true
}

/** The files the build listed in the app's `index.html` for `warmLazyCode`; none under the dev server. */
export const lazyCodeList = (): string[] => JSON.parse(document.getElementById('lazy-code')?.textContent ?? '[]')

const routeCodeList = (route: 'watch' | 'embed'): string[] => JSON.parse(document.getElementById('route-preload')?.textContent ?? '{}')[route] ?? []

/** The ones among them that a video's page is made of. */
export const watchCodeList = () => routeCodeList('watch')

/** Downloads at once all that an embed's page needs to play, where each import would only find the files of the next. */
export const preloadEmbedCode = () => routeCodeList('embed').forEach(preload)
