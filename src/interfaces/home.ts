import type { DismissedState } from '../components/dismissed-videos'
import type { FeedViewSettings } from '../feeds/settings'
import type { RecommendationOrder } from '../feeds/recommendations'
import type { Group } from '../groups/store'
import type { Source, SourceHomeFeed, SourceVideo } from '../sources/types'

import { getDismissed, subscribeDismissed } from '../components/dismissed-videos'
import { inTime, ownLanguage } from '../engine/accept-language'
import { activeHomeReader } from '../engine/client'
import { hasConfirmedAccount } from '../engine/signed-in'
import { homeMatcher } from '../feeds/home-tags'
import { recommendationOrder } from '../feeds/recommendations'
import { realm } from '../frame/realm'
import { groupChannelsWithDescendants, groupStore } from '../groups/store'
import { collectHomeNews, homeFeedFilters } from '../routes/home-feed'

type HomeSource = Pick<Source, 'home' | 'videoTitles'>
export type HomePage = { items: SourceVideo[], cursor?: string }
export type HomeReader = {
  current: () => boolean
  read: (cursor?: string) => Promise<HomePage>
}

/** Flatten only the recommendation cards. Local uploads, groups, posts and playlists have separate permissions. */
export const homeVideos = (
  page: SourceHomeFeed, settings: FeedViewSettings, hideShorts: boolean,
  dismissed: DismissedState, groups: Group[], order: RecommendationOrder,
): SourceVideo[] => {
  const matches = homeMatcher([], settings.home.excluded, groups)
  const { keepsVideo, keepsShort } = homeFeedFilters(settings, hideShorts, dismissed, matches)
  const { allNewsIds, newsShelves } = collectHomeNews([page])
  const cards = order(page.items, video => video).filter(item => !allNewsIds.has(item.id) && keepsVideo(item))
  if (!settings.hide.homeNews) {
    for (const shelf of newsShelves) cards.push(...shelf.videos.filter(keepsVideo))
  }
  for (const short of order(page.shorts, video => video)) {
    if (keepsShort(short)) cards.push({ ...short, isShort: true })
  }
  return cards
}

export const availableHome = () => hasConfirmedAccount() && !realm.signedOut ? activeHomeReader() : undefined

// Match the built-in title resolver's batch and deadline without reusing its cache.
const localize = async (page: SourceHomeFeed, source: HomeSource) => {
  if (!ownLanguage()) return page
  const shelves = page.newsShelves ?? []
  const videos = [...page.items, ...page.shorts, ...shelves.flatMap(shelf => shelf.videos)]
  const ids = new Set(videos.filter(item => !item.isMembersOnly).map(item => item.id))
  if (!ids.size) return page
  const titles = await inTime(source.videoTitles([...ids]).catch(() => undefined))
  if (!titles?.length) return page
  const names = new Map(titles.map(item => [item.id, item.title]))
  const translate = (item: SourceVideo) => ({ ...item, title: names.get(item.id) ?? item.title })
  return {
    ...page, items: page.items.map(translate), shorts: page.shorts.map(translate),
    newsShelves: shelves.map(shelf => ({ ...shelf, videos: shelf.videos.map(translate) })),
  }
}

/** Bind the read to this connection and the same visibility rules as the original grant. */
export const createHomeReader = (
  source: HomeSource | undefined, settings: FeedViewSettings, hideShorts: boolean, signal: AbortSignal, validate: () => void,
): HomeReader | undefined => {
  if (!source || source !== availableHome() || signal.aborted) return
  let groups = groupStore.getGroups()
  const excluded = settings.home.excluded.filter(tag => tag.kind === 'group')
  const ids = (list: Group[]) =>
    new Set(excluded.flatMap(tag => groupChannelsWithDescendants(list, tag.value).map(channel => channel.id)))
  const hidden = ids(groups)
  // A sync can replace the groups array without changing which cards the interface may see.
  const sameGroups = () => {
    const next = groupStore.getGroups()
    if (!excluded.length || groups === next) return true
    const nextHidden = ids(next)
    if (hidden.size !== nextHidden.size) return false
    for (const id of hidden) if (!nextHidden.has(id)) return false
    groups = next
    return true
  }
  const dismissed = getDismissed()
  const order = recommendationOrder()
  const current = () => !signal.aborted && source === availableHome()
    && sameGroups() && getDismissed() === dismissed
  if (excluded.length) signal.addEventListener('abort', groupStore.subscribe(validate), { once: true })
  signal.addEventListener('abort', subscribeDismissed(validate), { once: true })
  return {
    current,
    async read(cursor) {
      if (!current()) throw new Error('Home unavailable')
      const page = await source.home(undefined, cursor, 'interface')
      if (!current()) throw new Error('Home changed')
      const localized = await localize(page, source)
      if (!current()) throw new Error('Home changed')
      return { items: homeVideos(localized, settings, hideShorts, dismissed, groups, order), cursor: page.cursor }
    },
  }
}
