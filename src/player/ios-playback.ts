const DEFAULT_TRANSITION_WINDOW_MS = 600
// How Safari pauses a video that leaves full screen (iOS 26.5, measured 2026-12-23): 0.7 s after it said so when the page
// closed it, and 0.07 s before when a person did
const LEAVING_WINDOW_MS = 1_500
const CLOSING_PAUSE_MS = 300
const DEFAULT_RETRY_DELAY_MS = 100

const VIDEO_TRANSITION_EVENTS = [
  'webkitpresentationmodechanged',
  'webkitbeginfullscreen',
  'enterpictureinpicture',
] as const

export interface NativeTransitionResumeTarget {
  paused: boolean
  ended: boolean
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
 * Resumes playback when iOS Safari fires an involuntary `pause` across native fullscreen, PiP, presentation-mode, or
 * background transitions, while honoring explicit pauses and natural playback completion.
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
  let resumesUntil = 0
  let stoppedAt = -Infinity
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

  const onTransition = () => {
    resumesUntil = Math.max(resumesUntil, now() + windowMs)
  }

  const onLeave = () => {
    resumesUntil = now() + LEAVING_WINDOW_MS
    if (!video.paused || video.ended || now() - stoppedAt > CLOSING_PAUSE_MS) return
    wasPlaying = true
    resume()
  }

  const onVisibilityChange = () => {
    if (doc && (doc.hidden || doc.visibilityState === 'hidden')) onTransition()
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
      stoppedAt = now()
      clearRetry()
      return
    }
    resume()
  }

  for (const event of VIDEO_TRANSITION_EVENTS) video.addEventListener(event, onTransition)
  video.addEventListener('webkitendfullscreen', onLeave)
  video.addEventListener('play', onPlaybackActive)
  video.addEventListener('playing', onPlaybackActive)
  video.addEventListener('pause', onPause)
  doc?.addEventListener('visibilitychange', onVisibilityChange)

  return {
    markExplicitPause () {
      wasPlaying = false
      stoppedAt = -Infinity
      clearRetry()
    },
    destroy () {
      if (destroyed) return
      destroyed = true
      clearRetry()
      for (const event of VIDEO_TRANSITION_EVENTS) video.removeEventListener(event, onTransition)
      video.removeEventListener('webkitendfullscreen', onLeave)
      video.removeEventListener('play', onPlaybackActive)
      video.removeEventListener('playing', onPlaybackActive)
      video.removeEventListener('pause', onPause)
      doc?.removeEventListener('visibilitychange', onVisibilityChange)
    },
  }
}
