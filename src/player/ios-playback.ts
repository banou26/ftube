const DEFAULT_TRANSITION_WINDOW_MS = 600
const DEFAULT_RETRY_DELAY_MS = 100

const VIDEO_TRANSITION_EVENTS = [
  'webkitpresentationmodechanged',
  'webkitbeginfullscreen',
  'webkitendfullscreen',
  'enterpictureinpicture',
] as const

export interface NativeTransitionResumeTarget {
  paused: boolean
  ended: boolean
  readonly webkitPresentationMode?: string
  play: () => unknown
  addEventListener: (type: string, listener: EventListener) => void
  removeEventListener: (type: string, listener: EventListener) => void
}

export interface NativeTransitionVisibilityTarget {
  hidden: boolean
  visibilityState?: DocumentVisibilityState
  addEventListener: (type: string, listener: EventListener) => void
  removeEventListener: (type: string, listener: EventListener) => void
}

export interface NativeTransitionResumeOptions {
  video: NativeTransitionResumeTarget
  doc?: NativeTransitionVisibilityTarget | null
  windowMs?: number
  retryMs?: number
  now?: () => number
  onResumeError?: (error: unknown) => void
}

export interface NativeTransitionController {
  markExplicitPause: () => void
  destroy: () => void
}

/**
 * Restores playback across native player entry, PiP, presentation and background changes.
 * The fullscreen ponyfill owns exit, including distinguishing Safari's pause from a viewer's.
 */
export const bindNativeTransitionResume = (
  options: NativeTransitionResumeOptions,
): NativeTransitionController => {
  const { video, doc } = options
  const windowMs = options.windowMs ?? DEFAULT_TRANSITION_WINDOW_MS
  const retryMs = options.retryMs ?? DEFAULT_RETRY_DELAY_MS
  const now = options.now ?? (() => Date.now())

  let destroyed = false
  let wasPlaying = !video.paused && !video.ended
  let fullscreen = video.webkitPresentationMode === 'fullscreen'
  let resumesUntil = -Infinity
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const clearRetry = () => {
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  const attemptPlay = () => {
    try {
      void Promise.resolve(video.play()).catch((error) => {
        options.onResumeError?.(error)
      })
    } catch (error) {
      options.onResumeError?.(error)
    }
  }

  const resume = () => {
    attemptPlay()
    clearRetry()
    retryTimer = setTimeout(() => {
      retryTimer = null
      if (destroyed || !wasPlaying || video.ended || !video.paused) return
      attemptPlay()
    }, retryMs)
  }

  const isHidden = () => doc?.hidden || doc?.visibilityState === 'hidden'

  const onTransition = (event?: Event) => {
    const type = event?.type
    const mode = video.webkitPresentationMode
    // Safari announces inline mode just before webkitendfullscreen. The video-only API can
    // send just the latter. The ponyfill owns return to the page. Leaving the tab or
    // switching to picture in picture can also close fullscreen during their own recovery.
    if (type === 'webkitendfullscreen' || (type === 'webkitpresentationmodechanged' && fullscreen && mode === 'inline')) {
      fullscreen = false
      if (mode !== 'picture-in-picture' && !isHidden()) {
        resumesUntil = -Infinity
        clearRetry()
      }
      return
    }
    if (type === 'webkitbeginfullscreen') fullscreen = true
    if (type === 'webkitpresentationmodechanged') fullscreen = mode === 'fullscreen'
    resumesUntil = Math.max(resumesUntil, now() + windowMs)
  }

  const onVisibilityChange = () => {
    if (isHidden()) onTransition()
  }

  const onPlaybackActive = () => {
    wasPlaying = true
    clearRetry()
  }

  const onPause = () => {
    if (destroyed || video.ended || !wasPlaying) {
      wasPlaying = false
      clearRetry()
      return
    }
    if (now() > resumesUntil) {
      wasPlaying = false
      clearRetry()
      return
    }
    resume()
  }

  for (const event of VIDEO_TRANSITION_EVENTS) video.addEventListener(event, onTransition)
  video.addEventListener('play', onPlaybackActive)
  video.addEventListener('playing', onPlaybackActive)
  video.addEventListener('pause', onPause)
  doc?.addEventListener('visibilitychange', onVisibilityChange)

  return {
    markExplicitPause () {
      wasPlaying = false
      clearRetry()
    },
    destroy () {
      if (destroyed) return
      destroyed = true
      clearRetry()
      for (const event of VIDEO_TRANSITION_EVENTS) video.removeEventListener(event, onTransition)
      video.removeEventListener('play', onPlaybackActive)
      video.removeEventListener('playing', onPlaybackActive)
      video.removeEventListener('pause', onPause)
      doc?.removeEventListener('visibilitychange', onVisibilityChange)
    },
  }
}
