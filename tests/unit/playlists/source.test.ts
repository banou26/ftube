import type { SourceApi, SourceVideo } from '../../../src/sources/types'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { ownPlaylists } from '../../../src/playlists/source'
import { itemsOf } from '../../../src/playlists/page'
import { createPlaylistStore } from '../../../src/playlists/store'

const kept = new Map<string, string>()

/** YouTube as the source calls it: every call is written down, and answered with what it was asked for. */
const setUp = () => {
  const asked: string[] = []
  const youtube = new Proxy({}, {
    get: (_target, method: string) => async (...args: unknown[]) => {
      asked.push([method, ...args.filter(arg => arg !== undefined).map(arg => JSON.stringify(arg))].join(' '))
      if (method === 'videoTitles') return (args[0] as string[]).filter(id => id !== 'private').map(id => ({ id, title: `${id} en français` }))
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
    const { api, asked, store } = setUp()
    const { id, title, videoCountText } = await api.createPlaylist('Music', ['a'], 'PUBLIC', 'Loud')
    expect({ title, videoCountText }).toEqual({ title: 'Music', videoCountText: '1 video' })
    expect(await api.addToPlaylist(id, ['b'])).toMatchObject({ id, addedSetVideoId: 'b', videoCountText: '2 videos' })
    // an Undo of this one would take out what was there before
    expect((await api.addToPlaylist(id, ['a'])).addedSetVideoId).toBeUndefined()
    await api.movePlaylistItem(id, 'b')
    await api.renamePlaylist(id, 'Songs')
    expect(await api.playlists()).toEqual({ items: [
      expect.objectContaining({ id: 'WL', title: 'Watch later', videoCountText: 'No videos', thumbnail: undefined }),
      expect.objectContaining({ id, title: 'Songs', videoCountText: '2 videos', thumbnail: 'https://i.ytimg.com/vi/b/hqdefault.jpg' }),
    ] })
    expect(itemsOf(store.find(id)!)).toEqual(['b', 'a'].map((one, index) =>
      ({ setVideoId: one, index: index + 1, video: expect.objectContaining({ id: one, title: `YouTube's ${one}`, durationSeconds: 30 }) })))
    expect(await api.removeFromPlaylist(id, ['a'])).toMatchObject({ title: 'Songs', description: 'Loud', isEditable: true, canDelete: true, canReorder: true, videoCountText: '1 video' })
    await api.deletePlaylist(id)
    await expect(api.addToPlaylist(id, ['a'])).rejects.toThrow('The playlist does not exist.')
    expect(asked).toEqual(['video "a"', 'video "b"'])
  })

  it('videos copied from one of YouTube\'s playlists are not asked for one by one', async () => {
    const { api, asked, store } = setUp()
    await api.playlist('PL1')
    await api.addToPlaylist('WL', ['y', 'x'])
    expect(store.find('WL')!.videos.map(({ title }) => title)).toEqual(['Read y', 'Read x'])
    expect(asked).toEqual(['playlist "PL1"'])
  })

  it('keeps the titles of the browser\'s language, and YouTube\'s English one where there is none', async () => {
    vi.stubGlobal('navigator', { language: 'fr-FR' })
    const { api, asked, store } = setUp()
    await api.playlist('PL1')
    await api.addToPlaylist('WL', ['x', 'private'])
    expect(store.find('WL')!.videos.map(({ title }) => title)).toEqual(['x en français', "YouTube's private"])
    expect(asked).toEqual(['playlist "PL1"', 'videoTitles ["x","private"]', 'video "private"'])
  })

  it('a video opened from a playlist comes with the playlist around it, and alone from one that is gone', async () => {
    const { api, store } = setUp()
    store.add('WL', ['a', 'b'].map(id => ({ id, title: id })))
    expect(await api.watch('b', 'WL')).toMatchObject({ title: 'Watched', playlist: { id: 'WL', title: 'Watch later', currentIndex: 1, items: [{ id: 'a' }, { id: 'b' }] } })
    expect(await api.watch('b', 'ftube-gone')).toEqual({ id: 'b', title: 'Watched' })
  })

  it('a video that left its playlist while it plays stays where it was, before the one that came behind it', async () => {
    const { api, store } = setUp()
    store.add('WL', ['a', 'c', 'd'].map(id => ({ id, title: id })))
    const around = async (index?: number) => {
      const { currentIndex, items } = (await api.watch('b', 'WL', index))!.playlist!
      return [currentIndex, items.map(({ id }) => id).join('')]
    }
    expect(await around(1)).toEqual([1, 'abcd'])
    expect(await around(9)).toEqual([3, 'acdb'])
    expect(await around()).toEqual([0, 'bacd'])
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
  await api.renamePlaylist(own, 'Songs')
  expect(store.find(own)!.title).toBe('Songs')
  expect(asked).toHaveLength(4)
})
