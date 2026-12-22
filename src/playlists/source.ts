import type { SourceApi, SourcePlaylist, SourceVideo } from '../sources/types'
import type { PlaylistStore, SavedVideo } from './store'

import { usesAccount } from '../engine/signed-in'
import { watchedStore } from '../history/watched'
import { WATCH_LATER_ID } from '../player/watch-later'
import { PLAYLIST_UNAVAILABLE } from '../sources/types'
import { isOwnPlaylist, playlistStore } from './store'

const PAGE_SIZE = 100

const countText = (count: number) => count === 0 ? 'No videos' : count === 1 ? '1 video' : `${count} videos`

const thumbnailOf = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`

const cardOf = ({ id, title, channel, durationSeconds, isShort }: SavedVideo): SourceVideo =>
  ({ id, title, channel, durationSeconds, isShort, thumbnail: thumbnailOf(id), badges: [] })

/**
 * The playlist calls of the source, answered by FTube's own playlists where the playlist is one of them, and by
 * `youtube` otherwise. The library lists FTube's own while nobody is signed in to YouTube.
 */
export const ownPlaylists = (youtube: SourceApi, store: PlaylistStore = playlistStore) => {
  const listOf = (id: string) => {
    const list = store.find(id)
    if (!list) throw new Error(`${PLAYLIST_UNAVAILABLE}The playlist does not exist.`)
    return list
  }
  const headerOf = (id: string): SourcePlaylist => {
    const { title, description, videos } = listOf(id)
    return {
      id, title, description,
      thumbnail: videos[0] && thumbnailOf(videos[0].id),
      videoCountText: countText(videos.length),
      isEditable: true,
      canDelete: id !== WATCH_LATER_ID,
      canReorder: true,
    }
  }
  // the videos of YouTube's playlists read so far: a hundred of them copied at once would be a hundred requests
  const read = new Map<string, SourceVideo>()
  const videoOf = async (id: string): Promise<SavedVideo> => {
    const video = watchedStore.find(id) ?? store.video(id) ?? read.get(id) ?? await youtube.video(id)
    if (!video?.title) throw new Error('youtube: the video is unavailable')
    const { title, channel, durationSeconds, isShort } = video
    return { id, title, channel: channel && { id: channel.id, name: channel.name }, durationSeconds, isShort: isShort || undefined }
  }
  const videosOf = (ids: readonly string[] = []) => Promise.all(ids.map(videoOf))
  const add = (id: string, videos: readonly SavedVideo[]) => {
    listOf(id)
    store.add(id, videos)
    return { ...headerOf(id), addedSetVideoId: videos.at(-1)?.id }
  }

  return {
    playlists: async cursor => usesAccount()
      ? youtube.playlists(cursor)
      : { items: [WATCH_LATER_ID, ...store.all().map(({ id }) => id)].map(headerOf) },
    playlist: async (id, cursor) => {
      if (!isOwnPlaylist(id)) {
        const page = await youtube.playlist(id, cursor)
        for (const { video } of page.items) read.set(video.id, video)
        return page
      }
      const start = Number(cursor ?? 0)
      const { videos } = listOf(id)
      return {
        playlist: headerOf(id),
        // a playlist has a video once, so the video names its slot
        items: videos.slice(start, start + PAGE_SIZE).map((video, index) =>
          ({ video: cardOf(video), setVideoId: video.id, index: start + index + 1 })),
        cursor: start + PAGE_SIZE < videos.length ? String(start + PAGE_SIZE) : undefined,
      }
    },
    watch: async (id, playlistId, playlistIndex) => {
      if (!playlistId || !isOwnPlaylist(playlistId)) return youtube.watch(id, playlistId, playlistIndex)
      const meta = await youtube.watch(id)
      const list = store.find(playlistId)
      if (!meta || !list) return meta
      const index = list.videos.findIndex(video => video.id === id)
      return {
        ...meta,
        playlist: { id: playlistId, title: list.title, items: list.videos.map(cardOf), currentIndex: index === -1 ? playlistIndex : index },
      }
    },
    addToPlaylist: async (id, videoIds) => isOwnPlaylist(id) ? add(id, await videosOf(videoIds)) : youtube.addToPlaylist(id, videoIds),
    removeFromPlaylist: async (id, setVideoIds) => {
      if (!isOwnPlaylist(id)) return youtube.removeFromPlaylist(id, setVideoIds)
      store.take(id, setVideoIds)
      return headerOf(id)
    },
    movePlaylistItem: async (id, setVideoId, afterSetVideoId) => {
      if (!isOwnPlaylist(id)) return youtube.movePlaylistItem(id, setVideoId, afterSetVideoId)
      store.move(id, setVideoId, afterSetVideoId)
      return headerOf(id)
    },
    createPlaylist: async (title, videoIds, privacy, description) => {
      if (usesAccount()) return youtube.createPlaylist(title, videoIds, privacy, description)
      const videos = await videosOf(videoIds)
      return add(store.create(title, description), videos)
    },
    deletePlaylist: async (id) => {
      if (!isOwnPlaylist(id)) return youtube.deletePlaylist(id)
      store.remove(id)
      return id
    },
    renamePlaylist: async (id, title) => {
      if (!isOwnPlaylist(id)) return youtube.renamePlaylist(id, title)
      store.change(id, { title })
      return headerOf(id)
    },
    setPlaylistDescription: async (id, description) => {
      if (!isOwnPlaylist(id)) return youtube.setPlaylistDescription(id, description)
      store.change(id, { description })
      return headerOf(id)
    },
  } satisfies Partial<SourceApi>
}
