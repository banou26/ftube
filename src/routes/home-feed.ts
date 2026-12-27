import type { DismissedState } from '../components/dismissed-videos'
import type { VideoCardData } from '../components/video-card'
import type { RecommendationOrder } from '../feeds/recommendations'
import type { FeedViewSettings } from '../feeds/settings'
import type { HomeFeedQuery } from '../generated/graphql'

import { isDismissedVideo } from '../components/dismissed-videos'
import { matchesBlockedKeywords, matchesFeedViewFilter } from '../feeds/filter'

export type HomeFeedPage = HomeFeedQuery['home']

// page is undefined after a failed continuation as well, and the pages already loaded stay, shorts included
export const homeFeedPages = (pages: HomeFeedPage[], page: HomeFeedPage | undefined, order?: RecommendationOrder) => {
  const all = page ? [...pages, page] : pages
  const videos = order ? all.map(part => ({
    ...part,
    items: order(part.items, video => video),
    shorts: order(part.shorts, short => short),
  })) : all
  return { videos, shorts: videos.map(entry => ({ items: entry.shorts, cursor: entry.cursor })) }
}

/** Shelf Shorts lack the isShort flag that inline cards use. Apply the same exclusions to both. */
export const homeFeedFilters = (settings: FeedViewSettings, hideShortsGlobally: boolean, dismissed: DismissedState) => {
  const hideShorts = hideShortsGlobally || settings.hide.homeShorts
    || settings.customFilters.some(filter => filter.hideShorts && settings.activeCustomFilterIds.includes(filter.id))
  const passesFilters = (video: VideoCardData, anyLength = false) =>
    matchesFeedViewFilter(video, settings, hideShorts, undefined, { ignoreDuration: anyLength })
  return {
    /** `anyLength` for a video whose length is not known yet. */
    passesFilters,
    keepsVideo: (video: VideoCardData) => passesFilters(video) && !isDismissedVideo(dismissed, video),
    keepsShort: (short: HomeFeedPage['shorts'][number]) =>
      !hideShorts && !isDismissedVideo(dismissed, short) && !matchesBlockedKeywords(short, settings.blockedKeywords),
  }
}
