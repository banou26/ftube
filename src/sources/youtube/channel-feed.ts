import type { SourceVideo } from '../types'

const CHANNEL_ID = /^UC[\w-]{22}$/

/** Whether `id` is a channel id of the `UC` form, the only form a channel's uploads feed can be built from. */
export const isChannelId = (id: string) => CHANNEL_ID.test(id)

// the relay keeps an answer for an hour on its whole request, so the query string changes every 10 minutes to get a newer one
const FRESH_WINDOW_MS = 10 * 60_000

/** The most uploads a feed has. */
export const FEED_LENGTH = 15

/**
 * A channel's public feed of long uploads: its `UULF` playlist, so no Shorts and no live streams, and at most
 * the 15 newest. That of `everyKind` mixes both into its 15, which leaves some channels with few videos.
 */
export const channelFeedUrl = (channelId: string, now: number, { everyKind = false } = {}) => {
  const params = new URLSearchParams({
    playlist_id: `${everyKind ? 'UU' : 'UULF'}${channelId.slice(2)}`,
    window: String(Math.floor(now / FRESH_WINDOW_MS)),
  })
  return `https://www.youtube.com/feeds/videos.xml?${params}`
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }

const decode = (value: string) =>
  value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (!entity.startsWith('#')) return NAMED_ENTITIES[entity] ?? match
    const code = entity[1] === 'x' || entity[1] === 'X'
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10)
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
  })

const element = (xml: string, name: string) => {
  const value = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]
  return value === undefined ? undefined : decode(value).trim()
}

const attribute = (xml: string, name: string, key: string) => {
  const value = new RegExp(`<${name}\\s[^>]*\\b${key}="([^"]*)"`).exec(xml)?.[1]
  return value === undefined ? undefined : decode(value)
}

// an upright frame shows only the middle of a Short's still, 202 pixels of the feed's own (all of 38 had this one, 2026-12-26)
export const stillOf = (id: string, isShort?: boolean) => `https://i.ytimg.com/${isShort ? `vi_webp/${id}/hq720.webp` : `vi/${id}/hqdefault.jpg`}`

const parseEntry = (entry: string): SourceVideo | undefined => {
  const id = element(entry, 'yt:videoId')
  const title = element(entry, 'title')
  if (!id || !/^[\w-]{11}$/.test(id) || !title) return undefined
  const published = Date.parse(element(entry, 'published') ?? '')
  const views = attribute(entry, 'media:statistics', 'views')
  const channelId = element(entry, 'yt:channelId')
  const channelName = element(entry, 'name')
  const rawDescription = element(entry, 'media:description')
  const isShort = attribute(entry, 'link', 'href')?.includes('/shorts/') || undefined
  return {
    id,
    title,
    description: rawDescription || undefined,
    thumbnail: isShort ? stillOf(id, true) : attribute(entry, 'media:thumbnail', 'url'),
    viewCount: views && /^\d+$/.test(views) ? views : undefined,
    publishedAt: Number.isNaN(published) ? undefined : new Date(published).toISOString(),
    isShort,
    badges: [],
    channel: channelId && channelName ? { id: channelId, name: channelName } : undefined,
  }
}

/** The videos of a channel feed, in feed order. An entry without a video id or a title is dropped. */
export const parseChannelFeed = (xml: string): SourceVideo[] =>
  [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map(([, entry]) => parseEntry(entry ?? ''))
    .filter((video) => video !== undefined)

const DAY_MS = 86_400_000

// 'mo' ahead of 'm', so '1mo ago' is a month and '5m ago' five minutes; a month and a year are formatAgo's
const AGO_UNITS: [RegExp, number][] = [
  [/^mo/, 30 * DAY_MS],
  [/^m/, 60_000],
  [/^s/, 1_000],
  [/^h/, 3_600_000],
  [/^d/, DAY_MS],
  [/^w/, 7 * DAY_MS],
  [/^y/, 365 * DAY_MS],
]

/**
 * About when a video went up, as an ISO time, from upstream's relative wording ('6d ago', 'Streamed 1 month ago'), or
 * undefined when the text is not a time in the past.
 */
export const timeFromAgo = (text: string | undefined, now: number) => {
  const match = text?.match(/(\d+)\s*([a-z]+)\s+ago\b/i)
  const unit = match && AGO_UNITS.find(([pattern]) => pattern.test(match[2]!.toLowerCase()))
  return match && unit ? new Date(now - Number(match[1]) * unit[1]).toISOString() : undefined
}

/** Runs tasks with their starts spaced at least `intervalMs` apart, in the order they were handed in. */
export const createPacer = (intervalMs: number) => {
  let nextStart = 0
  return <Result>(task: () => Promise<Result>): Promise<Result> => {
    const now = Date.now()
    const start = Math.max(now, nextStart)
    nextStart = start + intervalMs
    if (start === now) return task()
    return new Promise<void>((resolve) => { setTimeout(resolve, start - now) }).then(task)
  }
}
