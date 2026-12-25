import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createWatchedStore, entryOf, HISTORY_FILE, HISTORY_KEY, type Watched, watchedEarlier, watchedStore } from '../../../src/history/watched'

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  const storage: Storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: key => void data.delete(key),
    clear: () => data.clear(),
    key: index => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    },
  }
  return { data, storage }
}

const JAWED = { id: 'UC4QobU6STFB0P71PMvOGN5A', name: 'jawed' }
const video = (id: string, updatedAt: number, more: Partial<Watched> = {}): Watched => ({ id, title: `Video ${id}`, updatedAt, ...more })
const ids = ({ videos }: { videos: { id: string }[] }) => videos.map(({ id }) => id)
const { merge, pack, unpack, parse, none } = HISTORY_FILE

beforeEach(() => { vi.useFakeTimers({ now: 1_000 }) })
afterEach(() => { vi.useRealTimers() })

describe('the videos watched in FTube', () => {
  it('are listed with the latest first, each once, for the next visit too', () => {
    const { storage } = memoryStorage()
    const store = createWatchedStore(storage)
    store.add({ id: 'one', title: 'One', channel: JAWED, durationSeconds: 200, seconds: 5 })
    vi.setSystemTime(2_000)
    store.add({ id: 'two', title: 'Two', isShort: true })
    vi.setSystemTime(3_000)
    store.leave('one', 90)
    const expected = [
      { id: 'one', title: 'One', channel: JAWED, durationSeconds: 200, seconds: 90, updatedAt: 3_000 },
      { id: 'two', title: 'Two', isShort: true, updatedAt: 2_000 },
    ]
    expect(store.videos()).toEqual(expected)
    expect(createWatchedStore(storage).videos()).toEqual(expected)
    expect(store.find('two')?.title).toBe('Two')
  })

  it('stay away once removed or cleared, also when one of them plays on, until it is watched again', () => {
    const store = createWatchedStore(memoryStorage().storage)
    store.add({ id: 'one', title: 'One' })
    store.add({ id: 'two', title: 'Two' })
    store.remove('one')
    store.leave('one', 90)
    expect(ids({ videos: store.videos() })).toEqual(['two'])
    expect(store.find('one')).toBeUndefined()
    // in the same moment, which a clock set back stretches
    store.add({ id: 'one', title: 'One' })
    expect(merge(none, store.snapshot()).videos).toHaveLength(2)
    store.clear()
    store.add({ id: 'one', title: 'One' })
    expect(merge(none, store.snapshot()).videos).toHaveLength(1)
  })

  it('are 5,000 at most', () => {
    const many = Array.from({ length: 5_000 }, (_, index) => video(String(index), 900 - index / 10))
    const store = createWatchedStore(memoryStorage({ [HISTORY_KEY]: JSON.stringify({ videos: many }) }).storage)
    store.add({ id: 'new', title: 'New' })
    expect(store.videos()).toHaveLength(5_000)
    expect(store.videos()[0]!.id).toBe('new')
    expect(store.find('4999')).toBeUndefined()
  })

  it('tell the sync at once where a video was left, of a removal and of a clearing, and of a new one at its next step', () => {
    const store = createWatchedStore(memoryStorage().storage)
    const edited = vi.fn()
    store.onEdit(edited)
    store.add({ id: 'one', title: 'One' })
    expect(edited).not.toHaveBeenCalled()
    store.leave('one', 60)
    store.leave('never listed', 60)
    expect(edited).toHaveBeenCalledTimes(1)
    store.remove('one')
    store.clear()
    expect(edited).toHaveBeenCalledTimes(3)
  })

  it('stay cleared with one among them from a device whose clock is ahead', () => {
    const store = createWatchedStore(memoryStorage().storage)
    const ahead = video('ahead', Date.now() + 3_600_000)
    store.settle({ videos: [ahead], deleted: {} })
    store.add({ id: 'here', title: 'Here' })
    store.clear()
    expect(merge({ videos: [ahead], deleted: {} }, store.snapshot()).videos).toEqual([])
  })

  it('leave nothing behind when they are cleared but the time', () => {
    const { data, storage } = memoryStorage()
    const store = createWatchedStore(storage)
    store.add({ id: 'one', title: 'One' })
    store.remove('one')
    store.add({ id: 'two', title: 'Two' })
    store.clear()
    expect(store.videos()).toEqual([])
    expect(JSON.parse(data.get(HISTORY_KEY)!)).toEqual({ videos: [], deleted: { '*': expect.any(Number) } })
  })

  it.each([
    ['no JSON', '{'],
    ['another shape', '[1]'],
    ['a broken list', '{"videos":7,"deleted":[]}'],
  ])('are none when the browser kept %s', (_name, stored) => {
    expect(createWatchedStore(memoryStorage({ [HISTORY_KEY]: stored }).storage).videos()).toEqual([])
  })

  it('are read one by one, so a broken one goes alone', () => {
    const stored = { videos: [
      { ...video('one', 5), channel: { id: 7 }, seconds: -1, isShort: 'yes', more: true }, { id: 'no title', updatedAt: 4 }, null, { id: 'no time', title: 'T' },
    ] }
    expect(createWatchedStore(memoryStorage({ [HISTORY_KEY]: JSON.stringify(stored) }).storage).videos()).toEqual([video('one', 5)])
  })
})

