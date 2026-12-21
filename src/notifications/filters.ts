import type { NotificationContent, NotificationLevel } from '../generated/graphql'

import { preferenceEdited } from '../preference-edits'

export const INBOX_TYPES = [
  { type: 'VIDEO', label: 'Videos' },
  { type: 'LIVESTREAM', label: 'Livestreams' },
  { type: 'POST', label: 'Posts' },
] as const

export const INBOX_KEY_PREFIX = 'yt-client:inbox:'
const HASH_RE = /^[0-9a-f]{64}$/

export type InboxType = typeof INBOX_TYPES[number]['type']
export type InboxFilters = ReadonlyMap<string, readonly InboxType[]>
export type InboxFilterPreferences = Record<string, Record<string, InboxType[]>>

const isInboxType = (value: unknown): value is InboxType => INBOX_TYPES.some(entry => entry.type === value)

const canonicalMutedTypes = (types: unknown): InboxType[] => {
  if (!Array.isArray(types)) return []
  const present = new Set(types.filter(isInboxType))
  return INBOX_TYPES.map(entry => entry.type).filter(type => present.has(type))
}

const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of Array.from(listeners)) listener()
}

/** Subscribes to in-tab inbox filter writes and cloud sync restores. */
export const subscribeInboxFilters = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Only muted types are stored. Unknown sources and unrelated alerts always remain visible. */
export const includesNotification = (
  filters: InboxFilters | undefined,
  notification: { channelId?: string | null, contentType?: NotificationContent | null },
) => {
  const { channelId, contentType } = notification
  return !channelId || !isInboxType(contentType) || !filters?.get(channelId)?.includes(contentType)
}

export const toggleInboxType = (filters: InboxFilters, channelId: string, type: InboxType): InboxFilters => {
  const next = new Map(filters)
  const muted = new Set(next.get(channelId))
  if (muted.has(type)) muted.delete(type)
  else muted.add(type)
  if (muted.size) next.set(channelId, canonicalMutedTypes([...muted]))
  else next.delete(channelId)
  return next
}

/** Switches a type the other way from how it is `shown`, on the filters as they are `now`, where another tab may have done so. */
export const switchInboxType = (now: InboxFilters, shown: InboxFilters, channelId: string, type: InboxType): InboxFilters => {
  const muted = (filters: InboxFilters) => filters.get(channelId)?.includes(type) === true
  return muted(now) === muted(shown) ? toggleInboxType(now, channelId, type) : now
}

/** A local filter can narrow delivery. It never upgrades Personalized or None to All. */
export const bellState = (level: NotificationLevel | null | undefined, muted: number) => {
  if (level === 'NONE' || muted === INBOX_TYPES.length) return 'none'
  if (!level) return 'unknown'
  if (level === 'ALL' && !muted) return 'all'
  return 'some'
}

const coerceChannelMap = (value: unknown): Map<string, InboxType[]> => {
  const result = new Map<string, InboxType[]>()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result
  for (const [channel, types] of Object.entries(value)) {
    if (!channel) continue
    const muted = canonicalMutedTypes(types)
    if (muted.length) result.set(channel, muted)
  }
  return result
}

/** The stored filters, or `unreadable` while the browser does not let them be read. */
export const readInboxFilters = (key?: string, unreadable: InboxFilters = new Map()): InboxFilters => {
  if (!key) return new Map()
  try {
    return coerceChannelMap(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return unreadable
  }
}

/** Saves the filters, and answers whether the browser took them. */
export const writeInboxFilters = (filters: InboxFilters, key?: string, notifySync = true) => {
  if (!key) return false
  let saved = true
  try {
    if (filters.size) {
      const normalized = Object.fromEntries(
        [...filters.entries()]
          .map(([channel, types]) => [channel, canonicalMutedTypes(types)] as const)
          .filter(([, types]) => types.length > 0),
      )
      if (Object.keys(normalized).length) localStorage.setItem(key, JSON.stringify(normalized))
      else localStorage.removeItem(key)
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    // A restricted browser still keeps the current tab's choices.
    saved = false
  }
  emit()
  if (notifySync) preferenceEdited()
  return saved
}

/** Reads every hashed account inbox filter map in localStorage without exposing raw viewer identities. */
export const readAllInboxFilterPreferences = (): InboxFilterPreferences => {
  const out: InboxFilterPreferences = {}
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.length !== 'number') return out
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith(INBOX_KEY_PREFIX)) continue
      const hash = key.slice(INBOX_KEY_PREFIX.length)
      if (!HASH_RE.test(hash)) continue
      const map = readInboxFilters(key)
      if (map.size > 0) {
        out[hash] = Object.fromEntries([...map.entries()].map(([channel, types]) => [channel, [...types]]))
      }
    }
  } catch {
    // Ignore restricted storage access.
  }
  return out
}

/** Replaces every hashed inbox filter map from synced or restored preferences without triggering a write loop. */
export const restoreInboxFilterPreferences = (value: unknown) => {
  const next: InboxFilterPreferences = {}
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [hash, rawChannels] of Object.entries(value as Record<string, unknown>)) {
      if (!HASH_RE.test(hash)) continue
      const map = coerceChannelMap(rawChannels)
      if (map.size > 0) next[hash] = Object.fromEntries(map)
    }
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const existingHashes = new Set<string>()
      if (typeof localStorage.length === 'number') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)
          if (!key || !key.startsWith(INBOX_KEY_PREFIX)) continue
          const hash = key.slice(INBOX_KEY_PREFIX.length)
          if (HASH_RE.test(hash)) existingHashes.add(hash)
        }
      }
      for (const hash of existingHashes) {
        if (!(hash in next)) localStorage.removeItem(`${INBOX_KEY_PREFIX}${hash}`)
      }
      for (const [hash, channels] of Object.entries(next)) {
        const key = `${INBOX_KEY_PREFIX}${hash}`
        const serialized = JSON.stringify(channels)
        if (localStorage.getItem(key) !== serialized) localStorage.setItem(key, serialized)
      }
    }
  } catch {
    // Ignore restricted storage access.
  }
  emit()
}

/** Use a private lookup key instead of writing a viewer's handle or account identifier to storage. */
export const inboxStorageKey = async (identity: string) => {
  const bytes = new TextEncoder().encode(`FTube inbox ${identity}`)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return `${INBOX_KEY_PREFIX}${Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')}`
}
