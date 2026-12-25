import type { ChannelViewQuery, CommunityPostsQuery } from '../generated/graphql'
import type { FeedViewSettings } from '../feeds/settings'

import { matchesBlockedKeywords, matchesFeedViewFilter, matchesGlobalFeedRules, parseRelativeAgeMs } from '../feeds/filter'

type Channel = ChannelViewQuery['channel']
export type ChannelVideo = Channel['videos']['items'][number]
export type ChannelPlaylist = Channel['videos']['playlists'][number]
export type ChannelPost = CommunityPostsQuery['communityPosts']['items'][number]

export const SEARCH_KINDS = ['All', 'Videos', 'Posts', 'Playlists'] as const
export type SearchKind = typeof SEARCH_KINDS[number]
export type ChannelMatch =
  | { kind: 'Videos', video: ChannelVideo }
  | { kind: 'Posts', post: ChannelPost }
  | { kind: 'Playlists', playlist: ChannelPlaylist }

type Options = {
  channel: Pick<Channel['channel'], 'id' | 'name'>
  query: string
  kind: SearchKind
  newest: boolean
  settings: FeedViewSettings
  hideShorts: boolean
}

type Feed = { videos: readonly ChannelVideo[], playlists: readonly ChannelPlaylist[] }

/** Native channel search can match metadata that is absent from a card. Supplemental feeds require a local match. */
export const channelMatches = (
  native: Feed,
  extra: Feed,
  posts: readonly ChannelPost[],
  { channel, query, kind, newest, settings, hideShorts }: Options,
) => {
  const needle = query.trim().toLowerCase()
  const found: { entry: ChannelMatch, score: number, age: number }[] = []
  if (!needle) return []
  const seen = new Set<string>()
  const push = (entry: ChannelMatch, id: string, title: string, secondary?: string | null, date?: string | null, upstream = false) => {
    if (kind !== 'All' && entry.kind !== kind) return
    const key = entry.kind + ':' + id
    if (seen.has(key)) return
    const lower = title.toLowerCase()
    const score = lower === needle ? 4 : lower.startsWith(needle) ? 3 : lower.includes(needle) ? 2
      : secondary?.toLowerCase().includes(needle) ? 1 : 0
    if (!score && !upstream) return
    seen.add(key)
    found.push({ entry, score, age: newest ? parseRelativeAgeMs(date) ?? Infinity : 0 })
  }
  const videoMatches = (videos: readonly ChannelVideo[], upstream: boolean) => {
    for (const video of videos) {
      if (!matchesFeedViewFilter({ ...video, channel }, settings, hideShorts, undefined, { ignoreBlockedChannels: true })) continue
      push({ kind: 'Videos', video }, video.id, video.title, video.descriptionSnippet ?? video.description, video.publishedText, upstream)
    }
  }
  const playlistMatches = (playlists: readonly ChannelPlaylist[], upstream: boolean) => {
    for (const playlist of playlists) {
      if (playlist.channel?.id && playlist.channel.id !== channel.id) continue
      if (matchesBlockedKeywords(playlist, settings.blockedKeywords)) continue
      push({ kind: 'Playlists', playlist }, playlist.id, playlist.title, undefined, playlist.updatedText, upstream)
    }
  }
  videoMatches(native.videos, true)
  videoMatches(extra.videos, false)
  for (const post of posts) {
    if (post.author?.id && post.author.id !== channel.id) continue
    const secondary = [post.attachedVideo?.title ?? post.attachedPlaylist?.title, ...post.poll?.choices.map(choice => choice.text) ?? []].join(' ')
    if (matchesBlockedKeywords({ title: post.text, description: secondary }, settings.blockedKeywords)) continue
    if (post.attachedVideo && !matchesGlobalFeedRules(post.attachedVideo, settings, hideShorts)) continue
    push({ kind: 'Posts', post }, post.id, post.text, secondary, post.publishedText)
  }
  playlistMatches(native.playlists, true)
  playlistMatches(extra.playlists, false)
  found.sort((a, b) => (newest ? a.age - b.age : 0) || b.score - a.score)
  return found.map(item => item.entry)
}
