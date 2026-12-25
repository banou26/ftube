import type { SourceApi, SourcePlaylist, SourceVideo } from '../sources/types'
import type { PlaylistStore, SavedVideo } from './store'

import { inTime, ownLanguage } from '../engine/accept-language'
import { usesOwnPlaylists } from '../engine/signed-in'
import { watchedStore } from '../history/watched'
import { WATCH_LATER_ID } from '../player/watch-later'
import { cardOf, headerOf } from './page'
import { isOwnPlaylist, playlistStore } from './store'

/**
 * The playlist calls of the source, answered by FTube's own playlists where the playlist is one of them, and by
 * `youtube` otherwise. The library lists FTube's own while nobody is signed in to YouTube. What is in one of them is read
 * from the store (./page).
 */
export const ownPlaylists = (youtube: SourceApi, store: PlaylistStore = playlistStore) => {
  const listOf = (id: string) => {
    const list = store.find(id)
    if (!list) throw new Error('The playlist does not exist.')
    return list
  }
  const playlistOf = (id: string): SourcePlaylist => headerOf(listOf(id))
  // the videos of YouTube's playlists read so far: a hundred of them copied at once would be a hundred requests
  const read = new Map<string, SourceVideo>()
  const videoOf = async (id: string): Promise<SavedVideo> => {
    const video = watchedStore.find(id) ?? store.video(id) ?? read.get(id) ?? await youtube.video(id)
    if (!video?.title) throw new Error('youtube: the video is unavailable')
    const { title, channel, durationSeconds, isShort } = video
    return { id, title, channel: channel && { id: channel.id, name: channel.name }, durationSeconds, isShort: isShort || undefined }
  }
  const videosOf = async (ids: readonly string[] = []) => {
    const own = ownLanguage() ? inTime(youtube.videoTitles(ids).catch(() => [])) : undefined
    const videos = await Promise.all(ids.map(videoOf))
    const titles = new Map((await own)?.map(({ id, title }) => [id, title]))
    return videos.map(video => ({ ...video, title: titles.get(video.id) ?? video.title }))
  }
  const add = (id: string, videos: readonly SavedVideo[]) => {
    listOf(id)
    const addedSetVideoId = store.add(id, videos).at(-1)
    return { ...playlistOf(id), addedSetVideoId }
  }

  return {
    playlists: async cursor => usesOwnPlaylists()
      ? { items: [WATCH_LATER_ID, ...store.all().map(({ id }) => id)].map(playlistOf) }
      : youtube.playlists(cursor),
    playlist: async (id, cursor) => {
      const page = await youtube.playlist(id, cursor)
      for (const { video } of page.items) read.set(video.id, video)
      return page
    },
    watch: async (id, playlistId, playlistIndex) => {
      if (!playlistId || !isOwnPlaylist(playlistId)) return youtube.watch(id, playlistId, playlistIndex)
      const meta = await youtube.watch(id)
      const list = store.find(playlistId)
      if (!meta || !list) return meta
      const items = list.videos.map(cardOf)
      let currentIndex = items.findIndex(video => video.id === id)
      if (currentIndex === -1) {
        // what plays has left the playlist: the next one is still the one that came behind it
        currentIndex = Math.min(playlistIndex ?? 0, items.length)
        items.splice(currentIndex, 0, cardOf({ id, title: meta.title ?? '', channel: meta.channel }))
      }
      return { ...meta, playlist: { id: playlistId, title: list.title, items, currentIndex } }
    },
    addToPlaylist: async (id, videoIds) => isOwnPlaylist(id) ? add(id, await videosOf(videoIds)) : youtube.addToPlaylist(id, videoIds),
    removeFromPlaylist: async (id, setVideoIds) => {
      if (!isOwnPlaylist(id)) return youtube.removeFromPlaylist(id, setVideoIds)
      store.take(id, setVideoIds)
      return playlistOf(id)
    },
    movePlaylistItem: async (id, setVideoId, afterSetVideoId) => {
      if (!isOwnPlaylist(id)) return youtube.movePlaylistItem(id, setVideoId, afterSetVideoId)
      store.move(id, setVideoId, afterSetVideoId)
      return playlistOf(id)
    },
    createPlaylist: async (title, videoIds, privacy, description) => {
      if (!usesOwnPlaylists()) return youtube.createPlaylist(title, videoIds, privacy, description)
      return playlistOf(store.create(title, await videosOf(videoIds), description))
    },
    deletePlaylist: async (id) => {
      if (!isOwnPlaylist(id)) return youtube.deletePlaylist(id)
      store.remove(id)
      return id
    },
    renamePlaylist: async (id, title) => {
      if (!isOwnPlaylist(id)) return youtube.renamePlaylist(id, title)
      store.change(id, { title })
      return playlistOf(id)
    },
    setPlaylistDescription: async (id, description) => {
      if (!isOwnPlaylist(id)) return youtube.setPlaylistDescription(id, description)
      store.change(id, { description })
      return playlistOf(id)
    },
  } satisfies Partial<SourceApi>
}
