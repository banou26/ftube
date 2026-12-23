import type { Client } from 'urql'

import { beforeEach, describe, expect, it } from 'vite-plus/test'

import { noteAccount } from '../../../src/engine/signed-in'
import { OWN_VIEWER, playlistAuthScope, playlistViewer } from '../../../src/player/playlist-data'
import { playlistStore } from '../../../src/playlists/store'
import { playlistEditor } from '../../../src/routes/playlist-edits'

type Document = { definitions: [{ name: { value: string } }] }
type PlaylistReply = {
  playlist: { id: string, isEditable?: boolean, canReorder?: boolean, videoCountText?: string }
  items: { setVideoId?: string, index?: number, video: { id: string, title: string } }[]
  cursor?: string
}

const session = { signedIn: true, handle: '@viewer', accounts: [] }

const editorFor = (pages: PlaylistReply[], failPlaylist?: Error) => {
  const client = {
    query: (document: Document, variables: { cursor?: string }) => ({
      toPromise: async () => {
        if (document.definitions[0].name.value === 'Session') return { data: { session } }
        if (failPlaylist) return { error: failPlaylist }
        const index = variables.cursor ? Number(variables.cursor) : 0
        return { data: { playlist: pages[index]! } }
      },
    }),
  } as unknown as Client
  return playlistEditor(client, playlistViewer(session)!, playlistAuthScope())
}

const row = (id: string, index: number) => ({
  setVideoId: `slot-${id}`,
  index,
  video: { id, title: id },
})

beforeEach(() => { noteAccount(true) })

describe('playlistEditor.read', () => {
  it('reads FTube’s own from its store, without asking YouTube who is signed in', async () => {
    noteAccount(false)
    const editor = playlistEditor({} as Client, OWN_VIEWER, playlistAuthScope())
    playlistStore.add('WL', ['one', 'two'].map(id => ({ id, title: id })))
    const { rows, ...rest } = await editor.read('WL')
    expect(rest).toEqual({ editable: true, canReorder: true })
    expect(rows.map(({ index, setVideoId, video }) => [index, setVideoId, video.title])).toEqual([[1, 'one', 'one'], [2, 'two', 'two']])
    await expect(editor.read('ftube-gone')).rejects.toThrow('Could not read the playlist')
  })

  it('accepts a finished playlist read when hidden unavailable videos make videoCountText exceed visible rows', async () => {
    const editor = editorFor([
      {
        playlist: { id: 'PL1', isEditable: true, canReorder: true, videoCountText: '240 videos' },
        items: [row('one', 1)],
        cursor: '1',
      },
      {
        playlist: { id: 'PL1', isEditable: true, canReorder: true, videoCountText: '240 videos' },
        items: [row('two', 2)],
      },
    ])
    const snapshot = await editor.read('PL1')
    expect(snapshot.editable).toBe(true)
    expect(snapshot.canReorder).toBe(true)
    expect(snapshot.rows.map(entry => entry.video.id)).toEqual(['one', 'two'])
  })

  it('accepts a finished playlist read when videoCountText lags behind visible rows', async () => {
    const editor = editorFor([
      {
        playlist: { id: 'PL1', isEditable: true, canReorder: true, videoCountText: '1 video' },
        items: [row('one', 1), row('two', 2)],
      },
    ])
    const snapshot = await editor.read('PL1')
    expect(snapshot.rows.map(entry => entry.video.id)).toEqual(['one', 'two'])
  })

  it('recognizes an empty Watch later playlist with "No videos" even when isEditable is absent', async () => {
    const editor = editorFor([
      {
        playlist: { id: 'WL', videoCountText: 'No videos' },
        items: [],
      },
    ])
    const snapshot = await editor.read('WL')
    expect(snapshot).toEqual({ rows: [], editable: true, canReorder: false })
  })

  it('still rejects unrecognized empty replies, looping cursors, and query failures', async () => {
    await expect(editorFor([{ playlist: { id: 'PL1' }, items: [] }]).read('PL1')).rejects.toThrow('Incomplete playlist')
    await expect(editorFor([
      { playlist: { id: 'PL1', isEditable: true }, items: [], cursor: '0' },
    ]).read('PL1')).rejects.toThrow('Incomplete playlist')
    await expect(editorFor([], new Error('Offline')).read('PL1')).rejects.toThrow('Could not read the playlist')
  })
})
