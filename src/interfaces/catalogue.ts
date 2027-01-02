import type { FeedViewSettings } from '../feeds/settings'
import type { SourceChannel, SourceComment, SourceVideo } from '../sources/types'
import type { BrowseChannel, BrowseComment, BrowseRead, BrowseResult, BrowseVideo, InterfaceHost } from './protocol'
import type { createPublicSource } from './public-source'

import { matchesBlockedChannels, matchesGlobalFeedRules } from '../feeds/filter'
import { FTUBE_ORIGIN } from '../origins'
import { shortsLink } from '../player/links'
import { EXPLORE_CHANNELS } from '../routes/explore-shelves'
import { bounded, record } from './host'
import { exploreVideos, hashtagVideos, searchVideos } from './public-rows'

/** Only the already projected card goes back to the package. The destination stays in FTube. */
export type WatchChoice = { id: string, card: BrowseVideo, path: string, seconds?: number, comments: boolean }

type Options = {
  source: ReturnType<typeof createPublicSource>
  settings: FeedViewSettings
  hideShorts: boolean
  comments: boolean
  links?: boolean
  confirm: (choice: WatchChoice) => boolean
  evict?: (ref: string) => void
}

export type Catalogue = {
  read: (request: BrowseRead, current?: () => boolean) => Promise<BrowseResult>
  open: InterfaceHost['open']
  link?: (ref: string) => string | undefined
}

// Only an accepted reply may issue references or enable a discussion. The underlying read can
// outlive its deadline, the foreground session or another request for the same video.
type Answer = BrowseResult | (() => BrowseResult)
type Load = () => Promise<Answer>
type Video = { id: string, card: BrowseVideo, available: boolean, comments: boolean, revision: number }

const PAGE_SIZE = 30
const COMMENT_RUNS = 80
const TOPICS = ['Music', 'Gaming', 'Sports', 'Learning', 'Technology']
const clip = (value: string | undefined, length: number) => value?.slice(0, length)
const validTime = (seconds: unknown): seconds is number =>
  typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 604_800
const inside = (video: Video, seconds: unknown): seconds is number =>
  validTime(seconds) && (video.card.duration === undefined || seconds <= video.card.duration)
const pathFor = (id: string, seconds?: number) =>
  '/watch?v=' + id + (seconds === undefined ? '' : '&t=' + seconds)
const channelUrl = (id: string) => FTUBE_ORIGIN + '/channel/' + id
const error = (reason: Extract<BrowseResult, { kind: 'error' }>['reason']): BrowseResult => ({ kind: 'error', reason })

const commentOf = (comment: SourceComment, video: Video, issueLink?: (url: string) => string): BrowseComment => {
  let left = 4_000
  const runs: BrowseComment['runs'] = []
  for (const run of comment.runs.length ? comment.runs : [{ text: comment.text }]) {
    if (!left || runs.length >= COMMENT_RUNS) break
    const text = run.text.slice(0, left)
    left -= text.length
    const seconds = run.startSeconds
    if (run.videoId === video.id && inside(video, seconds)) {
      const url = FTUBE_ORIGIN + pathFor(video.id, seconds)
      runs.push({ text, seconds, url, ref: issueLink?.(url) })
    } else runs.push({ text })
  }
  return { author: clip(comment.author?.name, 160), published: clip(comment.publishedText, 100), runs }
}

