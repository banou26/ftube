import type { Watched } from './watched'

import { useEffect, useRef } from 'preact/hooks'

import { usesAccount } from '../engine/signed-in'
import { playedSeconds } from '../player/finished'
import { isWatched } from '../player/places'
import { getSettings } from '../settings'
import { watchedStore } from './watched'

/** How much of a video plays before it counts as watched. */
const WATCHED_SECONDS = 5
/** How often its place is kept while it plays on: a page that closes does not get the last one to the account any more. */
const KEEP_EVERY_MS = 3 * 60_000

/** What is known of a video while it plays: its title comes late. A shared clip of it is watched, but is no place to go on from. */
export type Playing = Pick<Watched, 'id' | 'channel'> & { title?: string, isShort: boolean, isLive: boolean, wasLive: boolean, clip: boolean }

/** Puts `video` in FTube's own history once it played for a few seconds, with where it is left. */
export const recordWatched = (video: HTMLVideoElement, id: string, playing: () => Playing | undefined): (() => void) => {
  let added = false
  let kept: number | undefined
  let keptAt = 0
  // as of the last time it told: a player that goes away takes the element's own with it
  let seconds: number | undefined
  // what played with an account stays the account's: the page of somebody who signs out plays on until it goes
  let account = false
  const off = () => (account ||= usesAccount()) || getSettings().historyPaused

  const leave = () => {
    if (!added || seconds === undefined || seconds === kept || off()) return
    kept = seconds
    keptAt = Date.now()
    watchedStore.leave(id, seconds)
  }
  const moved = () => {
    const now = playing()
    const { currentTime, duration } = video
    if (now?.id !== id || !(duration > 0)) return
    if (!now.isShort && !now.isLive && !now.clip && Number.isFinite(duration)) {
      seconds = Math.floor(isWatched(currentTime, duration) ? duration : currentTime)
    }
    if (added && Date.now() - keptAt >= KEEP_EVERY_MS) leave()
    if (added || !now.title || off() || playedSeconds(video) < Math.min(WATCHED_SECONDS, duration - 1)) return
    added = true
    kept = seconds
    keptAt = Date.now()
    // a Short opened from the history plays as any other video
    const last = watchedStore.find(id)
    watchedStore.add({
      id,
      title: now.title,
      channel: now.channel ? { id: now.channel.id, name: now.channel.name } : last?.channel,
      durationSeconds: Number.isFinite(duration) ? Math.floor(duration) : undefined,
      seconds: seconds ?? last?.seconds,
      isShort: now.isShort || last?.isShort || undefined,
      wasLive: now.isLive || now.wasLive || undefined,
    })
  }
  const hidden = () => { if (document.visibilityState === 'hidden') leave() }

  video.addEventListener('timeupdate', moved)
  video.addEventListener('pause', leave)
  document.addEventListener('visibilitychange', hidden)
  window.addEventListener('pagehide', leave)
  return () => {
    video.removeEventListener('timeupdate', moved)
    video.removeEventListener('pause', leave)
    document.removeEventListener('visibilitychange', hidden)
    window.removeEventListener('pagehide', leave)
    leave()
  }
}

/** Keeps what plays in `video` in FTube's own history, while signed out of YouTube. Every video plays in an element of its own. */
export const useRecordWatched = (video: HTMLVideoElement | null, playing: Playing | undefined) => {
  const latest = useRef(playing)
  latest.current = playing
  useEffect(() => {
    const id = latest.current?.id
    // the element goes a moment after the next video is known, so it is never asked for by that one's id
    return video && id ? recordWatched(video, id, () => latest.current) : undefined
  }, [video])
}
