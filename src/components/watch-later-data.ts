import type { Client } from 'urql'
import type { WatchLaterList } from '../player/watch-later'

import { gql } from '../generated'
import {
  MovePlaylistItemDocument,
  RemoveFromPlaylistDocument,
  RestoreToPlaylistDocument,
  SessionDocument,
} from '../generated/graphql'
import { OWN_VIEWER, playlistViewer as watchLaterViewer } from '../player/playlist-data'
import { readWatchLater, WATCH_LATER_ID, watchLaterAuthScope, watchLaterMembership, watchLaterRevision } from '../player/watch-later'
import { fullLine, playlistStore } from '../playlists/store'
import { getSettings } from '../settings'
import { showUndoableToast } from '../undo'
import { showToast } from './ui/toast'

const WATCH_LATER_ENTRIES = gql(`
  query WatchLaterEntries($cursor: String) {
    playlist(id: "WL", cursor: $cursor) {
      playlist { id isEditable canReorder videoCountText }
      items { setVideoId index video { id } }
      cursor
    }
  }
`)

export { watchLaterViewer }

type Snapshot = { list?: WatchLaterList, busy?: boolean, failed?: boolean }
type Store = ReturnType<typeof createStore>
const stores = new WeakMap<Client, Store>()
const SNAPSHOT_MS = 2 * 60_000

