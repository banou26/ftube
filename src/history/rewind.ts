import type { FilterableVideo } from '../feeds/filter'
import type { LibraryKind } from '../feeds/library'
import type { FeedViewSettings } from '../feeds/settings'
import type { WatchHistoryQuery } from '../generated/graphql'
import type { HistoryEntry } from './browser-history'

import { matchesGlobalFeedRules } from '../feeds/filter'
import { matchesLibraryKind } from '../feeds/library'
import { dayOf, isoDay } from './days'

export type RewindPage = WatchHistoryQuery['history']
export type RewindSource = { removed?: ReadonlySet<string>, paused?: boolean } & (
  | { kind: 'account', pages?: readonly RewindPage[], asOf?: Date }
  | { kind: 'local', entries: readonly HistoryEntry[], imported?: boolean, partial?: boolean }
)

type RewindVideo = FilterableVideo & { id: string, watchedOn?: string, wasLive?: boolean }
type RewindChannel = { id: string, name: string, count: number }

/** Count distinct visible videos per watch year. A duration or resume position never measures time spent watching. */
export const summarizeRewind = (
  sections: readonly { title?: string | null, items: readonly RewindVideo[] }[],
  { year, now, kind, settings, hideShorts, removed }: {
    year: number
    now: Date
    kind: LibraryKind
    settings: FeedViewSettings
    hideShorts: boolean
    removed?: ReadonlySet<string>
  },
) => {
  const today = isoDay(now)
  const videos = new Map<string, RewindChannel | undefined>()
  const days = new Set<string>()
  const channels = new Map<string, RewindChannel>()
  let undated = false
  for (const section of sections) {
    const day = dayOf(section.title ?? undefined, now)
    for (const item of section.items) {
      if (!item.id || removed?.has(item.id) || !matchesLibraryKind(item, kind)) continue
      if (!matchesGlobalFeedRules(item, settings, hideShorts, { ignoreWatched: true })) continue
      if (settings.hide.pastStreams && item.wasLive) continue
      const watchedOn = item.watchedOn ? dayOf(item.watchedOn, now) : day
      if (!watchedOn || watchedOn > today) {
        undated = true
        continue
      }
      if (watchedOn.slice(0, 4) !== String(year)) continue
      days.add(watchedOn)
      // Keep the first available byline when pages overlap.
      if (videos.get(item.id)) continue
      const id = item.channel?.id?.trim()
      const name = item.channel?.name?.trim()
      if (!id || !name) {
        videos.set(item.id, undefined)
        continue
      }
      const channel = channels.get(id) ?? { id, name, count: 0 }
      channel.count++
      channels.set(id, channel)
      videos.set(item.id, channel)
    }
  }
  return {
    videos: videos.size,
    days: days.size,
    channels: channels.size,
    top: [...channels.values()].sort((a, b) => b.count - a.count).slice(0, 3),
    undated,
    unknownChannel: [...videos.values()].some(channel => !channel),
  }
}
