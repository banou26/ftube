import type { FeedViewSettings } from '../feeds/settings'
import type { SourceChannel, SourceChannelPage, SourceComment, SourceHashtagPage, SourceVideo } from '../sources/types'
import type { BrowseChannel, BrowseComment, BrowseRead, BrowseResult, BrowseVideo, InterfaceHost } from './protocol'
import type { createPublicSource } from './public-source'
import type { HomePage, HomeReader } from './home'

import { EMPTY_PAGES_LIMIT, matchesBlockedChannels, matchesGlobalFeedRules } from '../feeds/filter'
import { FTUBE_ORIGIN } from '../origins'
import { shortsLink } from '../player/links'
import { EXPLORE_CHANNELS } from '../routes/explore-shelves'
import { bounded, record } from './host'
import { exploreVideos, hashtagVideos, searchVideos } from './public-rows'

/** Only the already projected card goes back to the package. The destination stays in FTube. */
export type WatchChoice = { id: string, card: BrowseVideo, path: string, seconds?: number, comments: boolean }

type Options = {
  source: ReturnType<typeof createPublicSource>
  home?: HomeReader
  settings: FeedViewSettings
  hideShorts: boolean
  comments: boolean
  links?: boolean
  confirm: (choice: WatchChoice) => boolean
  evict?: (ref: string) => void
}

export type Catalogue = {
  home?: true
  read: (request: BrowseRead, current?: () => boolean) => Promise<BrowseResult>
  open: InterfaceHost['open']
  link?: (ref: string) => string | undefined
}

// Only an accepted reply may issue references or enable a discussion. The underlying read can
// outlive its deadline, the foreground session or another request for the same video.
type Answer = BrowseResult | (() => BrowseResult)
type Load = () => Promise<Answer>
type VideoState = { available: boolean, discussion?: string, revision: number, live: boolean }
type Video = { id: string, card: BrowseVideo, state: VideoState }

const PAGE_SIZE = 30
const COMMENT_RUNS = 80
const TOPICS = ['Music', 'Gaming', 'Sports', 'Learning', 'Technology']
const publicVideo = (item: SourceVideo) => /^[\w-]{11}$/.test(item.id) && !item.isMembersOnly
const currentCard = ({ card, state }: Video) => state.live && !card.live ? { ...card, live: true } : card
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

