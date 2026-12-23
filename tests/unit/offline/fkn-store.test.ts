import type { FknVideo } from '../../../src/offline/fkn-store'

import { expect, it } from 'vite-plus/test'

import { createFknVideos, FKN_VIDEOS_FILE, FKN_VIDEOS_KEY } from '../../../src/offline/fkn-store'

const video = (id: string, updatedAt: number, more: object = {}): FknVideo => ({
  id, key: `key of ${id}`, videoId: 'v', title: `Video ${id}`, bytes: 10, files: [['audio', 7], ['about.json', 3]], updatedAt, ...more,
})

it('has the latest first, and remembers which copies were removed, for the account\'s other devices', () => {
  const map = new Map<string, string>()
  const storage = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) } as Storage
  const [one, other] = [createFknVideos(storage), createFknVideos(storage)]
  let edits = 0
  one.onEdit(() => edits++)
  one.settle({ videos: [video('a', 1), video('b', 2, { quality: '720p', channelName: 'Someone' })], deleted: {}, file: 'f' })
  expect(one.all().map(({ id }) => id)).toEqual(['b', 'a'])
  expect(edits).toBe(0)

  const { updatedAt: _, ...added } = video('c', 0)
  one.add(added)
  expect(one.all()[0]).toEqual(video('c', expect.any(Number) as number))
  // the other tab had not heard of the one added
  other.remove('a')
  other.remove('nothing')
  expect(JSON.parse(map.get(FKN_VIDEOS_KEY)!)).toEqual({
    file: 'f', videos: [video('b', 2, { quality: '720p', channelName: 'Someone' }), video('c', expect.any(Number) as number)], deleted: { a: expect.any(Number) as number },
  })
  expect(edits).toBe(1)
})

it('makes one list of two devices\' ones, whichever does it, without what either removed', () => {
  const theirs = { videos: [video('a', 1), video('b', 2)], deleted: { c: 9 } }
  const ours = { videos: [video('b', 2), video('c', 3), video('d', 4)], deleted: { a: 8 } }
  for (const merged of [FKN_VIDEOS_FILE.merge(theirs, ours), FKN_VIDEOS_FILE.merge(ours, theirs)]) {
    expect(merged.videos.map(({ id }) => id).sort()).toEqual(['b', 'd'])
    expect(merged.deleted).toEqual({ a: 8, c: 9 })
  }
})

it('leaves out what does not tell how to open a copy', () => {
  const whole = video('a', 1, { files: [['about.json', 0]] })
  const { videos } = FKN_VIDEOS_FILE.parse({
    videos: [
      { ...whole, quality: 720, more: 'x' }, { ...whole, key: '' }, { ...whole, id: undefined }, { ...whole, videoId: 1 }, { ...whole, bytes: -1 },
      { ...whole, files: undefined }, { ...whole, files: [['audio']] }, { ...whole, files: ['audio'] }, null, 'a',
    ],
  })
  expect(videos).toEqual([whole])
  expect(FKN_VIDEOS_FILE.parse({ videos: 'none' })).toEqual({ videos: [], deleted: {} })
})
