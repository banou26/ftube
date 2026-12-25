import type { SavedVideo } from './store'

// as GraphQL has it, where what is missing can be null
type Described = { id: string, title?: string | null, channel?: SavedVideo['channel'] | null, durationSeconds?: number | null, isShort?: boolean | null }

/** What a playlist keeps of a video. */
export const savedOf = ({ id, title, channel, durationSeconds, isShort }: Described): SavedVideo => ({
  id,
  title: title ?? '',
  channel: channel ? { id: channel.id, name: channel.name } : undefined,
  durationSeconds: durationSeconds ?? undefined,
  isShort: isShort || undefined,
})

const shown = new Map<string, SavedVideo>()

/**
 * Keeps what a card or a video's own page shows of a video, for whoever saves it: to some visitors YouTube does not tell it
 * again. A card on a channel's page leaves out the channel, and a video's own page its length. In the worker, which answers
 * every query and hands it to the page with the videos to save.
 */
export const noteVideo = (video: Described) => {
  const before = shown.get(video.id)
  const now = savedOf({ ...video, title: video.title || before?.title })
  if (!now.title) return
  shown.set(video.id, {
    ...now,
    channel: now.channel ?? before?.channel,
    durationSeconds: now.durationSeconds ?? before?.durationSeconds,
    isShort: now.isShort ?? before?.isShort,
  })
}

export const shownVideos = (ids: readonly string[]) => ids.flatMap(id => shown.get(id) ?? [])
