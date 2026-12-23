import type { Client } from 'urql'
import type { PlaylistViewQuery } from '../generated/graphql'
import type { PlaylistEditor } from './playlist-bulk'

import {
  MovePlaylistItemDocument, PlaylistViewDocument, RemoveFromPlaylistDocument, RestoreToPlaylistDocument, SessionDocument,
} from '../generated/graphql'
import { OWN_VIEWER, playlistAuthScope, playlistCount, playlistViewer } from '../player/playlist-data'
import { WATCH_LATER_ID } from '../player/watch-later'
import { itemsOf } from '../playlists/page'
import { isOwnPlaylist, playlistStore } from '../playlists/store'
import { PlaylistAccountError } from './playlist-bulk'
import { playlistRows } from './playlist-view'

/** Resolve the active channel again before a write, including an Undo that may outlive its route. */
export const verifyPlaylistViewer = async (client: Client, viewer: string, scope: string) => {
  if (playlistAuthScope() !== scope) throw new PlaylistAccountError('Account changed')
  // YouTube has no say in who keeps playlists in FTube
  if (viewer === OWN_VIEWER) return
  const result = await client.query(SessionDocument, {}, { requestPolicy: 'network-only' }).toPromise()
  if (result.error || !result.data || playlistViewer(result.data.session) !== viewer || playlistAuthScope() !== scope) {
    throw new PlaylistAccountError('Could not verify the playlist account')
  }
}

/** Never infer a missing slot from cached, truncated, repeated or failed pages. */
export const playlistEditor = (client: Client, viewer: string, scope: string): PlaylistEditor => {
  const verify = () => verifyPlaylistViewer(client, viewer, scope)
  const check = () => {
    if (scope !== playlistAuthScope()) throw new PlaylistAccountError('Account changed')
  }
  return {
    read: async id => {
      await verify()
      if (isOwnPlaylist(id)) {
        const list = playlistStore.find(id)
        if (!list) throw new Error('Could not read the playlist')
        return { rows: playlistRows([{ items: itemsOf(list) }]), editable: true, canReorder: true }
      }
      const pages: PlaylistViewQuery['playlist'][] = []
      const seen = new Set<string>()
      let cursor: string | undefined
      do {
        const result = await client.query(PlaylistViewDocument, { id, cursor }, { requestPolicy: 'network-only' }).toPromise()
        check()
        const page = result.data?.playlist
        if (result.error || page?.playlist.id !== id) throw new Error('Could not read the playlist')
        pages.push(page)
        cursor = page.cursor ?? undefined
        if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error('Incomplete playlist')
        if (cursor) seen.add(cursor)
      } while (cursor)
      const rows = playlistRows(pages)
      const playlist = pages[0]!.playlist
      const count = playlistCount(playlist.videoCountText)
      const editable = playlist.isEditable === true || (id === WATCH_LATER_ID && playlist.isEditable !== false)
      const recognized = count === 0 || playlist.isEditable === true
      if (!rows.length && !recognized) throw new Error('Incomplete playlist')
      return {
        rows,
        editable,
        canReorder: playlist.canReorder === true,
      }
    },
    add: async (playlistId, videoIds) => {
      await verify()
      const result = await client.mutation(RestoreToPlaylistDocument, { playlistId, videoIds }).toPromise()
      check()
      if (result.error || result.data?.addToPlaylist.id !== playlistId) throw result.error ?? new Error('Could not add the videos')
      return result.data.addToPlaylist.addedSetVideoId ?? undefined
    },
    remove: async (playlistId, setVideoIds) => {
      await verify()
      const result = await client.mutation(RemoveFromPlaylistDocument, { playlistId, setVideoIds }).toPromise()
      check()
      if (result.error || result.data?.removeFromPlaylist.id !== playlistId) throw new Error('Could not remove the videos')
    },
    move: async (playlistId, setVideoId, afterSetVideoId) => {
      await verify()
      const result = await client.mutation(MovePlaylistItemDocument, { playlistId, setVideoId, afterSetVideoId }).toPromise()
      check()
      if (result.error || result.data?.movePlaylistItem.id !== playlistId) throw new Error('Could not restore the position')
    },
  }
}
