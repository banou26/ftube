import type { PlaylistEditor } from '../../../src/routes/playlist-bulk'
import type { PlaylistRow } from '../../../src/routes/playlist-view'

import { describe, expect, it, vi } from 'vite-plus/test'

import { itemsOf } from '../../../src/playlists/page'
import { playlistStore } from '../../../src/playlists/store'
import { copyPlaylistRows, PlaylistAccountError, removePlaylistRows } from '../../../src/routes/playlist-bulk'
import { playlistRows } from '../../../src/routes/playlist-view'

const original = () => playlistRows([{ items: ['a', 'same', 'same', 'd', 'e'].map((id, i) => ({
  video: { id, title: id, badges: [] }, setVideoId: `s${i + 1}`, index: i + 1,
})) }])

const fixture = (initial = original()) => {
  const rows = initial.slice()
  let next = 0
  const read = vi.fn<PlaylistEditor['read']>(async () => ({ rows: [...rows], editable: true, canReorder: true }))
  const add = vi.fn<PlaylistEditor['add']>(async (_id, videos) => {
    for (const id of videos) {
      const setVideoId = `new-${++next}`
      rows.push({ index: rows.length + 1, key: `slot:${setVideoId}`, setVideoId, video: { id, title: id, badges: [] } })
    }
    return rows.at(-1)?.setVideoId ?? undefined
  })
  const remove = vi.fn<PlaylistEditor['remove']>(async (_id, slots) => {
    for (let i = rows.length - 1; i >= 0; i--) if (slots.includes(rows[i]!.setVideoId!)) rows.splice(i, 1)
  })
  const move = vi.fn<PlaylistEditor['move']>(async (_id, slot, after) => {
    const i = rows.findIndex(row => row.setVideoId === slot)
    if (i < 0) throw new Error('Not found')
    const [entry] = rows.splice(i, 1)
    const dest = after ? rows.findIndex(row => row.setVideoId === after) + 1 : 0
    rows.splice(dest, 0, entry!)
  })
  return { rows, read, add, remove, move }
}

const ids = (rows: readonly PlaylistRow[]) => rows.map(row => row.video.id)

