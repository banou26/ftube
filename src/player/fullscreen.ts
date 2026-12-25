import { exitFullscreen, fullscreenElement, fullscreenEnabled, requestFullscreen } from '@banou/ponyfill/fullscreen'

type WebKitDocument = Document & {
  webkitFullscreenElement?: Element | null
}

type WebKitElement = Element & {
  webkitRequestFullscreen?: () => Promise<void> | void
}

type WebKitVideo = HTMLVideoElement & {
  webkitPresentationMode?: 'inline' | 'fullscreen' | 'picture-in-picture'
  webkitDisplayingFullscreen?: boolean
}

/** Returns the active element in standard or WebKit-prefixed fullscreen, if any. */
export const getFullscreenElement = (doc: Document = document): Element | null =>
  doc.fullscreenElement ?? (doc as WebKitDocument).webkitFullscreenElement ?? null

/** Reports whether `video` is currently in WebKit native or presentation fullscreen. */
export const isVideoFullscreen = (video: HTMLVideoElement | null | undefined): boolean => {
  if (!video) return false
  const webkit = video as WebKitVideo
  return webkit.webkitPresentationMode === 'fullscreen'
    || (webkit.webkitPresentationMode !== 'picture-in-picture' && webkit.webkitDisplayingFullscreen === true)
}

/** Reports whether either an HTML fullscreen element or WebKit video fullscreen is active. */
export const isPlayerFullscreen = (
  video?: HTMLVideoElement | null,
  doc: Document = document,
): boolean => getFullscreenElement(doc) !== null || isVideoFullscreen(video)

const canElementFullscreen = (element: Element | null | undefined, doc: Document): element is Element => {
  if (!element || !fullscreenEnabled(doc)) return false
  const el = element as WebKitElement
  return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function'
}

/** Turns a phone that is held upright to a wide video, as YouTube does, also where its rotation is locked. A computer refuses. */
const turnTo = (video: HTMLVideoElement | null | undefined, doc: Document) => {
  if (!video || video.videoWidth <= video.videoHeight) return
  const orientation = doc.defaultView?.screen.orientation as ScreenOrientation & { lock?: (to: 'landscape') => Promise<void> } | undefined
  orientation?.lock?.('landscape').catch(() => {})
}

/**
 * Prefer the whole player, then try its video if the container request fails.
 * On video-only devices the native call must run in the original tap, before any await.
 */
export const togglePlayerFullscreen = (
  container: Element | null | undefined,
  video: HTMLVideoElement | null | undefined,
  doc: Document = document,
): Promise<void> => {
  if (isPlayerFullscreen(video, doc)) return exitFullscreen(doc, video)
  if (!canElementFullscreen(container, doc)) {
    return video && fullscreenEnabled(doc, video) ? requestFullscreen(video) : Promise.resolve()
  }
  return requestFullscreen(container).then(() => turnTo(video, doc), error => {
    if (!video || video === container || video.isConnected === false || video.ownerDocument !== doc) throw error
    if (!isPlayerFullscreen(video, doc)) return requestFullscreen(video)
  })
}

/** Subscribes to standard and WebKit fullscreen state changes on `document` and an optional `<video>`. */
export const subscribeFullscreen = (
  onChange: () => void,
  video?: HTMLVideoElement | null,
  doc: Document = document,
): (() => void) => {
  doc.addEventListener('fullscreenchange', onChange)
  doc.addEventListener('webkitfullscreenchange', onChange)
  if (video) {
    video.addEventListener('webkitbeginfullscreen', onChange)
    video.addEventListener('webkitendfullscreen', onChange)
    video.addEventListener('webkitpresentationmodechanged', onChange)
  }
  return () => {
    doc.removeEventListener('fullscreenchange', onChange)
    doc.removeEventListener('webkitfullscreenchange', onChange)
    if (video) {
      video.removeEventListener('webkitbeginfullscreen', onChange)
      video.removeEventListener('webkitendfullscreen', onChange)
      video.removeEventListener('webkitpresentationmodechanged', onChange)
    }
  }
}

const FULLSCREEN_EXIT_SETTLE_MS = 300

/**
 * Leaves active document or WebKit video fullscreen so browser-level permission sheets,
 * inline auth modals, and sign-in toasts are never hidden beneath a top-layer element.
 * Resolves immediately when not in fullscreen and swallows exit failures so sign-in continues.
 */
export const exitFullscreenIfActive = async (
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): Promise<void> => {
  if (!doc || !fullscreenElement(doc)) return
  try {
    await exitFullscreen(doc)
  } catch {
    return
  }
  // Prefixed WebKit exit APIs can resolve synchronously before the fullscreen element clears.
  if (!fullscreenElement(doc) || typeof doc.addEventListener !== 'function') return
  await new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      doc.removeEventListener('fullscreenchange', onChange)
      doc.removeEventListener('webkitfullscreenchange', onChange)
      resolve()
    }
    const onChange = () => {
      if (!fullscreenElement(doc)) finish()
    }
    const timer = setTimeout(finish, FULLSCREEN_EXIT_SETTLE_MS)
    doc.addEventListener('fullscreenchange', onChange)
    doc.addEventListener('webkitfullscreenchange', onChange)
    if (!fullscreenElement(doc)) finish()
  })
}
