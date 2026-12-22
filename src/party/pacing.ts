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
 * Passes on where the leader's player is. One that has nothing to play is told after `ms` as paused, so the others wait
 * with it, and until then not at all: a player that starts again stands at 0 for a moment.
 */
export const patient = (video: HTMLVideoElement, tell: (state: PlaybackState) => void, ms: number) => {
  let held: ReturnType<typeof setTimeout> | undefined
  const say = (paused: boolean) => tell({ paused, time: video.currentTime, rate: video.playbackRate || 1, at: Date.now() })
  const release = () => {
    clearTimeout(held)
    held = undefined
  }
  const report = () => {
    if (video.readyState > (video.paused ? video.HAVE_METADATA : video.HAVE_CURRENT_DATA)) {
      release()
      say(video.paused)
    } else {
      held ??= setTimeout(() => {
        held = undefined
        if (video.readyState > video.HAVE_NOTHING) say(true)
      }, ms)
    }
  }
  for (const type of ['waiting', 'playing']) video.addEventListener(type, report)
  return Object.assign(report, {
    stop: () => {
      release()
      for (const type of ['waiting', 'playing']) video.removeEventListener(type, report)
    },
  })
}
