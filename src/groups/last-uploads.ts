import type { ChannelFeedQuery } from '../generated/graphql'

import { mergeUploads } from './uploads'

/** The newest uploads that Subscriptions and Home knew at the last visit, which the next one starts with. */
export const LAST_UPLOADS_KEYS = { subscriptions: 'yt-client:last-uploads', home: 'yt-client:home-uploads' }

export type UploadsPage = keyof typeof LAST_UPLOADS_KEYS

export type Upload = ChannelFeedQuery['videos'][number] & { durationSeconds?: number, isShort?: boolean | null, isStream?: boolean }

/** By channel. One that was asked and has none among the newest is there without videos. */
export type LastUploads = Record<string, { videos: Upload[] }>

const KEPT_UPLOADS = 60
// as much as a card shows at most
const DESCRIPTION_CHARS = 300

export const readLastUploads = (storage: Storage | undefined, page: UploadsPage): LastUploads => {
  try {
    const kept = Object.entries(JSON.parse(storage?.getItem(LAST_UPLOADS_KEYS[page]) ?? '{}') as LastUploads)
    return Object.fromEntries(kept.filter(([, channel]) => channel.videos.every(({ id, title }) => typeof id === 'string' && typeof title === 'string')))
  } catch {
    return {}
  }
}

const write = (storage: Storage | undefined, page: UploadsPage, uploads: LastUploads) => {
  try {
    if (Object.keys(uploads).length > 0) storage?.setItem(LAST_UPLOADS_KEYS[page], JSON.stringify(uploads))
    else storage?.removeItem(LAST_UPLOADS_KEYS[page])
  } catch {
    // storage unavailable (private mode or quota): the next visit starts empty
  }
}

/** Keeps the newest uploads of `lists`, as many from each. */
export const keepLastUploads = (storage: Storage | undefined, page: UploadsPage, lists: readonly LastUploads[]) => {
  const newest = new Set(lists.flatMap(uploads =>
    mergeUploads(Object.values(uploads).map(({ videos }) => videos), 'latest').slice(0, KEPT_UPLOADS / lists.length).map(({ id }) => id)))
  write(storage, page, Object.fromEntries(lists.flatMap(uploads => Object.entries(uploads)).map(([channelId, { videos }]) => [channelId, {
    videos: videos.filter(({ id }) => newest.has(id)).map(video => ({ ...video, description: video.description?.slice(0, DESCRIPTION_CHARS) })),
  }])))
}

/** Forgets the uploads of channels that are gone from what the page shows. */
export const forgetLastUploads = (storage: Storage | undefined, page: UploadsPage, channelIds: readonly string[]) => {
  const kept = readLastUploads(storage, page)
  if (channelIds.some(id => id in kept)) write(storage, page, Object.fromEntries(Object.entries(kept).filter(([id]) => !channelIds.includes(id))))
}
