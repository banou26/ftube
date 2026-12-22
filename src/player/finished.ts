import { isWatched } from './places'

/** How many seconds of a video were played, each counted once. */
export const playedSeconds = ({ played }: HTMLVideoElement) => {
  let seconds = 0
  for (let i = 0; i < played.length; i++) seconds += played.end(i) - played.start(i)
  return seconds
}

/**
 * Calls `finished` once, when a video comes to its end with at least half of it seen, so a jump there does not count.
 * `before` is how many of its seconds were seen earlier. The returned function stops this and answers how many are now.
 */
export const watchToEnd = (video: HTMLVideoElement, before: number, finished: () => void): (() => number) => {
  const seen = () => before + playedSeconds(video)
  const check = () => {
    if (!isWatched(video.currentTime, video.duration) || seen() < video.duration / 2) return
    video.removeEventListener('timeupdate', check)
    finished()
  }
  video.addEventListener('timeupdate', check)
  return () => {
    video.removeEventListener('timeupdate', check)
    return seen()
  }
}