const createStore = (client: Client, viewer: string) => {
  const scope = watchLaterAuthScope()
  const listeners = new Set<(state: Snapshot) => void>()
  let state: Snapshot = {}
  let expires = 0
  let revision = watchLaterRevision
  // what it was busy with may be older than what the one who asked meanwhile knows of
  let again = false
  const current = (): boolean => stores.get(client) === store && watchLaterAuthScope() === scope
  const publish = (next: Snapshot) => {
    state = next
    if (!next.busy && !next.failed && next.list) {
      expires = Date.now() + SNAPSHOT_MS
      revision = watchLaterRevision
    }
    if (current()) for (const listener of listeners) listener(next)
    if (next.busy || !again) return
    again = false
    void refresh()
  }
  const assertCurrent = () => {
    if (!current()) throw new Error('Account changed')
  }
  const verifyViewer = async () => {
    assertCurrent()
    if (viewer === OWN_VIEWER) return
    const response = await client.query(SessionDocument, {}, { requestPolicy: 'network-only' }).toPromise()
    assertCurrent()
    if (response.error || !response.data || watchLaterViewer(response.data.session) !== viewer) {
      throw new Error('Could not verify Watch later account')
    }
  }
  const read = async (): Promise<WatchLaterList> => {
    if (viewer === OWN_VIEWER) {
      const { videos } = playlistStore.find(WATCH_LATER_ID)!
      return { entries: videos.map(({ id }, index) => ({ videoId: id, slot: id, index: index + 1 })), editable: true, canReorder: true }
    }
    const started = watchLaterRevision
    return readWatchLater(async cursor => {
      assertCurrent()
      const result = await client.query(WATCH_LATER_ENTRIES, { cursor }, { requestPolicy: 'network-only' }).toPromise()
      assertCurrent()
      if (started !== watchLaterRevision || result.error || !result.data) throw new Error('Could not check Watch later')
      return result.data.playlist
    })
  }
  const refresh = async (force = true, notify = false) => {
    if (state.busy) again ||= force
    if (state.busy || !current()) return
    // FTube's own takes no request, and another tab can have changed it
    if (!force && viewer !== OWN_VIEWER && state.list && !state.failed && revision === watchLaterRevision && Date.now() < expires) return
    publish({ list: state.list, busy: true })
    const started = watchLaterRevision
    try {
      publish({ list: await read() })
    } catch {
      // an edit from elsewhere came in between, and what it left is there to read
      again ||= started !== watchLaterRevision
      publish({ list: state.list, failed: true })
      if (notify && current()) showToast('Could not check Watch later')
    }
  }
  const add = async (videoId: string) => {
    assertCurrent()
    const result = await client.mutation(RestoreToPlaylistDocument, {
      playlistId: WATCH_LATER_ID, videoIds: [videoId],
    }).toPromise()
    assertCurrent()
    if (result.error || result.data?.addToPlaylist.id !== WATCH_LATER_ID) throw result.error ?? new Error('Could not add reminder')
    return result.data.addToPlaylist.addedSetVideoId ?? undefined
  }
  const remove = async (slot: string) => {
    assertCurrent()
    const result = await client.mutation(RemoveFromPlaylistDocument, {
      playlistId: WATCH_LATER_ID, setVideoIds: [slot],
    }).toPromise()
    assertCurrent()
    if (result.error || result.data?.removeFromPlaylist.id !== WATCH_LATER_ID) throw new Error('Could not remove reminder')
  }
  const undo = async (restore: (list: WatchLaterList) => Promise<void>) => {
    if (state.busy) throw new Error('Watch later busy')
    assertCurrent()
    publish({ ...state, busy: true })
    try {
      const list = await read()
      await verifyViewer()
      if (!list.editable) throw new Error('Watch later unavailable')
      await restore(list)
      publish({ list: await read() })
    } catch (error) {
      publish({ list: state.list, failed: true })
      throw error
    }
  }
  const toggle = async (videoId: string, index?: number, automatic = false) => {
    if (state.busy || state.failed || !state.list || !current()) return
    const before = watchLaterMembership(state.list, videoId, index)
    if (automatic && !before.automatic) return
    if (before.saved && !before.slot) return refresh()
    publish({ list: state.list, busy: true })
    try {
      // A different tab can add the reminder or replace its slot between render and click.
      const list = await read()
      const found = watchLaterMembership(list, videoId, index)
      if (!list.editable || found.saved !== before.saved || found.slot !== before.slot) {
        publish({ list })
        return
      }
      await verifyViewer()
      if (automatic && (!getSettings().removeWatchedLater || !found.automatic)) {
        publish({ list })
        return
      }
      if (!found.saved) {
        const slot = await add(videoId)
        if (slot) {
          publish({ list: { ...list, entries: [...list.entries, { videoId, slot }] } })
          showUndoableToast('Saved to Watch later', {
            label: 'Save to Watch later',
            undo: () => undo(async latest => {
              if (!latest.entries.some(item => item.videoId === videoId && item.slot === slot)) throw new Error('Reminder changed')
              await remove(slot)
            }),
          })
        } else {
          publish({ list: await read() })
          showToast('Saved to Watch later')
        }
      } else if (found.slot) {
        await remove(found.slot)
        const remaining = list.entries.filter(entry => entry.slot !== found.slot)
        publish({ list: { ...list, entries: remaining } })
        showUndoableToast('Removed from Watch later', {
          label: 'Remove from Watch later',
          undo: () => undo(async latest => {
            const existing = latest.entries.filter(entry => entry.videoId === videoId)
            if (existing.some(item => !item.slot || !remaining.some(row => row.slot === item.slot))) throw new Error('Reminder changed')
            const restored = await add(videoId)
            if (!restored || !found.reorder || !latest.canReorder) return
            if (found.previous && !latest.entries.some(entry => entry.slot === found.previous)) return
            const moved = await client.mutation(MovePlaylistItemDocument, {
              playlistId: WATCH_LATER_ID, setVideoId: restored, afterSetVideoId: found.previous,
            }).toPromise()
            if (moved.error && current()) showToast('Restored at the end of Watch later')
          }),
          undoneMessage: 'Restored to Watch later',
        })
      }
    } catch (error) {
      const full = fullLine(error)
      publish({ list: state.list, failed: !full })
      if (!current()) return
      if (full) showToast(full)
      else showToast('Could not update Watch later', { label: 'Refresh', onAction: () => void refresh(true, true) })
    }
  }

  const store = {
    viewer, current, refresh, toggle,
    get: () => state,
    subscribe: (listener: (next: Snapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return store
}

/** Keep pending writes and Undo scoped to this urql client and the selected account only. */
export const watchLaterStore = (client: Client, viewer: string | undefined) => {
  if (viewer === undefined) {
    stores.delete(client)
    return undefined
  }
  const previous = stores.get(client)
  if (previous?.viewer === viewer && previous.current()) return previous
  const next = createStore(client, viewer)
  stores.set(client, next)
  return next
}
