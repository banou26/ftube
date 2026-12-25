import type { DismissedState } from '../components/dismissed-videos'
import type { PostCardData } from '../components/post-card'
import type { VideoCardData } from '../components/video-card'
import type { FilterableVideo } from '../feeds/filter'
import type { FeedViewSettings } from '../feeds/settings'
import type { FeedFilter } from '../groups/filter'
import type { UploadDateRange } from '../routes/feed-channels-filter'

import { isDismissedVideo } from '../components/dismissed-videos'
import { matchesFeedViewFilter, matchesGlobalFeedRules, parseRelativeAgeMs } from '../feeds/filter'
import { matchesFilter } from '../groups/filter'
import { formatLocalDateInput, parseDateRange } from '../routes/feed-channels-filter'

/** The format chips scope one view. Site-wide Shorts and creator exclusions still apply. */
export type SubscriptionType = 'All' | 'Videos' | 'Posts' | 'Live' | 'Shorts'
/** Mixed preserves each source list's order, and Shuffle randomizes within each loaded page. */
export type SubscriptionOrder = 'Mixed' | 'Shuffle' | 'Newest' | 'Oldest'

type Page = {
  items: readonly VideoCardData[]
  posts?: readonly PostCardData[] | null
}

type Entry = { key: string, time?: number, estimated: boolean } & (
  | { kind: 'video', video: VideoCardData }
  | { kind: 'post', post: PostCardData }
)

type Section = { day?: string, estimated: boolean, entries: Entry[] }

type Options = FeedFilter & {
  settings: FeedViewSettings
  type: SubscriptionType
  order: SubscriptionOrder
  dates: UploadDateRange
  query: string
  timeline: boolean
  seed: number
  now: number
  dismissed?: DismissedState
  matches?: (item: FilterableVideo, post?: boolean) => boolean
}

const dayMs = 86_400_000

const publication = (text: string | null | undefined, now: number) => {
  const date = text?.trim()
  if (!date) return { estimated: false }
  const exact = parseDateRange({ from: date }).fromMs
  if (exact !== undefined) return { time: exact, estimated: false }
  const age = parseRelativeAgeMs(date, undefined, now)
  if (age === undefined || !Number.isFinite(age)) return { estimated: false }
  // Subtract whole local days on the calendar, including across 23- and 25-hour days.
  const at = new Date(now)
  const time = age >= dayMs && age % dayMs === 0 ? at.setDate(at.getDate() - age / dayMs) : now - age
  return Number.isFinite(new Date(time).getTime()) ? { time, estimated: true } : { estimated: false }
}

/** Label a local calendar date relative to the viewer's current day. */
export const subscriptionDayLabel = (day: string | undefined, now: number, locale?: string) => {
  if (!day) return 'Date unavailable'
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const relative = day === formatLocalDateInput(now) ? 0 : day === formatLocalDateInput(yesterday.getTime()) ? -1 : undefined
  if (relative !== undefined) {
    const label = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(relative, 'day')
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
  }
  return new Date(day + 'T00:00:00').toLocaleDateString(locale, { dateStyle: 'medium' })
}

const postItem = (post: PostCardData) => ({
  id: post.id,
  title: post.text,
  description: post.attachedVideo?.title ?? post.attachedPlaylist?.title,
  descriptionSnippet: post.poll?.choices.map(choice => choice.text).join(' '),
  publishedText: post.publishedText,
  channel: post.author,
})

const randomRank = (key: string, seed: number) => {
  let value = seed
  for (let i = 0; i < key.length; i++) value = Math.imul(value ^ key.charCodeAt(i), 16777619)
  return value >>> 0
}

/** Filter the same loaded pages for Home or Subscriptions, retaining distinct video and post identities. */
export const subscriptionSections = (pages: readonly Page[], options: Options) => {
  const { settings, type, query, order, now, dismissed } = options
  const range = parseDateRange(options.dates)
  const needle = query.trim().toLowerCase()
  const seen = new Set<string>()
  const entries: Entry[] = []
  let emptyPages = 0
  const keep = (entry: Entry) => {
    if (seen.has(entry.key)) return false
    seen.add(entry.key)
    if (range.fromMs !== undefined && (entry.time === undefined || entry.time < range.fromMs)) return false
    if (range.toMs !== undefined && (entry.time === undefined || entry.time > range.toMs)) return false
    if (entry.kind === 'post') {
      if (type !== 'All' && type !== 'Posts') return false
      const attached = entry.post.attachedVideo
      if (attached && (!matchesGlobalFeedRules(attached, settings, !!options.hideShorts)
        || (dismissed && isDismissedVideo(dismissed, attached)))) return false
    } else {
      const videoType = entry.video.isShort ? 'Shorts' : entry.video.isLive ? 'Live' : 'Videos'
      if (type !== 'All' && type !== videoType) return false
    }
    const item = entry.kind === 'post' ? postItem(entry.post) : entry.video
    if (!matchesFilter(item, options) || !matchesFeedViewFilter(item, settings, !!options.hideShorts, now)) return false
    if (dismissed && isDismissedVideo(dismissed, item)) return false
    if (needle && ![item.title, item.channel?.name, item.description, item.descriptionSnippet]
      .some(value => value?.toLowerCase().includes(needle))) return false
    return !options.matches || options.matches(item, entry.kind === 'post')
  }
  for (const page of pages) {
    const visible: Entry[] = []
    const posts = page.posts ?? []
    for (let i = 0; i < Math.max(page.items.length, posts.length); i++) {
      const video = page.items[i]
      const post = posts[i]
      if (video) {
        const row: Entry = { kind: 'video', video, key: 'video:' + video.id, ...publication(video.publishedText, now) }
        if (keep(row)) visible.push(row)
      }
      if (post) {
        const row: Entry = { kind: 'post', post, key: 'post:' + post.id, ...publication(post.publishedText, now) }
        if (keep(row)) visible.push(row)
      }
    }
    emptyPages = visible.length ? 0 : emptyPages + 1
    if (order === 'Shuffle') visible.sort((a, b) => randomRank(a.key, options.seed) - randomRank(b.key, options.seed))
    entries.push(...visible)
  }
  if (options.timeline || order === 'Newest' || order === 'Oldest') {
    entries.sort((a, b) => {
      if (a.time === undefined) return b.time === undefined ? 0 : 1
      if (b.time === undefined) return -1
      return order === 'Oldest' ? a.time - b.time : b.time - a.time
    })
  }
  const sections: Section[] = []
  for (const entry of entries) {
    const day = options.timeline && entry.time !== undefined ? formatLocalDateInput(entry.time) : undefined
    let section = sections.at(-1)
    if (!section || section.day !== day) {
      section = { day, entries: [], estimated: false }
      sections.push(section)
    }
    section.estimated ||= entry.estimated
    section.entries.push(entry)
  }
  return { sections, emptyPages, filteredOut: seen.size > 0 && !entries.length, invalidRange: range.inverted }
}
