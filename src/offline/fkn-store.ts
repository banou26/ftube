import type { AccountLink } from '../account/kept'
import type { AccountFile } from '../account/sync'

import { browserStorage, coerceLink, createKept, isCount, isText, stamp, useKept } from '../account/kept'
import { mergeById, mergeDeleted } from '../account/sync'

/** A kept video with a copy in FTube's storage on the FKN account: one object there, its files one behind the other. */
export type FknVideo = {
  /** The object's address, which only `key` opens. */
  id: string
  key: string
  videoId: string
  title: string
  channelName?: string
  /** "720p", and nothing for a video kept with its sound alone. */
  quality?: string
  bytes: number
  /** The name and the size of each file, in the object's order. */
  files: [string, number][]
  updatedAt: number
}

type FknVideos = AccountLink & { videos: FknVideo[] }

export const FKN_VIDEOS_KEY = 'yt-client:kept-fkn'

const coerceVideo = (value: unknown): FknVideo[] => {
  const { id, key, videoId, title, channelName, quality, bytes, files, updatedAt } = (value ?? {}) as Record<string, unknown>
  if (!isText(id) || !isText(key) || !isText(videoId) || !isText(title) || !isCount(bytes) || !isCount(updatedAt)) return []
  if (!Array.isArray(files) || !files.every((file): file is [string, number] => Array.isArray(file) && isText(file[0]) && isCount(file[1]))) return []
  return [{ id, key, videoId, title, ...(isText(channelName) ? { channelName } : {}), ...(isText(quality) ? { quality } : {}), bytes, files, updatedAt }]
}

const coerce = (value: unknown): Omit<FknVideos, 'file' | 'account'> => {
  const { videos } = (value ?? {}) as Record<string, unknown>
  return { videos: Array.isArray(videos) ? videos.flatMap(coerceVideo) : [], deleted: coerceLink(value).deleted }
}

/** The account's list of them, without which nothing opens the copies. */
export const FKN_VIDEOS_FILE: AccountFile<Omit<FknVideos, 'file' | 'account'>> = {
  path: 'kept/v1/videos.json',
  none: { videos: [], deleted: {} },
  parse: coerce,
  merge: (theirs, ours) => {
    const deleted = mergeDeleted(theirs.deleted, ours.deleted)
    return { videos: mergeById(theirs.videos, ours.videos, deleted), deleted }
  },
}

export const createFknVideos = (storage?: Storage, events?: EventTarget) => {
  const { get, latest, save, edit, onEdit, subscribe, persists, snapshot } = createKept<FknVideos>({
    keys: [FKN_VIDEOS_KEY],
    read: ([stored]) => ({ ...coerceLink(stored), ...coerce(stored) }),
    write: videos => [videos],
  }, storage, events)

  return {
    /** The latest first. */
    all: () => get().videos.toSorted((a, b) => b.updatedAt - a.updatedAt),
    add: (video: Omit<FknVideo, 'updatedAt'>) => edit({ videos: [...latest().videos, { ...video, updatedAt: stamp() }] }),
    remove: (id: string) => {
      const { videos, deleted } = latest()
      const gone = videos.find(video => video.id === id)
      if (gone) edit({ videos: videos.filter(video => video !== gone), deleted: { ...deleted, [id]: stamp(gone.updatedAt) } })
    },
    subscribe,
    persists,
    snapshot,
    settle: save,
    onEdit,
  }
}

export const fknVideos = typeof window === 'undefined' ? createFknVideos() : createFknVideos(browserStorage(), window)

export const useFknVideos = () => useKept(fknVideos, fknVideos.all)
