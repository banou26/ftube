import { browserStorage, createKept, isCount, isText, useKept } from '../account/kept'

/** A video kept on this device to be watched in FTube without a connection. `./files` has the rest of it. */
export type KeptVideo = {
  id: string
  title: string
  channelName?: string
  /** "720p", and nothing for a video kept with its sound alone. */
  quality?: string
  bytes: number
  keptAt: number
}

export const KEPT_KEY = 'yt-client:kept'

const coerce = (value: unknown): KeptVideo[] => {
  const { id, title, channelName, quality, bytes, keptAt } = (value ?? {}) as Record<string, unknown>
  if (!isText(id) || !isText(title) || !isCount(bytes) || !isCount(keptAt)) return []
  return [{ id, title, ...(isText(channelName) ? { channelName } : {}), ...(isText(quality) ? { quality } : {}), bytes, keptAt }]
}

/**
 * The list of the videos kept, the latest first. It says at once whether a video is one of them, which the files, that
 * are the truth of it, only do after a while.
 */
export const createKeptVideos = (storage?: Storage, events?: EventTarget) => {
  const { get, latest, save, subscribe } = createKept<{ videos: KeptVideo[] }>({
    keys: [KEPT_KEY],
    read: ([stored]) => ({ videos: Array.isArray(stored) ? stored.flatMap(coerce) : [] }),
    write: ({ videos }) => [videos],
  }, storage, events)
  const without = (id: string) => latest().videos.filter(video => video.id !== id)

  return {
    all: () => get().videos,
    find: (id: string) => get().videos.find(video => video.id === id),
    add: (video: KeptVideo) => save({ videos: [video, ...without(video.id)].sort((a, b) => b.keptAt - a.keptAt) }),
    remove: (id: string) => save({ videos: without(id) }),
    subscribe,
  }
}

export const keptVideos = typeof window === 'undefined' ? createKeptVideos() : createKeptVideos(browserStorage(), window)

export const useKeptVideos = () => useKept(keptVideos, keptVideos.all)
