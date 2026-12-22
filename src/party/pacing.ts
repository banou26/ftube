import type { PlaybackState } from '@banou/watch-together/playback'

/** Runs `work` at once and then at most every `ms`, with one more run at the end for calls that came too soon. */
export const paced = (work: () => void, ms: number) => {
  let waiting: ReturnType<typeof setTimeout> | undefined
  let missed = false
  const run = () => {
    missed = Boolean(waiting)
    if (waiting) return
    waiting = setTimeout(() => {
      waiting = undefined
      if (missed) run()
    }, ms)
    work()
  }
  return Object.assign(run, { stop: () => clearTimeout(waiting) })
}

/**
 * Passes on what the leader's player reports. The engine holds a video that buffers at speed 0, which still counts as
 * playing. After `ms` of that it is told as paused, so the others wait with it.
 */
export const patient = (video: { playbackRate: number }, tell: (state: PlaybackState) => void, ms: number) => {
  let held: ReturnType<typeof setTimeout> | undefined
  const report = (state: PlaybackState) => {
    clearTimeout(held)
    tell(state)
    if (!state.paused && video.playbackRate === 0) held = setTimeout(() => tell({ ...state, paused: true, at: Date.now() }), ms)
  }
  return Object.assign(report, { stop: () => clearTimeout(held) })
}
