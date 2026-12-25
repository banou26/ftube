import { parseWatchStartSeconds } from '../components/format'
import { watchedOf, watchedStore } from '../history/watched'
import { storedInvite } from '../party/store'
import { getSettings, subscribeSettings } from '../settings'

/**
 * Where each unfinished video was left and when, as a list of `[videoId, seconds, time]` with the latest last. One that
 * starts over stays with 0 as long as FTube's own history has it.
 */
export const PLACES_KEY = 'yt-client:places'

type Place = [videoId: string, seconds: number, time?: number]

const KEPT_PLACES = 500
/** A video left before this starts from its beginning. Not for whoever leads a party, whose reload would take everybody there. */
const KEPT_FROM_SECONDS = 30
/** How far before its place a video goes on. */
const BACK_SECONDS = 3
const KEEP_EVERY_MS = 5_000

const isPlace = (value: unknown): value is Place =>
  Array.isArray(value) && typeof value[0] === 'string' && Number.isFinite(value[1]) && value[1] >= 0

const read = (): Place[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PLACES_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter(isPlace) : []
  } catch {
    return []
  }
}

const write = (places: Place[]) => {
  try {
    if (places.length > 0) localStorage.setItem(PLACES_KEY, JSON.stringify(places.slice(-KEPT_PLACES)))
    else localStorage.removeItem(PLACES_KEY)
  } catch {
    // storage unavailable (private mode or quota): videos start from their beginning
  }
}

/** Where a video goes on, or undefined to start it from its beginning. */
export const placeOf = (videoId: string): number | undefined => {
  if (!getSettings().resumeVideos) return undefined
  const [, here, keptAt = 0] = read().find(([id]) => id === videoId) ?? []
  const { seconds = 0, durationSeconds = Infinity, updatedAt = 0 } = watchedOf(videoId) ?? {}
  // the history may have it from another browser, where it went on since
  const elsewhere = seconds >= KEPT_FROM_SECONDS && updatedAt >= keptAt
  const place = !elsewhere ? here : isWatched(seconds, durationSeconds) ? undefined : seconds
  return place && (place >= KEPT_FROM_SECONDS || storedInvite()) ? Math.max(0, place - BACK_SECONDS) : undefined
}

/** The places once a video starts over. What the history has of it is from before that, so it is not asked any more. */
const startOver = (places: Place[], videoId: string): Place[] => {
  const others = places.filter(([id]) => id !== videoId)
  return watchedOf(videoId) ? [...others, [videoId, 0, Date.now()]] : others
}

/** Forgets where a video was left, or every video without an id. One that plays on is kept again. */
export const forgetPlaces = (videoId?: string) => write(videoId === undefined ? [] : startOver(read(), videoId))

// removed from the history here, in another tab or on another device
watchedStore.subscribe(() => {
  const places = read()
  const left = places.filter(([id, , keptAt = 0]) => !watchedStore.removedSince(id, keptAt))
  if (left.length < places.length) write(left)
})

// turned off here, in another tab or on another device
subscribeSettings((settings) => { if (!settings.resumeVideos) forgetPlaces() })

let signedOut = false
/** Forgets every video and keeps none any more, for a page about to go because its viewer signed out. */
export const endPlaces = () => {
  signedOut = true
  forgetPlaces()
}

/** Whether only the end cards or the credits are left. */
export const isWatched = (seconds: number, duration: number) => duration - seconds <= Math.min(60, Math.max(10, duration / 20))

/**
 * Keeps where a video is while it plays, and at once when it stops, the page is hidden or the returned function is called.
 * `leads` says whether this tab leads a party.
 */
export const keepPlace = (video: HTMLVideoElement, videoId: string, skip: () => boolean, leads = () => false): (() => void) => {
  // only a video that moved is kept: a tab that stood still must not undo what another one kept since
  let last = video.currentTime
  let keptAt = Date.now()
  const keep = (event?: Event) => {
    const { currentTime: seconds, duration } = video
    if (signedOut || seconds === last || !Number.isFinite(duration) || skip() || !getSettings().resumeVideos) return
    last = seconds
    keptAt = Date.now()
    const places = read()
    const others = places.filter(([id]) => id !== videoId)
    const place = places.find(([id]) => id === videoId)?.[1]
    if (isWatched(seconds, duration)) write(startOver(places, videoId))
    // sent back to the beginning
    else if (seconds < KEPT_FROM_SECONDS && !leads()) { if (event?.type === 'seeked') write(startOver(places, videoId)) }
    // the few seconds it went back do not count, or opening a video again and again would move it to its beginning
    else if (place === undefined || seconds < place - BACK_SECONDS || seconds > place) write([...others, [videoId, Math.floor(seconds), Date.now()]])
  }
  const played = () => { if (Date.now() - keptAt >= KEEP_EVERY_MS) keep() }
  const hidden = () => { if (document.visibilityState === 'hidden') keep() }
  video.addEventListener('timeupdate', played)
  for (const type of ['pause', 'seeked', 'ended']) video.addEventListener(type, keep)
  document.addEventListener('visibilitychange', hidden)
  window.addEventListener('pagehide', keep)
  return () => {
    video.removeEventListener('timeupdate', played)
    for (const type of ['pause', 'seeked', 'ended']) video.removeEventListener(type, keep)
    document.removeEventListener('visibilitychange', hidden)
    window.removeEventListener('pagehide', keep)
    keep()
  }
}

/**
 * Where a watch address starts its video. The time in it counts once: after a reload or Back, the video goes on where it
 * was left.
 */
export const startIn = (params: URLSearchParams): number | undefined => {
  const asked = parseWatchStartSeconds(params)
  if (asked === undefined || !(history.state as { started?: boolean } | null)?.started) return asked
  return placeOf(params.get('v') ?? '') ?? asked
}

/** Marks the time in this page's address as used. */
export const markStarted = () => history.replaceState({ ...history.state, started: true }, '')
