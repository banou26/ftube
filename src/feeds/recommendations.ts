import { readAuthUser, readChannel, readSignedIn, subscribeSignedIn, usesAccount } from '../engine/signed-in'
import { WATCHED_PERCENT } from '../groups/filter'
import { watchedStore } from '../history/watched'
import { getSettings } from '../settings'

type Choice = { id: string, progressPercent?: number | null }
type Surface = 'home' | 'explore' | 'shorts'
export type RecommendationOrder = <T>(items: T[], videoOf: (item: T) => Choice | undefined) => T[]

const RECENT_LIMIT = 96
const played = new Set<string>()
const previous = new Map<Surface, RecommendationOrder>()
let viewer: string | undefined

export const forgetRecommendations = () => {
  played.clear()
  previous.clear()
}

// The engine and the account query can both announce the same viewer, even after a Short has started.
const checkViewer = () => {
  const current = usesAccount() || readSignedIn() ? `${readAuthUser() ?? ''}:${readChannel() ?? ''}` : 'guest'
  if (current !== viewer) forgetRecommendations()
  viewer = current
}

subscribeSignedIn(checkViewer)

// A quick swipe need not reach watch history. Keep it out of the next first row in this document.
export const playedShort = (id: string) => {
  if (getSettings().historyPaused) return
  checkViewer()
  played.delete(id)
  played.add(id)
  if (played.size > RECENT_LIMIT) played.delete(played.values().next().value!)
}

// Public topic lists often have the same first page for days. Keep only a position, never the visitor or the list.
const turnOf = (surface: Surface, fresh: boolean) => {
  const key = 'yt-client:rotation:' + surface
  try {
    const current = Number(localStorage.getItem(key))
    const turn = Number.isSafeInteger(current) && current > 0 ? current : 0
    if (!fresh) return Math.max(0, turn - 1)
    localStorage.setItem(key, String((turn + 1) % 10_000))
    return turn
  } catch {
    return 0
  }
}

/** Take one snapshot on entry so watching a tile or loading another page cannot move the current row. */
export const recommendationOrder = (surface?: Surface, fresh = true): RecommendationOrder => {
  checkViewer()
  const cached = !fresh && surface && previous.get(surface)
  if (cached) return cached
  const turn = surface && surface !== 'home' ? turnOf(surface, fresh) : 0
  const recent = new Set(played)
  if (viewer === 'guest') {
    for (const video of watchedStore.videos().slice(0, RECENT_LIMIT)) recent.add(video.id)
  }
  const order = <T>(items: T[], videoOf: (item: T) => Choice | undefined) => {
    const next: T[] = []
    const watched: T[] = []
    for (const item of items) {
      const video = videoOf(item)
      if (video && (recent.has(video.id) || (video.progressPercent ?? 0) >= WATCHED_PERCENT)) watched.push(item)
      else next.push(item)
    }
    const pool = next.length ? next : watched
    if (turn && pool.length > 1) {
      const step = Math.min(surface === 'shorts' ? 12 : 8, Math.floor(pool.length / 2))
      pool.push(...pool.splice(0, turn * step % pool.length))
    }
    return next.concat(watched)
  }
  if (surface) previous.set(surface, order)
  return order
}
