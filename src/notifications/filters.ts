import type { NotificationContent, NotificationLevel } from '../generated/graphql'

export const INBOX_TYPES = [
  { type: 'VIDEO', label: 'Videos' },
  { type: 'LIVESTREAM', label: 'Livestreams' },
  { type: 'POST', label: 'Posts' },
] as const

type InboxType = typeof INBOX_TYPES[number]['type']
export type InboxFilters = ReadonlyMap<string, readonly InboxType[]>

const isInboxType = (value: unknown): value is InboxType => INBOX_TYPES.some(entry => entry.type === value)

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
  if (muted.size) next.set(channelId, [...muted])
  else next.delete(channelId)
  return next
}

/** A local filter can narrow delivery. It never upgrades Personalized or None to All. */
export const bellState = (level: NotificationLevel | null | undefined, muted: number) => {
  if (level === 'NONE' || muted === INBOX_TYPES.length) return 'none'
  if (!level) return 'unknown'
  if (level === 'ALL' && !muted) return 'all'
  return 'some'
}

export const readInboxFilters = (key?: string): InboxFilters => {
  const result = new Map<string, InboxType[]>()
  if (!key) return result
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return result
    for (const [channel, types] of Object.entries(value)) {
      if (!channel || !Array.isArray(types)) continue
      const muted = [...new Set(types.filter(isInboxType))]
      if (muted.length) result.set(channel, muted)
    }
  } catch {}
  return result
}

export const writeInboxFilters = (filters: InboxFilters, key?: string) => {
  if (!key) return
  try {
    if (filters.size) localStorage.setItem(key, JSON.stringify(Object.fromEntries(filters)))
    else localStorage.removeItem(key)
  } catch {
    // A restricted browser still keeps the current tab's choices.
  }
}

/** Use a private lookup key instead of writing a viewer's handle or account identifier to storage. */
export const inboxStorageKey = async (identity: string) => {
  const bytes = new TextEncoder().encode(`FTube inbox ${identity}`)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return `yt-client:inbox:${Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')}`
}
