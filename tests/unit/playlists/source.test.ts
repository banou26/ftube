import type { SourceApi, SourceVideo } from '../../../src/sources/types'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { ownPlaylists } from '../../../src/playlists/source'
import { createPlaylistStore } from '../../../src/playlists/store'
import { PLAYLIST_UNAVAILABLE } from '../../../src/sources/types'

const kept = new Map<string, string>()

/** YouTube as the source calls it: every call is written down, and answered with what it was asked for. */
const setUp = () => {
  const asked: string[] = []
  const youtube = new Proxy({}, {
    get: (_target, method: string) => async (...args: unknown[]) => {
      asked.push([method, ...args.filter(arg => arg !== undefined).map(arg => JSON.stringify(arg))].join(' '))
      if (method === 'video') return { id: args[0], title: `YouTube's ${String(args[0])}`, durationSeconds: 30, badges: [] }
      if (method === 'watch') return { id: args[0], title: 'Watched' }
      if (method === 'playlist') return { playlist: { id: args[0] }, items: ['x', 'y'].map(id => ({ video: { id, title: `Read ${id}`, badges: [] } satisfies SourceVideo })) }
      return method
    },
  }) as SourceApi
  const store = createPlaylistStore()
  return { asked, store, api: ownPlaylists(youtube, store) as unknown as SourceApi }
}

beforeEach(() => {
  kept.clear()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('signed out of YouTube', () => {
  it('a playlist is made, filled, sorted, named and deleted without a word to YouTube but what a video is', async () => {
    const { api, asked } = setUp()
    const { id, title, videoCountText } = await api.createPlaylist('Music', ['a'], 'PUBLIC', 'Loud')
    expect({ title, videoCountText }).toEqual({ title: 'Music', videoCountText: '1 video' })
    expect(await api.addToPlaylist(id, ['b'])).toMatchObject({ id, addedSetVideoId: 'b', videoCountText: '2 videos' })
    await api.movePlaylistItem(id, 'b')
    await api.renamePlaylist(id, 'Songs')
    expect(await api.playlists()).toEqual({ items: [
      expect.objectContaining({ id: 'WL', title: 'Watch later', videoCountText: 'No videos', thumbnail: undefined }),
      expect.objectContaining({ id, title: 'Songs', videoCountText: '2 videos', thumbnail: 'https://i.ytimg.com/vi/b/hqdefault.jpg' }),
    ] })
    expect(await api.playlist(id)).toEqual({
      playlist: expect.objectContaining({ id, title: 'Songs', description: 'Loud', isEditable: true, canDelete: true, canReorder: true }),
      items: ['b', 'a'].map((one, index) => ({ setVideoId: one, index: index + 1, video: expect.objectContaining({ id: one, title: `YouTube's ${one}`, durationSeconds: 30 }) })),
      cursor: undefined,
    })
    await api.removeFromPlaylist(id, ['a'])
    expect((await api.playlist(id)).items).toHaveLength(1)
    await api.deletePlaylist(id)
    await expect(api.playlist(id)).rejects.toThrow(PLAYLIST_UNAVAILABLE)
    await expect(api.addToPlaylist(id, ['a'])).rejects.toThrow(PLAYLIST_UNAVAILABLE)
    expect(asked).toEqual(['video "a"', 'video "b"'])
  })

  it('a long one is read a hundred videos at a time', async () => {
    const { api, store } = setUp()
    store.add('WL', Array.from({ length: 250 }, (_, index) => ({ id: String(index), title: String(index) })))
    const pages = [await api.playlist('WL')]
    while (pages.at(-1)!.cursor) pages.push(await api.playlist('WL', pages.at(-1)!.cursor))
    expect(pages.map(({ items }) => items.length)).toEqual([100, 100, 50])
    expect(pages.flatMap(({ items }) => items.map(({ index }) => index))).toEqual(Array.from({ length: 250 }, (_, index) => index + 1))
    expect(pages[0]!.playlist).toMatchObject({ title: 'Watch later', videoCountText: '250 videos', canDelete: false })
  })

  it('videos copied from one of YouTube\'s playlists are not asked for one by one', async () => {
    const { api, asked, store } = setUp()
    await api.playlist('PL1')
    await api.addToPlaylist('WL', ['y', 'x'])
    expect(store.find('WL')!.videos.map(({ title }) => title)).toEqual(['Read y', 'Read x'])
    expect(asked).toEqual(['playlist "PL1"'])
  })

  it('a video opened from a playlist comes with the playlist around it, and alone from one that is gone', async () => {
    const { api, store } = setUp()
    store.add('WL', ['a', 'b'].map(id => ({ id, title: id })))
    expect(await api.watch('b', 'WL')).toMatchObject({ title: 'Watched', playlist: { id: 'WL', title: 'Watch later', currentIndex: 1, items: [{ id: 'a' }, { id: 'b' }] } })
    expect(await api.watch('b', 'ftube-gone')).toEqual({ id: 'b', title: 'Watched' })
  })
})

it('signed in, YouTube answers for its own playlists, and FTube for the ones it has', async () => {
  const { api, asked, store } = setUp()
  const own = store.create('Music')
  kept.set('yt-client:signed-in', '1')
  await api.playlists()
  await api.createPlaylist('Films', ['a'], 'PRIVATE')
  await api.addToPlaylist('WL', ['a'])
  await api.playlist('WL')
  expect(asked).toEqual(['playlists', 'createPlaylist "Films" ["a"] "PRIVATE"', 'addToPlaylist "WL" ["a"]', 'playlist "WL"'])
  expect((await api.playlist(own)).playlist.title).toBe('Music')
})
