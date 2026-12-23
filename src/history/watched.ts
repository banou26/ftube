import type { AccountLink } from '../account/kept'
import type { AccountFile } from '../account/sync'
import type { HistoryEntry } from './browser-history'

import { browserStorage, coerceLink, createKept, stamp, useKept } from '../account/kept'
import { mergeById, mergeDeleted } from '../account/sync'
import { usesAccount } from '../engine/signed-in'
import { isoDay } from './days'

/**
 * A video watched in FTube without a YouTube account. `seconds` is where it was left, its whole length once it was
 * finished, and `updatedAt` when that was.
 */
export type Watched = {
  id: string
  title: string
  channel?: { id: string, name: string }
  durationSeconds?: number
  seconds?: number
  isShort?: true
  wasLive?: true
  updatedAt: number
}

export const HISTORY_KEY = 'yt-client:history'

/** 5,000 videos are 1.1 MB, a fifth of what Safari lets a site keep. */
const KEPT_VIDEOS = 5_000
const TEXT_CHARS = 200

/** Clearing the history leaves one deletion under this id, for every video before it. */
const ALL = '*'

type History = AccountLink & { videos: Watched[] }

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

const coerceWatched = (value: unknown): Watched | undefined => {
  const { id, title, channel, durationSeconds, seconds, isShort, wasLive, updatedAt } = (value ?? {}) as Record<string, unknown>
  if (!isText(id) || !isText(title) || !isCount(updatedAt)) return undefined
  const by = (channel ?? {}) as Record<string, unknown>
  return {
    id,
    title: title.slice(0, TEXT_CHARS),
    ...(isText(by.id) && isText(by.name) ? { channel: { id: by.id, name: by.name.slice(0, TEXT_CHARS) } } : {}),
    ...(isCount(durationSeconds) ? { durationSeconds } : {}),
    ...(isCount(seconds) ? { seconds } : {}),
    ...(isShort === true ? { isShort } : {}),
    ...(wasLive === true ? { wasLive } : {}),
    updatedAt,
  }
}

const coerceVideos = (value: unknown) =>
  Array.isArray(value) ? value.flatMap(video => coerceWatched(video) ?? []) : []

/** The account's watch history. It is packed, since FKN stores the sealed bytes as they are. */
export const HISTORY_FILE: AccountFile<Omit<History, 'file' | 'account'>> = {
  path: 'history/v1/history.json.gz',
  none: { videos: [], deleted: {} },
  parse: ({ videos, deleted }) => ({ videos: coerceVideos(videos), deleted: coerceLink({ deleted }).deleted }),
  merge: (theirs, ours) => {
    const all = mergeDeleted(theirs.deleted, ours.deleted)
    const cleared = all[ALL] ?? 0
    const deleted = Object.fromEntries(Object.entries(all).filter(([id, at]) => id === ALL || at > cleared))
    return {
      videos: mergeById(theirs.videos, ours.videos, deleted)
        .filter(({ updatedAt }) => updatedAt > cleared)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        // after the merge, so that a video cut here is not brought back by a browser that still has it
        .slice(0, KEPT_VIDEOS),
      deleted,
    }
  },
  pack: async text =>
    new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),
  unpack: data =>
    new Response(new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('gzip'))).text(),
}

/** The videos watched in this browser, or on the FKN account it is signed in to, the latest first. */
export const createWatchedStore = (storage?: Storage, events?: EventTarget) => {
  const { get, latest, save, edit, onEdit, subscribe, persists, snapshot } = createKept<History>({
    keys: [HISTORY_KEY],
    read: ([stored]) => ({ ...coerceLink(stored), videos: coerceVideos((stored as Partial<History> | null | undefined)?.videos) }),
    write: history => [history],
  }, storage, events)

  let index: { of: Watched[], byId: Map<string, Watched> } | undefined
  const withFirst = ({ videos, deleted }: History, video: Omit<Watched, 'updatedAt'>) => {
    const last = videos.find(({ id }) => id === video.id)
    const updatedAt = stamp(Math.max(last?.updatedAt ?? 0, deleted[video.id] ?? 0, deleted[ALL] ?? 0))
    return { videos: [{ ...video, updatedAt }, ...videos.filter(one => one !== last)].slice(0, KEPT_VIDEOS) }
  }

  return {
    videos: () => get().videos,
    find: (id: string) => {
      const { videos } = get()
      if (index?.of !== videos) index = { of: videos, byId: new Map(videos.map(video => [video.id, video])) }
      return index.byId.get(id)
    },
    /** Puts a video first in the list. The account hears of it at the sync's next step, not at once. */
    add: (video: Omit<Watched, 'updatedAt'>) => {
      const history = latest()
      save({ ...history, ...withFirst(history, video) })
    },
    /** Keeps where a video was left, on the account at once. One that was removed while it played stays away. */
    leave: (id: string, seconds: number) => {
      const history = latest()
      const video = history.videos.find(one => one.id === id)
      if (video) edit(withFirst(history, { ...video, seconds }))
    },
    remove: (id: string) => {
      const { videos, deleted } = latest()
      const gone = videos.find(one => one.id === id)
      if (gone) edit({ videos: videos.filter(one => one !== gone), deleted: { ...deleted, [id]: stamp(gone.updatedAt) } })
    },
    // later than the latest of them, which another device's clock may have dated ahead of this one
    clear: () => edit({ videos: [], deleted: { [ALL]: stamp(Math.max(0, ...latest().videos.map(({ updatedAt }) => updatedAt))) } }),
    /** Whether a video was removed, or the whole history cleared, at `time` or later, here or on another device. */
    removedSince: (id: string, time: number) => {
      const { deleted } = get()
      return Math.max(deleted[id] ?? -1, deleted[ALL] ?? -1) >= time
    },
    subscribe,
    persists,
    snapshot,
    settle: save,
    onEdit,
  }
}

export const watchedStore = typeof window === 'undefined'
  ? createWatchedStore()
  : createWatchedStore(browserStorage(), window)

export const useWatchedVideos = () => useKept(watchedStore, watchedStore.videos)

/** A video as FTube's own history knows it. Undefined while signed in to YouTube, whose history counts then. */
export const watchedOf = (id: string) => usesAccount() ? undefined : watchedStore.find(id)

const percentOf = ({ seconds, durationSeconds }: Watched) => seconds && durationSeconds ? 100 * seconds / durationSeconds : undefined

/** How much of a video was watched, by FTube's own history. */
export const watchedPercent = (id: string) => {
  const video = watchedOf(id)
  return video && percentOf(video)
}

/** A kept video as the History page lists it. */
export const entryOf = (video: Watched): HistoryEntry => ({
  id: video.id,
  title: video.title,
  channel: video.channel,
  thumbnail: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
  durationSeconds: video.durationSeconds,
  progressPercent: percentOf(video),
  isShort: video.isShort,
  wasLive: video.wasLive,
  watchedOn: isoDay(new Date(video.updatedAt)),
})