describe('the account\'s watch history', () => {
  const side = (videos: Watched[], deleted: Record<string, number> = {}) => ({ videos, deleted })

  it('takes every video of both, each as it was last left, the latest first', () => {
    const merged = merge(side([video('one', 10, { seconds: 50 }), video('two', 5)]), side([video('three', 8), video('one', 12, { seconds: 90 })]))
    expect(merged.videos).toEqual([video('one', 12, { seconds: 90 }), video('three', 8), video('two', 5)])
  })

  it('drops what either removed, and everything from before a clearing with its traces', () => {
    const mine = side([video('one', 10), video('two', 20), video('three', 30)])
    expect(ids(merge(mine, side([], { one: 11, two: 19 })))).toEqual(['three', 'two'])
    expect(merge(side(mine.videos, { gone: 7 }), side([], { '*': 25, two: 21, three: 26 })))
      .toEqual(side([video('three', 30)], { '*': 25, three: 26 }))
  })

  it('stays at 5,000 whichever browser holds more', () => {
    const many = Array.from({ length: 5_000 }, (_, index) => video(String(index), 10_000 - index))
    const merged = merge(side(many), side([video('new', 20_000), video('old', 1)]))
    expect([merged.videos.length, merged.videos[0]!.id, merged.videos.at(-1)!.id]).toEqual([5_000, 'new', '4998'])
  })

  it('is stored packed, and comes back as it was', async () => {
    const text = JSON.stringify({ file: 'a', ...side(Array.from({ length: 300 }, (_, index) => video(`日本 ${index}`, index, { channel: JAWED }))) })
    const packed = await pack!(text)
    expect(packed.byteLength).toBeLessThan(text.length / 4)
    expect(await unpack!(packed)).toBe(text)
    expect(parse(JSON.parse(text)).videos).toHaveLength(300)
  })
})

it('knows somebody who watched a video here on an earlier day', () => {
  vi.setSystemTime(new Date(2026, 0, 15, 9))
  expect(watchedEarlier()).toBe(false)
  watchedStore.add({ id: 'one', title: 'One' })
  vi.setSystemTime(new Date(2026, 0, 15, 23, 59))
  expect(watchedEarlier()).toBe(false)
  vi.setSystemTime(new Date(2026, 0, 16, 0, 1))
  watchedStore.add({ id: 'two', title: 'Two' })
  expect(watchedEarlier()).toBe(true)
})

it('lists a video under the day it was watched, with its picture and how much of it was seen', () => {
  vi.setSystemTime(new Date(2026, 11, 23, 0, 40))
  const seen = video('jNQXAC9IVRw', Date.now(), { channel: JAWED, durationSeconds: 200, seconds: 50 })
  expect(entryOf(seen)).toMatchObject({
    id: 'jNQXAC9IVRw', title: 'Video jNQXAC9IVRw', channel: JAWED, durationSeconds: 200, progressPercent: 25,
    thumbnail: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg', watchedOn: '2026-12-23',
  })
})
