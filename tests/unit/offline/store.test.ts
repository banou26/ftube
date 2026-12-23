import { describe, expect, it } from 'vite-plus/test'

import { createKeptVideos, KEPT_KEY } from '../../../src/offline/store'

const video = (id: string, keptAt: number, more = {}) => ({ id, title: `Video ${id}`, bytes: 10, keptAt, ...more })

const setUp = (stored?: unknown) => {
  const map = new Map(stored === undefined ? [] : [[KEPT_KEY, JSON.stringify(stored)]])
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  } as Storage
  const ids = () => (JSON.parse(map.get(KEPT_KEY)!) as { id: string }[]).map(({ id }) => id)
  return { storage, ids }
}

describe('the list of kept videos', () => {
  it('has the latest first and each once, with what another tab kept meanwhile', () => {
    const { storage, ids } = setUp()
    const [one, other] = [createKeptVideos(storage), createKeptVideos(storage)]
    expect(one.all()).toEqual([])
    one.add(video('a', 1, { quality: '720p' }))
    other.add(video('b', 3))
    one.add(video('c', 2))
    expect(ids()).toEqual(['b', 'c', 'a'])
    one.add(video('a', 4))
    expect(one.find('a')).toEqual(video('a', 4))
    other.remove('b')
    expect(ids()).toEqual(['a', 'c'])
    expect(other.find('b')).toBeUndefined()
  })

  it('leaves out what is no kept video', () => {
    const { storage } = setUp([video('a', 1, { quality: 720, channelName: 'Someone', more: 'x' }), { id: 'b' }, null, video('', 2), video('c', Number.NaN)])
    expect(createKeptVideos(storage).all()).toEqual([video('a', 1, { channelName: 'Someone' })])
    expect(createKeptVideos(setUp({ videos: 'none' }).storage).all()).toEqual([])
  })
})
