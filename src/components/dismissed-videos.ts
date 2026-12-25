import { useEffect, useState } from 'preact/hooks'

import { noteFull } from '../account/kept'

export const DISMISSED_KEY = 'yt-client:dismissed'
const MAX_ENTRIES = 500

/** Sets of dismissed video IDs and channel IDs persisted in localStorage. */
export type DismissedState = {
  videos: ReadonlySet<string>
  channels: ReadonlySet<string>
}

/** Serializable snapshot of dismissed videos and channels synced across devices. */
export type DismissedPreferences = {
  videos: string[]
  channels: string[]
}

const EMPTY: DismissedState = { videos: new Set(), channels: new Set() }

const sanitizeList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out.slice(-MAX_ENTRIES)
}

const readRaw = (area?: Storage | null): string | null | undefined => {
  try {
    if (typeof localStorage === 'undefined') return undefined
    if (area && area !== localStorage) return undefined
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return undefined
  }
}

const parseRaw = (raw: string | null): DismissedState => {
  if (!raw) return EMPTY
  try {
    const parsed = JSON.parse(raw) as { videos?: unknown, channels?: unknown } | null
    if (!parsed || typeof parsed !== 'object') return EMPTY
    return {
      videos: new Set(sanitizeList(parsed.videos)),
      channels: new Set(sanitizeList(parsed.channels)),
    }
  } catch {
    return EMPTY
  }
}

const serialize = (next: DismissedState): string => JSON.stringify({
  videos: [...next.videos],
  channels: [...next.channels],
})

const initialRaw = readRaw()
let cachedRaw: string | null | undefined = initialRaw
let persisted = true
let state: DismissedState = parseRaw(initialRaw ?? null)
let lastEmitted = serialize(state)
const listeners = new Set<(value: DismissedState, elsewhere: boolean) => void>()

const latest = (): DismissedState => {
  if (!persisted) return state
  const raw = readRaw()
  if (raw === undefined || raw === cachedRaw) return state
  cachedRaw = raw
  state = parseRaw(raw)
  return state
}

const emit = (next: DismissedState, elsewhere = false) => {
  lastEmitted = serialize(next)
  for (const listener of listeners) listener(next, elsewhere)
}

const publish = (next: DismissedState) => {
  state = next
  const serialized = serialize(next)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DISMISSED_KEY, serialized)
      cachedRaw = serialized
      persisted = true
    } else {
      cachedRaw = undefined
      persisted = false
    }
  } catch {
    noteFull()
    cachedRaw = undefined
    persisted = false
  }
  emit(state)
}

if (typeof window !== 'undefined') window.addEventListener?.('storage', (event: StorageEvent) => {
  if (event.key !== DISMISSED_KEY && event.key !== null) return
  const raw = readRaw(event.storageArea)
  if (raw === undefined) return
  cachedRaw = raw
  persisted = true
  const next = parseRaw(raw)
  state = next
  if (serialize(next) !== lastEmitted) emit(next, true)
})

/** Returns the current dismissed videos and channels snapshot. */
export const getDismissed = () => latest()

/** Reads the latest dismissed videos and channels as serializable arrays for cloud sync. */
export const readDismissedPreferences = (): DismissedPreferences => {
  const current = latest()
  return {
    videos: [...current.videos],
    channels: [...current.channels],
  }
}

/** Replaces dismissed videos and channels from a synced or restored snapshot. */
export const restoreDismissedPreferences = (value: unknown) => {
  const raw = value && typeof value === 'object' ? value as { videos?: unknown, channels?: unknown } : {}
  publish({
    videos: new Set(sanitizeList(raw.videos)),
    channels: new Set(sanitizeList(raw.channels)),
  })
}

/** Subscribes to dismissed video and channel updates within this tab. */
/** `elsewhere` tells a change followed from another tab from one made here. */
export const subscribeDismissed = (listener: (value: DismissedState, elsewhere: boolean) => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Marks a video ID as dismissed ("Not interested") and persists it locally. */
export const dismissVideo = (videoId: string) => {
  const current = latest()
  if (!videoId || current.videos.has(videoId)) return
  const nextVideos = [...current.videos, videoId].slice(-MAX_ENTRIES)
  publish({ ...current, videos: new Set(nextVideos) })
}

/** Restores a previously dismissed video ID. */
export const undismissVideo = (videoId: string) => {
  const current = latest()
  if (!current.videos.has(videoId)) return
  const next = new Set(current.videos)
  next.delete(videoId)
  publish({ ...current, videos: next })
}

/** Marks a channel ID as dismissed ("Don't recommend channel") and persists it locally. */
export const dismissChannel = (channelId: string) => {
  const current = latest()
  if (!channelId || current.channels.has(channelId)) return
  const nextChannels = [...current.channels, channelId].slice(-MAX_ENTRIES)
  publish({ ...current, channels: new Set(nextChannels) })
}

/** Restores a previously dismissed channel ID. */
export const undismissChannel = (channelId: string) => {
  const current = latest()
  if (!current.channels.has(channelId)) return
  const next = new Set(current.channels)
  next.delete(channelId)
  publish({ ...current, channels: next })
}

/** Clears all locally dismissed videos and channels. */
export const clearDismissed = () => {
  const current = latest()
  if (current.videos.size === 0 && current.channels.size === 0) return
  publish({ videos: new Set(), channels: new Set() })
}

/** Restores a previously snapshotted set of dismissed videos and channels. */
export const restoreDismissed = (snapshot: DismissedState) => {
  publish({
    videos: new Set(snapshot.videos),
    channels: new Set(snapshot.channels),
  })
}

/** Returns true when either the video or its channel has been dismissed. */
export const isDismissedVideo = (
  current: DismissedState,
  video: { id: string, channel?: { id: string } | null },
) => current.videos.has(video.id) || (Boolean(video.channel?.id) && current.channels.has(video.channel!.id))

/** Subscribes a component to local recommendation dismissals. */
export const useDismissed = () => {
  const [value, setValue] = useState(latest)
  useEffect(() => {
    const listener = (next: DismissedState) => setValue(next)
    listeners.add(listener)
    listener(latest())
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return value
}
