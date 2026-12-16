import type { LibraryKind } from '../feeds/library'

import { matchesLibraryKind } from '../feeds/library'
import { dayHeading, dayOf } from '../history/days'
import { isAllowedWithHideShorts } from '../shorts-filter'

export type HistoryTypeFilter = LibraryKind
export type HistoryOrder = 'Newest' | 'Oldest'

export type FilterableHistoryItem = {
  title: string
  isShort?: boolean | null
  isLive?: boolean | null
  wasLive?: boolean
  publishedText?: string | null
  channel?: { id: string, name: string } | null
  watchedOn?: string
  heading?: string
}

export type HistoryFilter = {
  type: HistoryTypeFilter
  channelIds?: ReadonlySet<string>
  query?: string
  hideShorts?: boolean
  from?: string
  to?: string
}

export type HistorySection<T> = { key: string, title: string, watchedOn?: string, items: T[] }

/** Trailing empty page limit before auto-paging pauses on filtered history. */
export const EMPTY_HISTORY_PAGES_LIMIT = 5

/** Date filters use inclusive local calendar days. A missing watch day cannot satisfy a bound. */
export const matchesHistoryFilter = (
  item: FilterableHistoryItem, filter: HistoryFilter, watchedOn: string | null | undefined = item.watchedOn,
): boolean => {
  if (!isAllowedWithHideShorts(item, filter.hideShorts) || !matchesLibraryKind(item, filter.type)) return false
  if (filter.from && (!watchedOn || watchedOn < filter.from)) return false
  if (filter.to && (!watchedOn || watchedOn > filter.to)) return false
  if (filter.channelIds !== undefined) {
    if (!item.channel || !filter.channelIds.has(item.channel.id)) return false
  }
  const needle = filter.query?.trim().toLowerCase()
  if (needle) {
    const title = item.title.toLowerCase()
    const channel = item.channel?.name.toLowerCase() ?? ''
    if (!title.includes(needle) && !channel.includes(needle)) return false
  }
  return true
}

/** Search can replace day headings with "Search results". Only recover a known watch day for the same video. */
export const historyTimeline = <T extends FilterableHistoryItem & { id: string }>(
  pages: readonly { sections: readonly { title?: string | null, items: readonly T[] }[] }[],
  { filter, now, order, knownDays, keep }: {
    filter: HistoryFilter
    now: Date
    order: HistoryOrder
    knownDays?: ReadonlyMap<string, string>
    keep?: (item: T) => boolean
  },
) => {
  const seen = new Set<string>()
  const days = new Map<string, string>()
  const groups = new Map<string, HistorySection<T>>()
  let emptyPages = 0
  for (const page of pages) {
    let visible = false
    for (const section of page.sections) {
      const heading = section.title?.trim()
      const day = dayOf(heading, now)
      for (const item of section.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        const watchedOn = (item.watchedOn ? dayOf(item.watchedOn, now) : day) ?? knownDays?.get(item.id)
        if (watchedOn) days.set(item.id, watchedOn)
        if (!matchesHistoryFilter(item, filter, watchedOn ?? null) || (keep && !keep(item))) continue
        visible = true
        const label = item.heading?.trim() || heading
        const other = label && !/^(?:search results|n\/a)$/i.test(label) ? label : 'Date unavailable'
        const key = watchedOn ?? 'other:' + other
        let group = groups.get(key)
        if (!group) {
          group = { key, title: watchedOn ? dayHeading(watchedOn, now) : other, watchedOn, items: [] }
          groups.set(key, group)
        }
        group.items.push(item)
      }
    }
    emptyPages = visible ? 0 : emptyPages + 1
  }
  // Watch times within a day are unavailable. Keep the source's order inside each day.
  const sections = [...groups.values()].sort((a, b) => {
    if (!a.watchedOn) return b.watchedOn ? 1 : 0
    if (!b.watchedOn) return -1
    return order === 'Newest' ? b.watchedOn.localeCompare(a.watchedOn) : a.watchedOn.localeCompare(b.watchedOn)
  })
  return { sections, days, emptyPages }
}
