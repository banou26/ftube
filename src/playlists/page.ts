import type { SourcePlaylist, SourceVideo } from '../sources/types'
import type { PlaylistStore, SavedVideo } from './store'

import { useEffect, useMemo, useState } from 'preact/hooks'

import { WATCH_LATER_ID } from '../player/watch-later'
import { playlistStore } from './store'

type Found = NonNullable<ReturnType<PlaylistStore['find']>>

const countText = (count: number) => count === 0 ? 'No videos' : count === 1 ? '1 video' : `${count} videos`

const thumbnailOf = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`

export const cardOf = ({ id, title, channel, durationSeconds, isShort }: SavedVideo): SourceVideo =>
  ({ id, title, channel, durationSeconds, isShort, thumbnail: thumbnailOf(id), badges: [] })

export const headerOf = ({ id, title, description, videos }: Found): SourcePlaylist => ({
  id, title, description,
  thumbnail: videos[0] && thumbnailOf(videos[0].id),
  videoCountText: countText(videos.length),
  isEditable: true,
  canDelete: id !== WATCH_LATER_ID,
  canReorder: true,
})

/** Its videos as rows. It has a video once, so the video names its slot. */
export const itemsOf = ({ videos }: Found) =>
  videos.map((video, index) => ({ video: cardOf(video), setVideoId: video.id, index: index + 1 }))

/**
 * One of FTube's own playlists, as it is after its last change. Its screens read it here and not through the cache of
 * what YouTube answers: a video in there would lose what only YouTube knows of it, such as its views.
 */
export const useOwnPlaylist = (id: string | undefined) => {
  const find = () => id === undefined ? undefined : playlistStore.find(id)
  const [list, setList] = useState(find)
  useEffect(() => {
    setList(find)
    return id === undefined ? undefined : playlistStore.subscribe(() => setList(find))
  }, [id])
  return useMemo(() => list && { playlist: headerOf(list), items: itemsOf(list) }, [list])
}
