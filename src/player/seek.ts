type SeekHandler = (seconds: number, play: boolean) => void
type PlayheadReader = () => number
type WatchTarget = { videoId: string, pending?: { seconds: number, play: boolean } }

let current: { videoId: string, seek: SeekHandler, playhead: PlayheadReader } | undefined
let watch: WatchTarget | undefined

/** Comments can be clicked before playback opens. Hold the last seek across retries until Watch leaves this video. */
export const holdWatchSeeks = (videoId: string) => {
  const target = { videoId }
  watch = target
  return () => {
    if (watch === target) watch = undefined
  }
}

/** A later pause or autoplay refusal leaves the requested position in place. */
export const cancelPendingPlay = (videoId: string) => {
  if (watch?.videoId === videoId && watch.pending) watch.pending.play = false
}

export const registerSeek = (videoId: string, seek: SeekHandler, playhead: PlayheadReader) => {
  current = { videoId, seek, playhead }
  if (watch?.videoId === videoId && watch.pending) {
    const { seconds, play } = watch.pending
    watch.pending = undefined
    seek(seconds, play)
  }
}

/**
 * Where the mounted video is, in seconds with their fraction, for the chat replay and the transcript.
 *
 * Undefined rather than 0 when the video is not the one mounted: 0 is a real
 * position, and a caller cannot tell a genuine start-of-video from "no player"
 * if both answer the same.
 */
export const playheadAt = (videoId: string) => {
  if (current?.videoId !== videoId) return undefined
  const seconds = current.playhead()
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
}

/** {@link playheadAt} in whole seconds, for the share dialog's "start at" offset. */
export const playheadOf = (videoId: string) => {
  const seconds = playheadAt(videoId)
  return seconds === undefined ? undefined : Math.floor(seconds)
}

// takes the id it is releasing so a teardown that arrives AFTER the next player has registered cannot clear the live handle
export const clearSeek = (videoId: string) => {
  if (current?.videoId === videoId) current = undefined
}

/**
 * A link navigates only if neither the mounted player nor a loading Watch page took the seek.
 * A transcript line passes `play = false` to leave a paused video paused.
 */
export const seekTo = (videoId: string, seconds: number, play = true) => {
  if (!Number.isFinite(seconds) || seconds < 0) return false
  if (current?.videoId === videoId) current.seek(seconds, play)
  else if (watch?.videoId === videoId) watch.pending = { seconds, play }
  else return false
  return true
}
