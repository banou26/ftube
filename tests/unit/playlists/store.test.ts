import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { noteAccount } from '../../../src/engine/signed-in'
import { createPlaylistStore, isOwnPlaylist, PLAYLISTS_FILE, PLAYLISTS_KEY, type PlaylistStore } from '../../../src/playlists/store'

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  } as Storage
}

const video = (id: string) => ({ id, title: `Video ${id}` })
const { merge, none, pack, parse, unpack } = PLAYLISTS_FILE
const shown = (store: PlaylistStore, list: string) => store.find(list)?.videos.map(({ id }) => id)
const listed = (store: PlaylistStore) => store.all().map(({ title }) => title)
/** What two devices both have once each has read the account's file the other one wrote. */
const together = (one: PlaylistStore, other: PlaylistStore) => {
  const both = merge(one.snapshot(), other.snapshot())
  expect(merge(other.snapshot(), one.snapshot())).toEqual(expect.objectContaining({ deleted: both.deleted }))
  one.settle(both)
  other.settle(both)
}

/** Two devices with one playlist of three videos. */
const devices = () => {
  const [one, other] = [createPlaylistStore(memoryStorage()), createPlaylistStore(memoryStorage())]
  const list = one.create('Music')
  one.add(list, ['a', 'b', 'c'].map(video))
  together(one, other)
  return { one, other, list }
}

beforeEach(() => { vi.useFakeTimers({ now: 1_000 }) })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('FTube\'s own playlists', () => {
  it('have a video once, in the order they were put there, for the next visit too', () => {
    const storage = memoryStorage()
    const store = createPlaylistStore(storage)
    const list = store.create('Music', [], 'Loud')
    store.add(list, [{ ...video('a'), channel: { id: 'UC1', name: 'One' }, durationSeconds: 60, isShort: true }, video('b')])
    store.add(list, [video('b'), video('c'), video('a')])
    store.add('WL', [video('b')])
    for (const one of [store, createPlaylistStore(storage)]) {
      expect(one.find(list)).toMatchObject({ title: 'Music', description: 'Loud' })
      expect(shown(one, list)).toEqual(['a', 'b', 'c'])
      expect(one.find(list)!.videos[0]).toMatchObject({ title: 'Video a', channel: { id: 'UC1', name: 'One' }, durationSeconds: 60, isShort: true })
      expect(shown(one, 'WL')).toEqual(['b'])
    }
  })

  it('are listed without Watch later, the one last changed first', () => {
    const store = createPlaylistStore(memoryStorage())
    const first = store.create('First')
    vi.setSystemTime(2_000)
    store.create('Second')
    store.add('WL', [video('a')])
    expect(listed(store)).toEqual(['Second', 'First'])
    vi.setSystemTime(3_000)
    store.add(first, [video('a')])
    expect(listed(store)).toEqual(['First', 'Second'])
  })

  it('move a video first or behind another one, which changes that one alone', () => {
    const { one, list } = devices()
    vi.setSystemTime(2_000)
    one.move(list, 'c')
    expect(shown(one, list)).toEqual(['c', 'a', 'b'])
    one.move(list, 'c', 'a')
    expect(shown(one, list)).toEqual(['a', 'c', 'b'])
    one.move(list, 'a', 'b')
    expect(shown(one, list)).toEqual(['c', 'b', 'a'])
    expect(one.snapshot().entries.filter(({ updatedAt }) => updatedAt < 2_000).map(({ id }) => id)).toEqual([`${list} b`])
  })

  it('still move once no number fits between two videos any more', () => {
    const store = createPlaylistStore(memoryStorage())
    const list = store.create('Music')
    store.add(list, ['a', 'b', 'c', 'd'].map(video))
    // each move halves what is left between the first and the second
    for (let index = 0; index < 200; index++) store.move(list, index % 2 ? 'c' : 'd', 'a')
    expect(shown(store, list)).toEqual(['a', 'c', 'd', 'b'])
    const places = store.snapshot().entries.map(({ place }) => place)
    expect(new Set(places).size).toBe(4)
  })

  it('stay as they are when one is to move behind a video that is gone', () => {
    const { one, list } = devices()
    one.move(list, 'c', 'gone')
    expect(shown(one, list)).toEqual(['a', 'b', 'c'])
  })

  it('tell which videos are new to them', () => {
    const { one, list } = devices()
    expect(one.add(list, [video('b'), video('d'), video('c'), video('e')])).toEqual(['d', 'e'])
    expect(one.add(list, [video('d')])).toEqual([])
  })

  it('get back what was taken out where it was, whichever is undone first', () => {
    const { one, list } = devices()
    const undoes = [['a'], ['b', 'c']].map(videos => one.take(list, videos))
    expect(shown(one, list)).toEqual([])
    vi.setSystemTime(2_000)
    one.add(list, [video('d'), video('c')])
    for (const undo of undoes) undo()
    expect(shown(one, list)).toEqual(['a', 'b', 'd', 'c'])
    const undo = one.take(list, ['a'])
    one.remove(list)
    undo()
    expect(one.snapshot().entries).toEqual([])
  })

  it('refuse a video past the 5,000 they keep in all, but not one that was there', () => {
    const store = createPlaylistStore(memoryStorage())
    store.add('WL', Array.from({ length: 5_000 }, (_, index) => video(String(index))))
    expect(() => store.add('WL', [video('more')])).toThrow('Your playlists are full')
    expect(() => store.create('Music', [video('more')])).toThrow('Your playlists are full')
    expect(listed(store)).toEqual([])
    const undo = store.take('WL', ['0', '2'])
    store.add('WL', [video('more'), video('most')])
    undo()
    store.take('WL', ['1'])
    store.add('WL', [video('1')])
    expect(shown(store, 'WL')).toHaveLength(5_002)
  })

  it('leave out what they cannot read', () => {
    const entry = { id: 'WL a', title: 'A', place: 1, updatedAt: 1 }
    const store = createPlaylistStore(memoryStorage({
      [PLAYLISTS_KEY]: JSON.stringify({
        lists: [null, { id: 'ftube-1', title: 'Kept', updatedAt: 1 }, { id: 'ftube-2', updatedAt: 1 }],
        entries: [entry, 'b', { ...entry, id: 'b' }, { ...entry, id: 'WL c', place: null }],
      }),
    }))
    expect(listed(store)).toEqual(['Kept'])
    expect(shown(store, 'WL')).toEqual(['a'])
  })
})

