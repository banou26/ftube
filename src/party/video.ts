import type { QueueEntry } from '../player/queue'

const NAME_CHARS = 200

/** The id of a video in text that anybody could have written, such as a link's. */
export const videoIdOf = (raw: unknown) => typeof raw === 'string' && /^[\w-]{11}$/.test(raw) ? raw : undefined

/** A video as one member tells the others of it. */
export const encodeVideo = ({ id, title, durationSeconds, channel }: QueueEntry) => ({ id, title, durationSeconds, channel: channel?.name })

/** A video that another member told of. Undefined where it is none. */
export const decodeVideo = (raw: unknown): QueueEntry | undefined => {
  const { id: named, title, durationSeconds, channel } = (raw ?? {}) as Record<string, unknown>
  const id = videoIdOf(named)
  if (!id || typeof title !== 'string' || !title.trim()) return undefined
  return {
    id,
    title: title.slice(0, NAME_CHARS),
    // never an address of the member's choice, which every browser in the party would open
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    ...(typeof durationSeconds === 'number' && durationSeconds > 0 ? { durationSeconds } : {}),
    ...(typeof channel === 'string' && channel ? { channel: { name: channel.slice(0, NAME_CHARS) } } : {}),
  }
}
