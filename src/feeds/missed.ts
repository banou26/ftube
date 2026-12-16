import type { DismissedState } from '../components/dismissed-videos'
import type { PostCardData } from '../components/post-card'
import type { VideoCardData } from '../components/video-card'
import type { Group } from '../groups/store'
import type { FeedViewSettings } from './settings'

import { isDismissedVideo } from '../components/dismissed-videos'
import { isUpcomingVideo, isWatchedVideo, matchesFeedViewFilter, parseRelativeAgeMs } from './filter'
import { homeMatcher } from './home-tags'

const WEEK = 7 * 24 * 60 * 60 * 1000
const MAX_CARDS = 12

type Video = VideoCardData & { publishedAt?: string | null }
type Creator = NonNullable<VideoCardData['channel']> & { handle?: string | null }

/** Home uses one page of subscriptions. A channel reuses its existing Home shelves. */
export type MissedSource =
  | {
    kind: 'home'
    videos: readonly Video[]
    excluded: readonly { id: string }[]
    groups: readonly Group[]
    visits: Readonly<Record<string, number>>
  }
  | {
    kind: 'channel'
    channel: Creator
    previousVisit?: number
    featuredId?: string
    shelves: readonly { uploads?: boolean | null, videos: readonly Video[], posts: readonly PostCardData[] }[]
  }

/** Videos and posts can share an opaque ID, so each has its own key space. */
export type MissedItem = { kind: 'video', video: Video } | { kind: 'post', post: PostCardData }

/**
 * The row suggests recent items, without treating absent resume progress as proof of an unwatched video.
 * A known channel visit narrows the window. Posts have no individual read receipts.
 */
export const missedItems = (
  source: MissedSource,
  settings: FeedViewSettings,
  hideShorts: boolean,
  dismissed: DismissedState,
  now = Date.now(),
): MissedItem[] => {
  const videos = new Set(source.kind === 'home' ? source.excluded.map(video => video.id) : [source.featuredId])
  const allowed = source.kind === 'home' ? homeMatcher([], settings.home.excluded, source.groups) : undefined
  const posts = new Set<string>()
  const candidates: { age: number, item: MissedItem }[] = []
  const isRecent = (age: number | undefined, seenAt?: number): age is number =>
    age !== undefined && age <= WEEK && (seenAt === undefined || now - age > seenAt)
  const hidden = (video: Video) =>
    isDismissedVideo(dismissed, video)
    || video.collaborators?.some(creator => dismissed.channels.has(creator.id))
    || !matchesFeedViewFilter(video, settings, hideShorts || (source.kind === 'home' && settings.hide.homeShorts), now)
  const addVideo = (video: Video, seenAt?: number) => {
    if (!video.id || videos.has(video.id) || video.isLive || isUpcomingVideo(video) || hidden(video) || allowed?.(video) === false) return
    if (video.publishedAt && Date.parse(video.publishedAt) > now) return
    const age = parseRelativeAgeMs(video.publishedText, video.publishedAt, now)
    if (!isRecent(age, seenAt)) return
    videos.add(video.id)
    candidates.push({ age, item: { kind: 'video', video } })
  }

  if (source.kind === 'home') {
    for (const video of source.videos) if (isWatchedVideo(video)) videos.add(video.id)
    for (const video of source.videos) {
      if (video.channel?.id) addVideo(video, source.visits[video.channel.id])
    }
  } else {
    const { channel, previousVisit } = source
    if (dismissed.channels.has(channel.id)) return []
    for (const shelf of source.shelves) {
      for (const video of shelf.videos) if (isWatchedVideo(video)) videos.add(video.id)
    }
    for (const shelf of source.shelves) {
      for (const video of shelf.videos) {
        // Native upload shelves can omit the byline. Recommendations can belong to other creators.
        if (video.channel?.id ? video.channel.id !== channel.id : !shelf.uploads || video.byline?.length) continue
        addVideo({ ...video, channel }, previousVisit)
      }
      for (const post of shelf.posts) {
        if (!post.id || posts.has(post.id) || post.author?.id !== channel.id) continue
        const age = parseRelativeAgeMs(post.publishedText, undefined, now)
        if (!isRecent(age, previousVisit)) continue
        const description = post.poll?.choices.map(choice => choice.text).join(' ')
        if (!matchesFeedViewFilter({ title: post.text, description, publishedText: post.publishedText, channel }, settings, hideShorts, now)) continue
        if (post.attachedVideo && hidden(post.attachedVideo)) continue
        posts.add(post.id)
        candidates.push({ age, item: { kind: 'post', post } })
      }
    }
  }
  return candidates.sort((a, b) => a.age - b.age).slice(0, MAX_CARDS).map(({ item }) => item)
}