describe('playlist batch removal and Undo', () => {
  it('takes videos out of FTube’s own playlist and puts them back where they were, in one change each', async () => {
    const id = playlistStore.create('Music', ['a', 'b', 'c', 'd'].map(video => ({ id: video, title: video })))
    const rows = () => playlistRows([{ items: itemsOf(playlistStore.find(id)!) }])
    let changes = 0
    const stop = playlistStore.subscribe(() => { changes += 1 })
    const { removed, undo } = await removePlaylistRows({} as PlaylistEditor, id, rows().filter(({ index }) => index % 2 === 1))
    expect([ids(removed), ids(rows())]).toEqual([['a', 'c'], ['b', 'd']])
    expect(await undo!()).toEqual({ restored: 2, requested: 2, misplaced: 0 })
    expect(ids(rows())).toEqual(['a', 'b', 'c', 'd'])
    expect(changes).toBe(2)
    stop()
  })

  it('removes exact slots in source order and restores adjacent duplicate videos against their new IDs', async () => {
    const editor = fixture()
    const selected = [editor.rows[4]!, editor.rows[2]!, editor.rows[1]!]
    const result = await removePlaylistRows(editor, 'PL', selected)
    expect(editor.remove).toHaveBeenCalledExactlyOnceWith('PL', ['s2', 's3', 's5'])
    expect(ids(editor.rows)).toEqual(['a', 'd'])
    expect(await result.undo!()).toEqual({ restored: 3, requested: 3, misplaced: 0 })
    expect(ids(editor.rows)).toEqual(ids(original()))
    expect(editor.move.mock.calls).toEqual([['PL', 'new-1', 's1'], ['PL', 'new-2', 'new-1']])
  })

  it('ignores stale and unaddressable rows and restores only confirmed removals on partial failure', async () => {
    const editor = fixture()
    const selected = original()
    selected[0]!.setVideoId = undefined
    selected[1]!.video.id = 'changed'
    editor.rows.pop()
    editor.remove.mockImplementationOnce(async () => {
      editor.rows.splice(2, 1)
      throw new Error('Connection interrupted')
    })
    const result = await removePlaylistRows(editor, 'PL', selected)
    expect(editor.remove).toHaveBeenCalledExactlyOnceWith('PL', ['s3', 's4'])
    expect(result.removed.map(row => row.setVideoId)).toEqual(['s3'])
    await result.undo!()
    expect(editor.add).toHaveBeenCalledExactlyOnceWith('PL', ['same'])
    expect(editor.move).toHaveBeenCalledExactlyOnceWith('PL', 'new-1', 's2')
  })

  it('does not reposition an unrelated slot when an add returns no ID or a known ID', async () => {
    for (const slot of [undefined, 's4']) {
      const editor = fixture()
      const result = await removePlaylistRows(editor, 'PL', [editor.rows[1]!])
      editor.add.mockImplementationOnce(async () => {
        editor.rows.push({ ...original()[1]!, setVideoId: 'unreported' })
        return slot
      })
      expect(await result.undo!()).toEqual({ restored: 1, requested: 1, misplaced: 1 })
      expect(editor.move).not.toHaveBeenCalled()
    }
  })

  it('rechecks an interrupted confirmation, detects another tab restoring a copy, and never replays a write', async () => {
    const editor = fixture()
    const initial = await editor.read('PL')
    editor.read.mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('Offline'))
    const result = await removePlaylistRows(editor, 'PL', [editor.rows[1]!])
    expect(result.uncertain).toBe(true)
    editor.rows.push({ ...original()[1]!, setVideoId: 'other-tab' })
    expect(await result.undo!()).toEqual({ restored: 0, requested: 0, misplaced: 0 })
    expect(editor.remove).toHaveBeenCalledTimes(1)
    expect(editor.add).not.toHaveBeenCalled()
    expect(editor.move).not.toHaveBeenCalled()
  })

  it('rejects read-only lists, stale slots and a changed account before editing or continuing Undo', async () => {
    const editor = fixture()
    editor.read.mockResolvedValueOnce({ rows: editor.rows, editable: false, canReorder: false })
    await expect(removePlaylistRows(editor, 'PL', editor.rows)).rejects.toThrow('read-only')
    const missing = await removePlaylistRows(editor, 'PL', [{ ...editor.rows[1]!, setVideoId: 'gone' }])
    expect(missing.undo).toBeUndefined()
    expect(editor.remove).not.toHaveBeenCalled()
    const result = await removePlaylistRows(editor, 'PL', editor.rows.slice(0, 3))
    editor.add.mockRejectedValueOnce(new PlaylistAccountError('Switched'))
    await expect(result.undo!()).rejects.toThrow('Switched')
    expect(editor.add).toHaveBeenCalledTimes(1)
    expect(editor.move).not.toHaveBeenCalled()
  })
})

describe('playlist batch copies', () => {
  it('preserves selected copies and order, and counts partial replies by occurrence', async () => {
    const editor = fixture([])
    const selected = original().slice(0, 3).reverse()
    editor.add.mockImplementationOnce(async () => {
      editor.rows.push(selected[0]!, selected[2]!)
      return 'one-result'
    })
    const { planned, added } = await copyPlaylistRows(editor, 'PL-destination', selected)
    expect(editor.add).toHaveBeenCalledExactlyOnceWith('PL-destination', ['same', 'same', 'a'])
    expect(planned).toHaveLength(3)
    expect(ids(added)).toEqual(['same', 'a'])
  })

  it('does not duplicate reminders or write to a read-only destination', async () => {
    const editor = fixture(original().slice(0, 1))
    const result = await copyPlaylistRows(editor, 'WL', original())
    expect(editor.add).toHaveBeenCalledExactlyOnceWith('WL', ['same', 'd', 'e'])
    expect(result.added).toHaveLength(3)
    expect((await copyPlaylistRows(editor, 'WL', original())).planned).toEqual([])
    editor.read.mockResolvedValueOnce({ rows: [], editable: false, canReorder: false })
    await expect(copyPlaylistRows(editor, 'PL-locked', original())).rejects.toThrow('read-only')
    expect(editor.add).toHaveBeenCalledTimes(1)
  })
})
