import type { ChannelFeedQuery } from '../generated/graphql'

import { mergeUploads } from './uploads'

/** The newest uploads the Subscriptions page knew at the last visit, which the next one starts with. */
export const LAST_UPLOADS_KEY = 'yt-client:last-uploads'

type Upload = ChannelFeedQuery['videos'][number] & { durationSeconds?: number }

/** By channel. One that was asked and has none among the newest is there without videos. */
export type LastUploads = Record<string, { videos: Upload[] }>

const KEPT_UPLOADS = 60
// as much as a card shows at most
const DESCRIPTION_CHARS = 300

export const readLastUploads = (storage?: Storage): LastUploads => {
  try {
    const kept = Object.entries(JSON.parse(storage?.getItem(LAST_UPLOADS_KEY) ?? '{}') as LastUploads)
    return Object.fromEntries(kept.filter(([, channel]) => channel.videos.every(({ id, title }) => typeof id === 'string' && typeof title === 'string')))
  } catch {
    return {}
  }
}

const write = (storage: Storage | undefined, uploads: LastUploads) => {
  try {
    if (Object.keys(uploads).length > 0) storage?.setItem(LAST_UPLOADS_KEY, JSON.stringify(uploads))
    else storage?.removeItem(LAST_UPLOADS_KEY)
  } catch {
    // storage unavailable (private mode or quota): the next visit starts empty
  }
}

/** Keeps the newest of `uploads`. */
export const keepLastUploads = (storage: Storage | undefined, uploads: LastUploads) => {
  const newest = new Set(mergeUploads(Object.values(uploads).map(({ videos }) => videos), 'latest').slice(0, KEPT_UPLOADS))
  write(storage, Object.fromEntries(Object.entries(uploads).map(([channelId, { videos }]) => [channelId, {
    videos: videos.filter(video => newest.has(video)).map(video => ({ ...video, description: video.description?.slice(0, DESCRIPTION_CHARS) })),
  }])))
}

/** Forgets the uploads of channels no longer followed. */
export const forgetLastUploads = (storage: Storage | undefined, channelIds: readonly string[]) => {
  const kept = readLastUploads(storage)
  if (channelIds.some(id => id in kept)) write(storage, Object.fromEntries(Object.entries(kept).filter(([id]) => !channelIds.includes(id))))
}
