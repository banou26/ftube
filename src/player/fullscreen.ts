import { exitFullscreen, fullscreenElement, fullscreenEnabled, requestFullscreen } from '@banou/ponyfill/fullscreen'

import { isTypingElement } from '../navigation/spatial'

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

const isWide = (video: HTMLVideoElement) => video.videoWidth > video.videoHeight

const isSideways = (orientation: ScreenOrientation) => Boolean(orientation.type?.startsWith('landscape'))

/**
 * Turns a phone that is held upright to a wide video, as YouTube does, also where its rotation is locked. A computer refuses. One
 * that is held sideways stays free, so that turning it back closes full screen (`followTurns`).
 */
const turnTo = (video: HTMLVideoElement | null | undefined, doc: Document) => {
  const orientation = doc.defaultView?.screen.orientation as ScreenOrientation & { lock?: (to: 'landscape') => Promise<void> } | undefined
  if (!video || !isWide(video) || !orientation || isSideways(orientation)) return
  orientation.lock?.('landscape').catch(() => {})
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

/**
 * Opens full screen as a phone is turned while a wide video plays, and closes it as the phone is turned back, as in YouTube's app. A
 * browser lets a page do that without a press only while it tells of the turn. Safari on an iPhone never does: there the video gets
 * the height of the window instead (`src/routes/watch.tsx`).
 */
export const followTurns = (video: HTMLVideoElement) => {
  const { orientation } = screen
  if (!orientation?.addEventListener) return
  const onTurn = () => {
    // a tablet has room for the page beside the video either way, and so has a phone that folds while it is open
    if (Math.min(screen.width, screen.height) > 500) return
    const sideways = isSideways(orientation)
    const player = video.closest('[data-player-root]')
    if (!isWide(video) || sideways === isPlayerFullscreen(video) || !canElementFullscreen(player, document)) return
    if (!sideways) void exitFullscreen(document, video).catch(() => {})
    // a window that is open would be left behind
    else if (!video.paused && !isTypingElement(document.activeElement) && !document.querySelector('[aria-modal="true"]')) void requestFullscreen(player).catch(() => {})
  }
  orientation.addEventListener('change', onTurn)
  return () => orientation.removeEventListener('change', onTurn)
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
