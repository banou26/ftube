import type { FeedViewSettings } from '../feeds/settings'
import type { SourceChannelPage, SourceHashtagPage, SourceSearchPage, SourceSearchResult, SourceVideo } from '../sources/types'

import { matchesBlockedChannels, matchesGlobalFeedRules } from '../feeds/filter'
import { visibleChannelShelves } from '../routes/channel-rows'
import { visibleSearchRows } from '../routes/search-results'

// The watched filter falls back to this browser's history for a public result with no progress.
const publicSettings = (settings: FeedViewSettings): FeedViewSettings =>
  settings.hide.watched ? { ...settings, hide: { ...settings.hide, watched: false } } : settings

const unique = (videos: SourceVideo[]): SourceVideo[] => {
  const seen = new Set<string>()
  return videos.filter(video => {
    if (seen.has(video.id)) return false
    seen.add(video.id)
    return true
  })
}

const asShort = (video: SourceVideo): SourceVideo => video.isShort ? video : { ...video, isShort: true }
const shelfVideos = (row: { videos: SourceVideo[], shorts: SourceVideo[] }) =>
  [...row.videos, ...row.shorts.map(asShort)]

// Adapt the source tags and channel alias to the same shape Search filters after its GraphQL read.
const searchRow = (item: SourceSearchResult) => {
  if (item.kind === 'video') return { ...item, __typename: 'Video' as const, video: item }
  if (item.kind === 'card') return { __typename: 'SearchCard' as const, cardChannel: item.channel, videos: item.videos }
  if (item.kind === 'shelf') return { ...item, __typename: 'SearchShelf' as const }
}

export const searchVideos = (page: SourceSearchPage, hideShorts: boolean, settings: FeedViewSettings): SourceVideo[] => {
  const rows = page.results.map(searchRow).filter(row => row !== undefined)
  return unique(visibleSearchRows(rows, hideShorts, publicSettings(settings)).flatMap(row => {
    if (row.__typename === 'Video') return [row.video]
    return row.__typename === 'SearchShelf' ? shelfVideos(row) : row.videos
  }))
}

const visibleVideos = (items: SourceVideo[], shorts: boolean, hideShorts: boolean, settings: FeedViewSettings) => {
  const videos = shorts ? items.map(asShort) : items
  return unique(videos.filter(video => matchesGlobalFeedRules(video, settings, hideShorts, { ignoreWatched: true })))
}

export const exploreVideos = (page: SourceChannelPage, hideShorts: boolean, settings: FeedViewSettings): SourceVideo[] => {
  if (matchesBlockedChannels(page, settings.blockedChannels)) return []
  if (!page.home) return visibleVideos(page.videos.items, page.tab === 'SHORTS', hideShorts, settings)
  return unique(visibleChannelShelves(page.home.shelves, hideShorts, publicSettings(settings)).flatMap(shelfVideos))
}

export const hashtagVideos = (page: SourceHashtagPage, hideShorts: boolean, settings: FeedViewSettings): SourceVideo[] =>
  visibleVideos(page.items, page.tab === 'SHORTS', hideShorts, settings)