describe('FTube\'s own playlists on two devices', () => {
  it('get what both added, and lose what one took out', () => {
    const { one, other, list } = devices()
    vi.setSystemTime(2_000)
    one.add(list, [video('from one')])
    one.take(list, ['a'])
    one.add('WL', [video('later')])
    other.add(list, [video('from other')])
    other.create('Films')
    together(one, other)
    for (const store of [one, other]) {
      expect(shown(store, list)).toEqual(['b', 'c', 'from one', 'from other'])
      expect(shown(store, 'WL')).toEqual(['later'])
      expect(listed(store).toSorted()).toEqual(['Films', 'Music'])
    }
  })

  it('get back a video that was taken out and put in again', () => {
    const { one, other, list } = devices()
    one.take(list, ['a'])
    expect(one.video('a')).toMatchObject(video('a'))
    one.add(list, [video('a')])
    together(one, other)
    expect(shown(other, list)).toEqual(['b', 'c', 'a'])
  })

  it('keep a video that was saved once more after the other device took it out', () => {
    const { one, other, list } = devices()
    vi.setSystemTime(2_000)
    one.take(list, ['a'])
    vi.setSystemTime(3_000)
    other.add(list, [video('a')])
    together(one, other)
    for (const store of [one, other]) expect(shown(store, list)).toEqual(['a', 'b', 'c'])
  })

  it('have the videos in the order they were saved once they meet', () => {
    const [phone, laptop] = [createPlaylistStore(memoryStorage()), createPlaylistStore(memoryStorage())]
    for (const [time, store] of [phone, phone, laptop, laptop, phone].entries()) {
      vi.setSystemTime((time + 1) * 10_000)
      store.add('WL', [video(String(time))])
    }
    together(phone, laptop)
    for (const store of [phone, laptop]) expect(shown(store, 'WL')).toEqual(['0', '1', '2', '3', '4'])
  })

  it('go as a whole, also with a video the other device added meanwhile', () => {
    const { one, other, list } = devices()
    vi.setSystemTime(2_000)
    other.add(list, [video('late')])
    one.remove(list)
    expect(one.snapshot().entries).toEqual([])
    together(one, other)
    for (const store of [one, other]) {
      expect(store.find(list)).toBeUndefined()
      expect(store.snapshot().entries).toEqual([])
    }
  })

  it('remember the last 5,000 removals, which is enough for a device that was away', () => {
    const { one, other } = devices()
    const ids = Array.from({ length: 5_001 }, (_, index) => String(index))
    for (const some of [ids.slice(0, 1), ids.slice(1, 2_500), ids.slice(2_500)]) {
      vi.setSystemTime(Date.now() + 1_000)
      one.add('WL', some.map(video))
      one.take('WL', some)
    }
    together(one, other)
    const { deleted } = other.snapshot()
    expect(Object.keys(deleted)).toHaveLength(5_000)
    expect(deleted).not.toHaveProperty(['WL 0'])
  })

  it('take the later name', () => {
    const { one, other, list } = devices()
    vi.setSystemTime(2_000)
    one.change(list, { title: 'Early' })
    vi.setSystemTime(3_000)
    other.change(list, { title: 'Late' })
    together(one, other)
    expect(listed(one)).toEqual(['Late'])
  })

  it('are packed on the account and come back the same', async () => {
    const { one } = devices()
    const packed = await pack!(JSON.stringify({ file: 'x', ...one.snapshot() }))
    expect(parse(JSON.parse(await unpack!(packed)) as Record<string, unknown>)).toEqual({ ...none, ...one.snapshot() })
  })
})

it('Watch later is FTube\'s own only while nobody is signed in to YouTube', () => {
  const signedIn = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => signedIn.get(key) ?? null })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  expect(['WL', 'ftube-1', 'PL1', 'LL'].map(isOwnPlaylist)).toEqual([true, true, false, false])
  signedIn.set('yt-client:signed-in', '1')
  expect(['WL', 'ftube-1', 'PL1', 'LL'].map(isOwnPlaylist)).toEqual([false, true, false, false])
  // a session that comes late
  noteAccount(false)
  expect(isOwnPlaylist('WL')).toBe(false)
  signedIn.clear()
  expect(isOwnPlaylist('WL')).toBe(true)
  // a session without a stored sign-in
  noteAccount(true)
  expect(isOwnPlaylist('WL')).toBe(false)
  noteAccount()
})
