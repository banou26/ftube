import { useEffect, useState } from 'preact/hooks'

export const SEEN_SUBSCRIPTIONS_KEY = 'yt-client:seen-subscriptions'

export const SEEN_TTL_MS = 24 * 60 * 60 * 1000

const listeners = new Set<() => void>()
let cachedRaw: string | null | undefined
let cachedEntries: Record<string, number> = {}
const SAME_VISIT_MS = 1_000
let latestVisit: { id: string, at: number, previous?: number } | undefined
// when this page read its guide, whose answer it keeps showing from the cache
let guideReadAt: number | undefined
// visited in this page since, so its guide's answer is out of date for them however long the page stays open
const visitedHere = new Set<string>()

/** Beside a visit: when a guide read after it said the channel has nothing new, so YouTube knows of the visit. */
const QUIET = 'quiet:'

const emit = () => {
  for (const listener of Array.from(listeners)) listener()
}

const readRaw = (): string | null => {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(SEEN_SUBSCRIPTIONS_KEY)
  } catch {
    return null
  }
}

const prune = (value: unknown, now: number): Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const next: Record<string, number> = {}
  for (const [id, seenAt] of Object.entries(value as Record<string, unknown>)) {
    if (!id || typeof seenAt !== 'number' || !Number.isFinite(seenAt)) continue
    if (seenAt <= now && now - seenAt < SEEN_TTL_MS) next[id] = seenAt
  }
  return next
}

const writeEntries = (entries: Record<string, number>) => {
  const keys = Object.keys(entries)
  cachedEntries = entries
  try {
    if (typeof localStorage !== 'undefined') {
      if (keys.length === 0) {
        localStorage.removeItem(SEEN_SUBSCRIPTIONS_KEY)
        cachedRaw = null
      } else {
        const serialized = JSON.stringify(entries)
        localStorage.setItem(SEEN_SUBSCRIPTIONS_KEY, serialized)
        cachedRaw = serialized
      }
    } else {
      cachedRaw = keys.length === 0 ? null : JSON.stringify(entries)
    }
  } catch {}
  emit()
}

const readEntries = (now = Date.now()): Record<string, number> => {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedRaw = raw
    if (!raw) {
      cachedEntries = {}
    } else {
      try {
        cachedEntries = prune(JSON.parse(raw), now)
      } catch {
        cachedEntries = {}
      }
    }
    return cachedEntries
  }
  return prune(cachedEntries, now)
}

/** Extracts a non-handle channel id from a `/channel/<id>` path, ignoring `/channel/@handle`. */
export const channelIdFromPath = (path: string): string | undefined => {
  const match = /^\/channel\/([^/?#]+)/.exec(path)
  if (!match) return undefined
  try {
    const id = decodeURIComponent(match[1]!)
    return id && !id.startsWith('@') ? id : undefined
  } catch {
    return undefined
  }
}

/** Records that a subscribed channel was opened so its new-content badge hides until YouTube drops the dot. */
export const markSubscriptionSeen = (channelId: string, now = Date.now()) => {
  const id = channelId.trim()
  if (!id) return
  const entries = readEntries(now)
  const existing = entries[id]
  if (existing !== undefined && now - existing < SAME_VISIT_MS && Object.keys(entries).length === Object.keys(cachedEntries).length) {
    return
  }
  latestVisit = { id, at: now, previous: existing }
  if (guideReadAt !== undefined) visitedHere.add(id)
  writeEntries({ ...entries, [id]: now })
}

/** Snapshot the unexpired markers once when filtering a whole subscription feed. */
export const subscriptionVisits = (now = Date.now()): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(readEntries(now)).filter(([id]) => !id.startsWith(QUIET)))

/** The current unexpired marker, or undefined when this channel has no recorded visit. */
export const getSubscriptionSeenAt = (channelId: string, now = Date.now()): number | undefined => {
  const at = readEntries(now)[channelId]
  return typeof at === 'number' ? at : undefined
}

/** A guide click sets the marker before routing. Capture the old value on route entry, before the channel request. */
export const getPreviousSubscriptionSeenAt = (channelId: string, now = Date.now()): number | undefined => {
  const at = getSubscriptionSeenAt(channelId, now)
  if (latestVisit?.id === channelId && latestVisit.at === at && now - at < SAME_VISIT_MS) return latestVisit.previous
  return at
}

/** Notes which visits this page's guide already knows of, so that a later upload shows a fresh dot. The visits stay. */
export const reconcileSeenSubscriptions = (
  channels: readonly { id: string, hasNewContent?: boolean | null }[],
  now = Date.now(),
) => {
  const first = guideReadAt === undefined
  const readAt = guideReadAt ??= now
  const entries = readEntries(now)
  const known = channels.filter(({ id, hasNewContent }) => {
    const visitedAt = entries[id]
    return hasNewContent === false && visitedAt !== undefined && visitedAt < readAt && !((entries[QUIET + id] ?? 0) > visitedAt)
  })
  if (known.length > 0) writeEntries({ ...entries, ...Object.fromEntries(known.map(({ id }) => [QUIET + id, readAt])) })
  else if (first) emit()
}

/** Clears all stored subscription seen markers, used when signing out. */
export const clearSeenSubscriptions = () => {
  latestVisit = undefined
  guideReadAt = undefined
  visitedHere.clear()
  cachedRaw = null
  cachedEntries = {}
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(SEEN_SUBSCRIPTIONS_KEY)
  } catch {}
  emit()
}

// the dot comes back only in a page whose guide was read after YouTube took the visit in
const hidesDot = (entries: Record<string, number>, id: string) => {
  if (visitedHere.has(id)) return true
  const visitedAt = entries[id]
  const quietAt = entries[QUIET + id] ?? 0
  return visitedAt !== undefined && !(quietAt > visitedAt && (guideReadAt ?? 0) > quietAt)
}

/** Whether a visit hides the channel's new-content dot in this page. */
export const isSubscriptionSeen = (channelId: string, now = Date.now()): boolean => hidesDot(readEntries(now), channelId)

const readSeenSet = () => {
  const entries = readEntries()
  return new Set([...visitedHere, ...Object.keys(entries)].filter(id => hidesDot(entries, id)))
}

export const useSeenSubscriptions = (): ReadonlySet<string> => {
  const [seen, setSeen] = useState<ReadonlySet<string>>(readSeenSet)
  useEffect(() => {
    setSeen(readSeenSet())
    const sync = () => setSeen(readSeenSet())
    listeners.add(sync)
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SEEN_SUBSCRIPTIONS_KEY && event.key !== null) return
      cachedRaw = undefined
      sync()
    }
    const win = typeof window !== 'undefined' ? window : undefined
    win?.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(sync)
      win?.removeEventListener('storage', onStorage)
    }
  }, [])
  return seen
}