/** A single signed-out grant. Its references, continuations and request budget die with the mount. */
export const createCatalogue = (
  { source, settings, hideShorts, comments, links, confirm, evict }: Options,
  signal: AbortSignal,
): Catalogue => {
  const videos = new Map<string, Video>()
  const channels = new Map<string, string>()
  const timestamps = new Map<string, { video: string, revision: number, url: string }>()
  const pages = new Map<string, Load>()
  let pending = 0
  let remaining = 0
  let reset = 0
  // Saved pages can outlive a card or cursor. Drop those pages without increasing the grant's limits.
  const issue = <T>(table: Map<string, T>, item: T, limit: number) => {
    if (table.size >= limit) {
      const oldest = table.keys().next().value!
      table.delete(oldest)
      evict?.(oldest)
    }
    const key = crypto.randomUUID()
    table.set(key, item)
    return key
  }
  const channelOf = (channel?: SourceChannel): BrowseChannel | undefined => {
    if (!channel || !/^UC[\w-]{22}$/.test(channel.id) || matchesBlockedChannels({ channel }, settings.blockedChannels)) return
    return {
      ref: issue(channels, channel.id, 256), name: channel.name.slice(0, 160),
      url: channelUrl(channel.id),
    }
  }
  const cardOf = (item: SourceVideo): BrowseVideo => {
    const { id } = item
    const card: BrowseVideo = {
      ref: '', title: item.title.slice(0, 300),
      url: item.isShort ? shortsLink(FTUBE_ORIGIN, id) : FTUBE_ORIGIN + pathFor(id),
      thumbnail: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
      channel: channelOf(item.channel),
      duration: validTime(item.durationSeconds) ? item.durationSeconds : undefined,
      views: clip(item.viewCount, 100), published: clip(item.publishedText, 100),
      live: item.isLive === true, short: item.isShort === true,
    }
    card.ref = issue(videos, { id, card, available: true, comments: false, revision: 0 }, 256)
    return card
  }
  const list = (items: SourceVideo[], more?: Load, channel?: BrowseChannel): BrowseResult => {
    const available = items.filter(item => /^[\w-]{11}$/.test(item.id) && !item.isMembersOnly)
    const rest = available.slice(PAGE_SIZE)
    const load = rest.length ? async () => () => list(rest, more, channel) : more
    return {
      kind: 'videos', channel, items: available.slice(0, PAGE_SIZE).map(cardOf),
      next: load && issue(pages, load, 32),
    }
  }
  const search = async (query: string, sort: 'RELEVANCE' | 'POPULARITY', cursor?: string): Promise<Answer> => {
    const page = await source.search(query, { sortBy: sort }, cursor)
    if (page.help) return error('unavailable')
    const next = page.cursor
    return () => list(searchVideos(page, hideShorts, settings), next ? () => search(query, sort, next) : undefined)
  }
  const channel = async (id: string, cursor?: string): Promise<Answer> => {
    const page = await source.channel(id, 'VIDEOS', undefined, undefined, cursor)
    return () => {
      const profile = page.channel.id === id && channelOf(page.channel)
      if (!profile) return error('unavailable')
      const next = page.videos.cursor
      return list(exploreVideos(page, hideShorts, settings), next ? () => channel(id, next) : undefined, profile)
    }
  }
  const discussion = (video: Video, sort: 'TOP' | 'NEWEST') => {
    const { revision } = video
    const issueLink = links ? (url: string) =>
      issue(timestamps, { video: video.card.ref, revision, url }, PAGE_SIZE * COMMENT_RUNS) : undefined
    const valid = () => video.revision === revision && video.comments && videos.get(video.card.ref) === video
    const slice = (items: SourceComment[], next?: string): BrowseResult => {
      if (!valid()) return error('stale')
      const rest = items.slice(PAGE_SIZE)
      const load: Load | undefined = rest.length ? async () => () => slice(rest, next) : next ? () => fetchPage(next) : undefined
      return {
        kind: 'comments', items: items.slice(0, PAGE_SIZE).map(comment => commentOf(comment, video, issueLink)), disabled: false,
        next: load && issue(pages, load, 32),
      }
    }
    const fetchPage = async (cursor?: string): Promise<Answer> => {
      if (!valid()) return error('stale')
      const page = await source.comments(video.id, sort, cursor)
      return () => {
        if (!valid()) return error('stale')
        if (page.disabled) {
          video.comments = false
          return { kind: 'comments', items: [], disabled: true }
        }
        return slice(page.items.filter(item => !matchesBlockedChannels({ channel: item.author }, settings.blockedChannels)), page.cursor)
      }
    }
    return fetchPage()
  }
  const read = async (request: BrowseRead): Promise<Answer> => {
    if (!request) return error('invalid')
    switch (request.kind) {
      case 'explore.v1': {
        if (!record(request, ['kind', 'topic']) || !TOPICS.includes(request.topic)) break
        if (request.topic === 'Technology') {
          const page = await source.hashtag('technology')
          return () => list(hashtagVideos(page, hideShorts, settings))
        }
        const page = await source.channel(EXPLORE_CHANNELS[request.topic])
        return () => list(exploreVideos(page, hideShorts, settings))
      }
      case 'search.v1': {
        if (!record(request, ['kind', 'query']) && !record(request, ['kind', 'query', 'sort'])) break
        if (typeof request.query !== 'string' || request.query.length > 256 || !request.query.trim()
          || (request.sort !== undefined && request.sort !== 'RELEVANCE' && request.sort !== 'POPULARITY')) break
        return search(request.query.trim(), request.sort ?? 'RELEVANCE')
      }
      case 'channel.v1': {
        if (!record(request, ['kind', 'channel'])) break
        const id = channels.get(request.channel)
        return id ? channel(id) : error('stale')
      }
      case 'video.v1': {
        if (!record(request, ['kind', 'video'])) break
        const video = videos.get(request.video)
        if (!video) return error('stale')
        const revision = ++video.revision
        video.available = false
        video.comments = false
        const details = await source.watch(video.id)
        return () => {
          if (video.revision !== revision || videos.get(request.video) !== video) return error('stale')
          if (!details || details.id !== video.id || details.isStored || details.isMembersOnly || details.unavailableText
            || !matchesGlobalFeedRules(details, settings, hideShorts, { ignoreWatched: true })) return error('unavailable')
          if (details.isLive) video.card = { ...video.card, live: true }
          video.available = true
          video.comments = comments && !details.commentsOff && !details.commentsHidden
          return {
            kind: 'video', video: video.card, description: clip(details.description, 5_000), comments: video.comments,
          }
        }
      }
      case 'comments.v1': {
        if (!record(request, ['kind', 'video']) && !record(request, ['kind', 'video', 'sort'])) break
        if (request.sort !== undefined && request.sort !== 'TOP' && request.sort !== 'NEWEST') break
        const video = videos.get(request.video)
        if (!video) return error('stale')
        return video.comments ? discussion(video, request.sort ?? 'TOP') : error('denied')
      }
      case 'more.v1': {
        if (!record(request, ['kind', 'page'])) break
        const load = pages.get(request.page)
        if (!load) return error('stale')
        pages.delete(request.page)
        return load()
      }
    }
    return error('invalid')
  }
  return {
    link: links ? ref => {
      if (signal.aborted) return
      const channel = channels.get(ref)
      if (channel) return channelUrl(channel)
      const stamp = timestamps.get(ref)
      const video = videos.get(stamp?.video ?? ref)
      if (!video?.available) return
      if (!stamp) return video.card.url
      if (video.comments && video.revision === stamp.revision) return stamp.url
    } : undefined,
    async read(request, current) {
      if (signal.aborted) return error('stale')
      const now = performance.now()
      if (now >= reset) {
        reset = now + 10_000
        remaining = 30
      }
      if (pending >= 4 || remaining <= 0) return error('busy')
      remaining--
      pending++
      try {
        const answer = await bounded(read(request).finally(() => { pending-- }), signal, 15_000)
        if (signal.aborted || (current && !current())) return error('stale')
        return typeof answer === 'function' ? answer() : answer
      } catch {
        return error(signal.aborted ? 'stale' : 'unavailable')
      }
    },
    open(request) {
      if (signal.aborted || (!record(request, ['video']) && !record(request, ['video', 'seconds']))) return 'denied'
      const target = videos.get(request.video)
      const seconds = request.seconds
      if (!target?.available || (seconds !== undefined && !inside(target, seconds))) return 'denied'
      const { id, card, comments } = target
      return confirm({ id, card, comments, path: pathFor(id, seconds), seconds }) ? 'requested' : 'denied'
    },
  }
}
