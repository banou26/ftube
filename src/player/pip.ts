import { exitCompositePip, isVideoInCompositePip, subscribeCompositePip } from './pip-composite'

type WebKitPresentationMode = 'inline' | 'fullscreen' | 'picture-in-picture'

type WebKitPipVideo = HTMLVideoElement & {
  webkitPresentationMode?: WebKitPresentationMode
  webkitSupportsPresentationMode?: (mode: WebKitPresentationMode) => boolean
  webkitSetPresentationMode?: (mode: WebKitPresentationMode) => void
}

const hasStandardPip = (video: HTMLVideoElement, doc: Document): boolean =>
  doc.pictureInPictureEnabled === true && typeof video.requestPictureInPicture === 'function'

/** Reports whether `video` exposes WebKit presentation-mode Picture-in-Picture APIs. */
export const hasWebKitPresentationMode = (video: HTMLVideoElement): video is WebKitPipVideo =>
  typeof (video as WebKitPipVideo).webkitSetPresentationMode === 'function'

/** Reports whether WebKit presentation-mode Picture-in-Picture is available for `video`. */
export const hasWebKitPip = (video: HTMLVideoElement): video is WebKitPipVideo => {
  const webkit = video as WebKitPipVideo
  return hasWebKitPresentationMode(video)
    && webkit.webkitSupportsPresentationMode?.('picture-in-picture') === true
}

/** Reports whether W3C Video Picture-in-Picture is available on `doc`. */
export const canRequestNativePip = (
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): boolean => Boolean(
  doc
  && doc.pictureInPictureEnabled === true
  && typeof HTMLVideoElement !== 'undefined'
  && typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function',
)

/** Reports whether W3C or WebKit Picture-in-Picture is supported for `video`. */
export const isPipSupported = (
  video: HTMLVideoElement | null | undefined,
  doc: Document = document,
): boolean => {
  if (!video || video.disablePictureInPicture) return false
  return hasStandardPip(video, doc) || hasWebKitPip(video)
}

/** Reports whether `video` itself (not a composite mirror) is presented in W3C or WebKit PiP. */
export const isDirectVideoInPip = (
  video: HTMLVideoElement | null | undefined,
  doc: Document = document,
): boolean => {
  if (!video) return false
  if (doc.pictureInPictureElement === video) return true
  return (video as WebKitPipVideo).webkitPresentationMode === 'picture-in-picture'
}

/** Reports whether `video` is currently presented in direct or composite Picture-in-Picture. */
export const isVideoInPip = (
  video: HTMLVideoElement | null | undefined,
  doc: Document = document,
): boolean => {
  if (!video) return false
  return isDirectVideoInPip(video, doc) || isVideoInCompositePip(video)
}

/** Exits any active direct W3C or WebKit Picture-in-Picture session. */
export const exitDirectVideoPip = (
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  video?: HTMLVideoElement | null,
): void => {
  if (doc?.pictureInPictureElement && typeof doc.exitPictureInPicture === 'function') {
    void doc.exitPictureInPicture().catch(() => {})
  }
  const webkit = video as WebKitPipVideo | null | undefined
  if (webkit?.webkitPresentationMode === 'picture-in-picture' && typeof webkit.webkitSetPresentationMode === 'function') {
    try {
      webkit.webkitSetPresentationMode('inline')
    } catch {
      // Ignore synchronous Safari InvalidStateError outside active transition.
    }
  }
}

/**
 * Toggles Picture-in-Picture for `video`, keeping WebKit `webkitSetPresentationMode`
 * calls synchronous inside the user gesture for iOS Safari.
 */
export const toggleVideoPip = (
  video: HTMLVideoElement | null | undefined,
  doc: Document = document,
): Promise<void> => {
  if (!video) return Promise.resolve()
  if (isVideoInCompositePip(video)) {
    exitCompositePip()
    return Promise.resolve()
  }
  if (doc.pictureInPictureElement === video) {
    return doc.exitPictureInPicture().catch(() => {})
  }
  const webkit = video as WebKitPipVideo
  if (webkit.webkitPresentationMode === 'picture-in-picture' && typeof webkit.webkitSetPresentationMode === 'function') {
    try {
      webkit.webkitSetPresentationMode('inline')
    } catch {
      // Ignore synchronous Safari InvalidStateError outside active transition.
    }
    return Promise.resolve()
  }
  if (video.disablePictureInPicture) return Promise.resolve()
  if (hasWebKitPip(video)) {
    try {
      webkit.webkitSetPresentationMode?.('picture-in-picture')
      return Promise.resolve()
    } catch {
      // Ignore synchronous Safari InvalidStateError before media metadata is ready.
    }
  }
  if (hasStandardPip(video, doc)) {
    return video.requestPictureInPicture().then(() => undefined, () => {})
  }
  return Promise.resolve()
}

/** Subscribes to W3C, WebKit, and composite Picture-in-Picture changes plus metadata readiness for `video`. */
export const subscribeVideoPip = (
  video: HTMLVideoElement,
  onChange: () => void,
): (() => void) => {
  video.addEventListener('enterpictureinpicture', onChange)
  video.addEventListener('leavepictureinpicture', onChange)
  video.addEventListener('webkitpresentationmodechanged', onChange)
  video.addEventListener('loadedmetadata', onChange)
  const unsubscribeComposite = subscribeCompositePip(video, onChange)
  return () => {
    unsubscribeComposite()
    video.removeEventListener('enterpictureinpicture', onChange)
    video.removeEventListener('leavepictureinpicture', onChange)
    video.removeEventListener('webkitpresentationmodechanged', onChange)
    video.removeEventListener('loadedmetadata', onChange)
  }
}
