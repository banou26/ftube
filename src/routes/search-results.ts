import type { FilterableVideo } from '../feeds/filter'
import type { FeedViewSettings } from '../feeds/settings'

import {
  isMostRelevantShelfTitle,
  isWatchedVideo,
  matchesBlockedChannels,
  matchesGlobalFeedRules,
} from '../feeds/filter'
import { isAllowedWithHideShorts } from '../shorts-filter'

type SearchVideoLike = FilterableVideo & { __typename?: 'Video' }
type SearchShelfLike = {
  __typename?: 'SearchShelf'
  title?: string | null
  subtitle?: string | null
  videos: readonly FilterableVideo[]
  shorts: readonly FilterableVideo[]
}
type SearchCardLike = {
  __typename?: 'SearchCard'
  cardChannel?: { id?: string | null, name?: string | null, handle?: string | null } | null
  videos: readonly FilterableVideo[]
}
type SearchChannelLike = {
  __typename?: 'Channel'
  id?: string | null
  name?: string | null
  handle?: string | null
}

export type FilterableSearchRow = SearchVideoLike | SearchShelfLike | SearchCardLike | SearchChannelLike | { __typename?: string }

const isSearchVideo = (row: FilterableSearchRow): row is SearchVideoLike => row.__typename === 'Video'
const isSearchShelf = (row: FilterableSearchRow): row is SearchShelfLike => row.__typename === 'SearchShelf'
const isSearchCard = (row: FilterableSearchRow): row is SearchCardLike => row.__typename === 'SearchCard'
const isSearchChannel = (row: FilterableSearchRow): row is SearchChannelLike => row.__typename === 'Channel'

// Only upstream shelf labels identify recommendations. Never infer relevance from a title or a keyword match.
const RECOMMENDATION = /^(?:people also watched|viewers also watched|recommended for you|you might also like)$/i
const RELATED = /^people also search for$/i

/** A Watched filter is meaningful only when actual search results include viewing progress. */
export const hasWatchedResult = (rows: readonly FilterableSearchRow[]) => rows.some(row =>
  isSearchVideo(row) ? isWatchedVideo(row)
    : isSearchShelf(row) ? row.videos.some(isWatchedVideo) || row.shorts.some(isWatchedVideo)
      : isSearchCard(row) && row.videos.some(isWatchedVideo))

/** Preserve source order across pages and keep related query carousels after the matching results. */
export const visibleSearchRows = <Row extends FilterableSearchRow>(
  rows: readonly Row[],
  hideShorts: boolean,
  feedSettings?: FeedViewSettings,
  videoFilter?: (video: FilterableVideo) => boolean,
): Row[] => {
  const kept: Row[] = []
  const related: Row[] = []
  const accepts = (video: FilterableVideo) =>
    (!videoFilter || videoFilter(video)) && (feedSettings
      ? matchesGlobalFeedRules(video, feedSettings, hideShorts)
      : isAllowedWithHideShorts(video, hideShorts))
  for (const row of rows) {
    if (isSearchVideo(row)) {
      if (accepts(row)) kept.push(row)
    } else if (isSearchShelf(row)) {
      const labels = [row.title?.trim() ?? '', row.subtitle?.trim() ?? '']
      if (labels.some(label => RECOMMENDATION.test(label))) continue
      if (feedSettings?.hide.mostRelevant && isMostRelevantShelfTitle(row.title)) continue
      const shorts = hideShorts ? [] : row.shorts.filter(short => accepts({ ...short, isShort: true }))
      const videos = row.videos.filter(accepts)
      if (videos.length || shorts.length) {
        const group = labels.some(label => RELATED.test(label)) ? related : kept
        group.push({ ...row, shorts, videos } as Row)
      }
    } else if (isSearchCard(row)) {
      if (feedSettings && row.cardChannel && matchesBlockedChannels({ channel: row.cardChannel }, feedSettings.blockedChannels)) continue
      const videos = row.videos.filter(accepts)
      if (!videoFilter || videos.length) kept.push({ ...row, videos } as Row)
    } else if (!videoFilter) {
      if (isSearchChannel(row) && feedSettings && matchesBlockedChannels({ channel: row }, feedSettings.blockedChannels)) continue
      kept.push(row)
    }
  }
  return [...kept, ...related]
}
