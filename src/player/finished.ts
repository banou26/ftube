import { isWatched } from './places'

/**
 * Calls `finished` once, when a video comes to its end with at least half of it seen, so a jump there does not count.
 * `before` is how many of its seconds were seen earlier. The returned function stops this and answers how many are now.
 */
export const watchToEnd = (video: HTMLVideoElement, before: number, finished: () => void): (() => number) => {
  const seen = () => {
    let seconds = before
    for (let i = 0; i < video.played.length; i++) seconds += video.played.end(i) - video.played.start(i)
    return seconds
  }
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
