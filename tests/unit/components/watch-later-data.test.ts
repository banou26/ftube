import type { Client } from 'urql'

import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { watchLaterStore, watchLaterViewer } from '../../../src/components/watch-later-data'
import { OWN_VIEWER } from '../../../src/player/playlist-data'
import { noteWatchLaterEdit } from '../../../src/player/watch-later'
import { playlistStore } from '../../../src/playlists/store'

const hooks = vi.hoisted(() => ({
  enabled: false,
  undo: undefined as (() => Promise<void>) | undefined,
  toast: vi.fn(),
}))
vi.mock('../../../src/settings', () => ({ getSettings: () => ({ removeWatchedLater: hooks.enabled }) }))
vi.mock('../../../src/components/ui/toast', () => ({ showToast: hooks.toast }))
vi.mock('../../../src/undo', () => ({
  showUndoableToast: (_message: string, action: { undo: () => Promise<void> }) => { hooks.undo = action.undo },
}))

const row = (videoId: string, slot = 'slot-' + videoId) => ({ setVideoId: slot, video: { id: videoId } })
const viewer = (handle: string) => ({ signedIn: true, handle, accounts: [] })
type Document = { definitions: [{ name: { value: string } }] }

const synthetic = (items: ReturnType<typeof row>[] = []) => {
  const state = {
    items, viewer: viewer('@a'), reads: 0, offline: false, failWrite: false,
    hold: undefined as Promise<void> | undefined,
    writes: [] as { name: string, variables: Record<string, string | string[]> }[],
  }
  const client = {
    query: (document: Document, variables: { cursor?: string }) => ({
      toPromise: async () => {
        if (document.definitions[0].name.value === 'Session') return { data: { session: state.viewer } }
        state.reads++
        const { items } = state
        if (state.hold) await state.hold
        if (state.offline) return { error: new Error('offline') }
        const offset = Number(variables.cursor ?? 0)
        const rows = items.slice(offset, offset + 100)
        return {
          data: {
            playlist: {
              playlist: { id: 'WL', isEditable: true, canReorder: true, videoCountText: `${items.length} videos` },
              items: rows.map((entry, i) => ({ ...entry, index: 1 + offset + i })),
              cursor: offset + rows.length < items.length ? String(offset + rows.length) : undefined,
            },
          },
        }
      },
    }),
    mutation: (document: Document, variables: Record<string, string | string[]>) => ({
      toPromise: async () => {
        const name = document.definitions[0].name.value
        state.writes.push({ name, variables })
        expect(variables.playlistId).toBe('WL')
        if (state.failWrite) return { error: new Error('offline') }
        noteWatchLaterEdit('WL')
        if (name === 'RestoreToPlaylist') {
          state.items.push(row(variables.videoIds![0]!, 'new'))
          return { data: { addToPlaylist: { id: 'WL', addedSetVideoId: 'new' } } }
        }
        if (name === 'RemoveFromPlaylist') {
          state.items = state.items.filter(item => !variables.setVideoIds!.includes(item.setVideoId))
          return { data: { removeFromPlaylist: { id: 'WL' } } }
        }
        return { data: { movePlaylistItem: { id: 'WL' } } }
      },
    }),
  } as unknown as Client
  const store = watchLaterStore(client, watchLaterViewer(state.viewer))!
  return { client, state, store }
}

beforeEach(() => {
  hooks.enabled = false
  hooks.undo = undefined
  hooks.toast.mockClear()
})

