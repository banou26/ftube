import type { DismissedState } from '../components/dismissed-videos'
import type { FilterableVideo } from '../feeds/filter'
import type { RecommendationOrder } from '../feeds/recommendations'
import type { FeedViewSettings } from '../feeds/settings'
import type { HomeFeedQuery } from '../generated/graphql'

import { isDismissedVideo } from '../components/dismissed-videos'
import { matchesBlockedChannels, matchesBlockedKeywords, matchesFeedViewFilter } from '../feeds/filter'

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

type NewsShelfEntry<T> = {
  title: string
  videos: T[]
  seen: Set<string>
}

export const collectHomeNews = <T extends { id: string }>(
  pages: readonly { newsShelves?: readonly { title: string, videos: readonly T[] }[] | null }[],
) => {
  const allIds = new Set<string>()
  const byTitle = new Map<string, NewsShelfEntry<T>>()
  for (const part of pages) {
    for (const shelf of part.newsShelves ?? []) {
      const title = shelf.title.trim()
      if (!title) continue
      const key = title.toLowerCase()
      let entry = byTitle.get(key)
      if (!entry) {
        entry = { title, videos: [], seen: new Set<string>() }
        byTitle.set(key, entry)
      }
      for (const video of shelf.videos) {
        allIds.add(video.id)
        if (!entry.seen.has(video.id)) {
          entry.seen.add(video.id)
          entry.videos.push(video)
        }
      }
    }
  }
  return {
    allNewsIds: allIds,
    newsShelves: [...byTitle.values()].map(({ title, videos }) => ({ title, videos })),
  }
}

type HomeCard = FilterableVideo & { id: string, channel?: { id: string } | null }

/** Shelf Shorts lack the isShort flag that inline cards use. Apply the same exclusions to both. */
export const homeFeedFilters = (
  settings: FeedViewSettings, hideShortsGlobally: boolean, dismissed: DismissedState,
  matches: (card: HomeCard) => boolean = () => true,
) => {
  const hideShorts = hideShortsGlobally || settings.hide.homeShorts
    || settings.customFilters.some(filter => filter.hideShorts && settings.activeCustomFilterIds.includes(filter.id))
  const passesFilters = (video: HomeCard, anyLength = false) =>
    matchesFeedViewFilter(video, settings, hideShorts, undefined, { ignoreDuration: anyLength })
  return {
    /** `anyLength` for a video whose length is not known yet. */
    passesFilters,
    keepsVideo: (video: HomeCard) => passesFilters(video) && !isDismissedVideo(dismissed, video) && matches(video),
    keepsShort: (short: HomeCard) =>
      !hideShorts && !isDismissedVideo(dismissed, short) && !matchesBlockedKeywords(short, settings.blockedKeywords)
      && matches({ ...short, isShort: true }) && !matchesBlockedChannels(short, settings.blockedChannels),
  }
}