/** A public directory with an optional, separately granted Home reader. All references expire with the mount. */
export const createCatalogue = (
  { source, home, settings, hideShorts, comments, links, confirm, evict }: Options,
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
  // A video's cards share availability, but only the card that read its latest details can read comments.
  const stateOf = (id: string): VideoState => {
    for (const video of videos.values()) if (video.id === id) return video.state
    return { available: true, revision: 0, live: false }
  }
  const cardOf = (item: SourceVideo): BrowseVideo => {
    const { id } = item
    const state = stateOf(id)
    state.live ||= item.isLive === true
    const card: BrowseVideo = {
      ref: '', title: item.title.slice(0, 300),
      url: item.isShort ? shortsLink(FTUBE_ORIGIN, id) : FTUBE_ORIGIN + pathFor(id),
      thumbnail: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
      channel: channelOf(item.channel),
      duration: validTime(item.durationSeconds) ? item.durationSeconds : undefined,
      views: clip(item.viewCount, 100), published: clip(item.publishedText, 100),
      live: state.live, short: item.isShort === true,
    }
    card.ref = issue(videos, { id, card, state }, 256)
    return card
  }
  const list = (items: SourceVideo[], more?: Load, channel?: BrowseChannel): BrowseResult => {
    const available = items.filter(publicVideo)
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
  const feed = (load: (cursor?: string) => Promise<SourceChannelPage | SourceHashtagPage | HomePage>, channelId?: string) => {
    let shown = 0
    let empty = 0
    const seen = new Set<string>()
    const fetchPage = async (cursor?: string): Promise<Answer> => {
      const page = await load(cursor)
      return () => {
        const profile = channelId && 'channel' in page && page.channel.id === channelId ? channelOf(page.channel) : undefined
        if (channelId && !profile) return error('unavailable')
        const next = 'channel' in page ? page.videos.cursor : page.cursor
        const rows = 'tag' in page ? hashtagVideos(page, hideShorts, settings)
          : 'channel' in page ? exploreVideos(page, hideShorts, settings)
          : page.items
        // Channel Home appends shelves to its previous answer. Other feeds return just the new page.
        const cumulative = 'home' in page && page.home
        const items = (cumulative ? rows.slice(shown) : rows).filter(video => {
          if (!publicVideo(video) || seen.has(video.id)) return false
          if (seen.size >= 256) seen.delete(seen.values().next().value!)
          seen.add(video.id)
          return true
        })
        if (cumulative) shown = rows.length
        empty = items.length ? 0 : empty + 1
        const more = next && next !== cursor && empty < EMPTY_PAGES_LIMIT ? () => fetchPage(next) : undefined
        return list(items, more, profile)
      }
    }
    return fetchPage()
  }
  const discussion = (video: Video, sort: 'TOP' | 'NEWEST') => {
    const { state, card } = video
    const { revision } = state
    const issueLink = links ? (url: string) =>
      issue(timestamps, { video: video.card.ref, revision, url }, PAGE_SIZE * COMMENT_RUNS) : undefined
    const valid = () => state.revision === revision && state.discussion === card.ref && videos.get(card.ref) === video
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
          state.discussion = undefined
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
      case 'home.v1':
        if (!record(request, ['kind'])) break
        return home ? feed(home.read) : error('denied')
      case 'explore.v1': {
        if (!record(request, ['kind', 'topic']) || !TOPICS.includes(request.topic)) break
        if (request.topic === 'Technology') {
          return feed(cursor => cursor ? source.hashtag('technology', 'ALL', cursor) : source.hashtag('technology'))
        }
        const id = EXPLORE_CHANNELS[request.topic]
        return feed(cursor => cursor ? source.channel(id, undefined, undefined, undefined, cursor) : source.channel(id))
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
        return id ? feed(cursor => source.channel(id, 'VIDEOS', undefined, undefined, cursor), id) : error('stale')
      }
      case 'video.v1': {
        if (!record(request, ['kind', 'video'])) break
        const video = videos.get(request.video)
        if (!video) return error('stale')
        const { state } = video
        const revision = ++state.revision
        state.available = false
        state.discussion = undefined
        const details = await source.watch(video.id)
        return () => {
          if (state.revision !== revision || videos.get(request.video) !== video) return error('stale')
          if (!details || details.id !== video.id || details.isStored || details.isMembersOnly || details.unavailableText
            || !matchesGlobalFeedRules(details, settings, hideShorts, { ignoreWatched: true })) return error('unavailable')
          state.live ||= details.isLive === true
          state.available = true
          const allowed = comments && !details.commentsOff && !details.commentsHidden
          if (allowed) state.discussion = request.video
          return {
            kind: 'video', video: currentCard(video), description: clip(details.description, 5_000), comments: allowed,
          }
        }
      }
      case 'comments.v1': {
        if (!record(request, ['kind', 'video']) && !record(request, ['kind', 'video', 'sort'])) break
        if (request.sort !== undefined && request.sort !== 'TOP' && request.sort !== 'NEWEST') break
        const video = videos.get(request.video)
        if (!video) return error('stale')
        return video.state.discussion === request.video ? discussion(video, request.sort ?? 'TOP') : error('denied')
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
    home: home ? true : undefined,
    link: links ? ref => {
      if (signal.aborted) return
      const channel = channels.get(ref)
      if (channel) return channelUrl(channel)
      const stamp = timestamps.get(ref)
      const video = videos.get(stamp?.video ?? ref)
      if (!video?.state.available) return
      if (!stamp) return video.card.url
      if (video.state.discussion === stamp.video && video.state.revision === stamp.revision) return stamp.url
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
      if (!target?.state.available || (seconds !== undefined && !inside(target, seconds))) return 'denied'
      const { id } = target
      const card = currentCard(target)
      const comments = target.state.discussion === request.video
      return confirm({ id, card, comments, path: pathFor(id, seconds), seconds }) ? 'requested' : 'denied'
    },
  }
}
