import { exitFullscreen, fullscreenEnabled, requestFullscreen } from '@banou/ponyfill/fullscreen'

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
  return requestFullscreen(container).catch(error => {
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