describe('Watch later account state', () => {
  it('shares a 5000-entry index between videos until a mutation to that playlist', async () => {
    const { client, store, state } = synthetic(Array.from({ length: 5000 }, (_, i) => row(String(i))))
    await store.refresh(false)
    expect(state.reads).toBe(50)
    expect(store.get().list?.entries.at(-1)?.videoId).toBe('4999')
    noteWatchLaterEdit('other')
    await watchLaterStore(client, watchLaterViewer(state.viewer))!.refresh(false)
    expect(state.reads).toBe(50)
    noteWatchLaterEdit('WL')
    state.items = []
    await store.refresh(false)
    expect(state.reads).toBe(51)
    expect(store.get().list?.entries).toEqual([])
  })

  it('deduplicates slow clicks and undoes an add by its returned slot only', async () => {
    const { store, state } = synthetic()
    await store.refresh()
    let release!: () => void
    state.hold = new Promise<void>(resolve => { release = resolve })
    const saving = store.toggle('video')
    await store.toggle('video')
    expect(store.get().busy).toBe(true)
    release()
    await saving
    expect(state.writes).toHaveLength(1)
    expect(store.get().list?.entries).toEqual([{ videoId: 'video', slot: 'new' }])
    state.items.push(row('video', 'another'))
    await hooks.undo!()
    expect(state.items).toEqual([row('video', 'another')])
  })

  it('reads once more after a change that came while it was reading', async () => {
    const { store, state } = synthetic([row('video')])
    let release!: () => void
    state.hold = new Promise<void>(resolve => { release = resolve })
    const reading = store.refresh()
    state.items = []
    await store.refresh()
    release()
    await reading
    await vi.waitFor(() => expect(store.get()).toMatchObject({ list: { entries: [] } }))
    expect(state.reads).toBe(2)
  })

  it('reads again after an edit from elsewhere in between, and does not ask for a retry', async () => {
    const { store, state } = synthetic([row('video')])
    let release!: () => void
    state.hold = new Promise<void>(resolve => { release = resolve })
    const reading = store.refresh()
    noteWatchLaterEdit('WL')
    release()
    await reading
    await vi.waitFor(() => expect(store.get()).toEqual({ list: expect.objectContaining({ entries: [expect.objectContaining({ videoId: 'video' })] }) }))
    expect(state.reads).toBe(2)
  })

  it('keeps FTube’s own without a word from YouTube', async () => {
    const query = vi.fn()
    const mutation = (_document: Document, { videoIds, setVideoIds }: { videoIds?: string[], setVideoIds?: string[] }) => ({
      toPromise: async () => {
        if (setVideoIds) playlistStore.take('WL', setVideoIds)
        const addedSetVideoId = videoIds && playlistStore.add('WL', videoIds.map(id => ({ id, title: id })))[0]
        return { data: { addToPlaylist: { id: 'WL', addedSetVideoId }, removeFromPlaylist: { id: 'WL' } } }
      },
    })
    const store = watchLaterStore({ query, mutation } as unknown as Client, OWN_VIEWER)!
    const saved = () => store.get().list?.entries.map(({ videoId }) => videoId)
    await store.refresh()
    await store.toggle('a')
    expect(saved()).toEqual(['a'])
    await hooks.undo!()
    expect(saved()).toEqual([])
    await store.toggle('b')
    await store.toggle('b')
    expect(saved()).toEqual([])
    // in another tab, while no button was there to hear of it
    playlistStore.add('WL', [{ id: 'c', title: 'c' }])
    await store.refresh(false)
    expect(saved()).toEqual(['c'])
    expect(query).not.toHaveBeenCalled()
  })

  it('removes only the requested slot, then restores its position where supported', async () => {
    const { store, state } = synthetic([row('video', 'first'), row('video', 'second'), row('tail')])
    await store.refresh()
    await store.toggle('video', 2)
    expect(state.writes[0]?.variables.setVideoIds).toEqual(['second'])
    await hooks.undo!()
    expect(state.writes.map(write => write.name)).toEqual(['RemoveFromPlaylist', 'RestoreToPlaylist', 'MovePlaylistItem'])
    expect(state.writes.at(-1)?.variables).toEqual({ playlistId: 'WL', setVideoId: 'new', afterSetVideoId: 'first' })
  })

  it('rechecks the auto-removal preference and ignores replaced slots or new saves from another tab', async () => {
    const { store, state } = synthetic([row('video')])
    await store.refresh()
    await store.toggle('video', undefined, true)
    expect(state.writes).toEqual([])
    hooks.enabled = true
    state.items = [row('video', 'newer')]
    await store.toggle('video', undefined, true)
    expect(state.writes).toEqual([])
    await store.toggle('video', undefined, true)
    expect(state.writes).toHaveLength(1)
    state.items.push(row('video', 'different'))
    await store.toggle('video')
    expect(state.writes).toHaveLength(1)
  })

  it('rejects stale account actions including a delayed confirmation or Undo', async () => {
    const { client, store, state } = synthetic([row('video')])
    await store.refresh()
    state.viewer = viewer('@b')
    await store.toggle('video')
    expect(state.writes).toEqual([])
    const changed = watchLaterStore(client, watchLaterViewer(state.viewer))!
    await changed.refresh()
    await changed.toggle('video')
    expect(state.writes).toHaveLength(1)
    watchLaterStore(client, undefined)
    await expect(hooks.undo!()).rejects.toThrow('Account changed')
    expect(state.writes).toHaveLength(1)
  })

  it('preserves the last known state on failure and recovers by reading without replaying a write', async () => {
    const { store, state } = synthetic([row('video')])
    state.offline = true
    await store.refresh()
    await store.toggle('video')
    expect(store.get().failed).toBe(true)
    expect(state.writes).toEqual([])
    state.offline = false
    await store.refresh()
    state.failWrite = true
    await store.toggle('video')
    expect(store.get().failed).toBe(true)
    expect(store.get().list?.entries[0]?.slot).toBe('slot-video')
    expect(hooks.undo).toBeUndefined()
    state.failWrite = false
    await store.refresh()
    expect(store.get().failed).toBeFalsy()
    expect(state.writes).toHaveLength(1)
  })

  it('notifies only manual refresh failures while keeping background and default refreshes silent', async () => {
    const { store, state } = synthetic([row('video')])
    state.offline = true
    await store.refresh(false)
    expect(hooks.toast).not.toHaveBeenCalled()
    await store.refresh()
    expect(hooks.toast).not.toHaveBeenCalled()
    await store.refresh(true, true)
    expect(hooks.toast).toHaveBeenCalledExactlyOnceWith('Could not check Watch later')
  })
})
