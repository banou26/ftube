import type { Places } from '../../../src/feeds/home-uploads'

import { describe, expect, it } from 'vite-plus/test'

import { mixUploads } from '../../../src/feeds/home-uploads'

type Upload = { id: string, publishedAt: string, channel: { id: string } }

const NOW = Date.UTC(2026, 11, 24)

const recommended = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `r${index}` }))

/** A channel's uploads, `days` ago each. */
const channel = (id: string, ...days: number[]) =>
  days.map((day): Upload => ({ id: `${id}${day}`, publishedAt: new Date(NOW - day * 86_400_000).toISOString(), channel: { id } }))

const many = (count: number) => Array.from({ length: count }, (_, index) => channel(`c${index}-`, index + 1, index + 101))

/** `silent` channels have no uploads, or none yet. */
const mix = (videos: { id: string }[], groups: Upload[][][], { silent = 0, ...options }: Partial<Parameters<typeof mixUploads<{ id: string }, Upload>>[0]> & { silent?: number } = {}) => mixUploads({
  recommended: videos,
  groups: groups.map(channels => channels.flat().sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))),
  channels: groups.flat().length + silent,
  waiting: false,
  patient: options.waiting ?? false,
  places: [],
  rest: 0,
  holds: () => true,
  takes: () => true,
  wasShown: () => false,
  now: NOW,
  ...options,
})

const ids = (videos: readonly ({ id: string } | undefined)[]) => videos.map(video => video?.id)
const placesOf = (videos: readonly ({ id: string } | undefined)[]) =>
  videos.flatMap((video, index) => video?.id.startsWith('r') ? [] : [index])

describe('the uploads of groups on Home', () => {
  it('stand after two and three of YouTube\'s videos in turn, in no one column of the grid', () => {
    const places = placesOf(mix(recommended(60), [many(8)]).videos)
    expect(places.slice(0, 9)).toEqual([2, 6, 9, 13, 16, 20, 23, 27, 30])
    for (const columns of [3, 4, 5, 6]) {
      const perColumn = Array.from({ length: columns }, (_, column) => places.filter(place => place % columns === column).length)
      expect(Math.max(...perColumn)).toBeLessThanOrEqual(places.length / 2)
    }
  })

  it('come the newest first, another channel\'s before a second of the same, and few channels fill few places', () => {
    const { places } = mix(recommended(40), [[channel('a', 1, 2, 3), channel('b', 5, 9)]])
    expect(places.filter(Boolean)).toEqual(['a1', 'b5', 'a2', 'b9'])
    // two channels fill two places of the eight in a round
    expect(places.indexOf('a2')).toBe(8)
  })

  it('come from others too where a channel had several within hours', () => {
    const { places } = mix(recommended(12), [[channel('a', .1, .2, .3, .4), channel('b', 1), channel('c', 2), channel('d', 3)]])
    expect(places).toEqual(['a0.1', 'b1', 'c2', 'd3'])
  })

  it('leave out what a channel had years ago while others have new ones', () => {
    const { places } = mix(recommended(12), [[channel('a', 1, 3, 5), channel('b', 2, 4, 6), channel('q', 700, 730), channel('z', 900)]])
    expect(places).toEqual(['a1', 'b2', 'a3', 'b4'])
  })

  it('come from each group in turn where they are about as new, and from one that has older ones later', () => {
    const busy = ['a', 'b', 'c', 'd'].map(id => channel(id, 1))
    expect(mix(recommended(18), [busy, [channel('x', 2), channel('y', 2)]]).places).toEqual(['a1', 'x2', 'b1', 'y2', 'c1', 'd1'])
    expect(mix(recommended(14), [busy, [channel('q', 300)]]).places).toEqual(['a1', 'b1', 'c1', 'd1', 'q300'])
  })

  it('stay in their places as more channels answer, which get the places still free', () => {
    const first = mix(recommended(12), [[channel('b', 5)]], { waiting: true, silent: 2 })
    expect(ids(first.videos)).toEqual(['r0', 'r1', 'b5', 'r2', 'r3', 'r4', undefined, 'r5', 'r6', undefined, 'r7', 'r8', 'r9', 'r10', 'r11'])
    const second = mix(recommended(12), [[channel('a', 1), channel('b', 5), channel('c', 9)]], { places: first.places })
    expect(ids(second.videos)).toEqual(['r0', 'r1', 'b5', 'r2', 'r3', 'r4', 'a1', 'r5', 'r6', 'c9', 'r7', 'r8', 'r9', 'r10', 'r11'])
  })

  it('wait for channels still to answer rather than bring an old one, or a third of the same channel', () => {
    const known = [[channel('a', 1, 2, 3), channel('q', 100)]]
    expect(mix(recommended(8), known, { waiting: true, silent: 3 }).places).toEqual(['a1', 'a2', undefined])
    expect(mix(recommended(8), known, { silent: 3 }).places).toEqual(['a1', 'a2', 'a3'])
    expect(mix(recommended(8), known, { waiting: true, patient: false, silent: 3 }).places).toEqual(['a1', 'a2', 'a3'])
  })

  it('leave to a place that waits what a later one would take', () => {
    const groups = [[channel('a', 1, 10, 20)]]
    const first = mix(recommended(40), groups, { waiting: true, silent: 8 })
    expect(first.places.filter(Boolean)).toEqual(['a1'])
    expect(mix(recommended(40), groups, { places: first.places, silent: 8 }).places.filter(Boolean)).toEqual(['a1', 'a10', 'a20'])
  })

  it('do not wait where enough new ones are known, also of one group alone', () => {
    const { places } = mix(recommended(30), [many(8)], { waiting: true, silent: 20 })
    expect(places.slice(0, 8)).toEqual(['c0-1', 'c1-2', 'c2-3', 'c3-4', 'c4-5', 'c5-6', 'c6-7', 'c7-8'])
  })

  it('close a place that none was found for once every channel has answered', () => {
    expect(ids(mix(recommended(8), [[channel('a', 1)]], { silent: 1 }).videos)).toEqual(['r0', 'r1', 'a1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'])
  })

  it('show no video twice, whether YouTube has it first or later', () => {
    const groups = [[channel('a', 1, 2), channel('b', 3)]]
    const first = mix([{ id: 'r0' }, { id: 'a1' }, ...recommended(5).slice(1)], groups)
    expect(ids(first.videos)).toEqual(['r0', 'a1', 'a2', 'r1', 'r2', 'r3', 'b3', 'r4'])
    const later = mix([{ id: 'r0' }, { id: 'a1' }, ...recommended(5).slice(1), { id: 'b3' }, { id: 'r9' }], groups, { places: first.places })
    expect(ids(later.videos)).toEqual([...ids(first.videos), 'r9'])
  })

  it('drop one that is gone from its place, which the best for that place gets', () => {
    const before: Places = ['a1', 'b2', 'c3']
    expect(mix(recommended(10), [[channel('b', 2, 3), channel('c', 3), channel('d', 4)]], { places: before }).places).toEqual(['d4', 'b2', 'c3'])
  })

  it('leave their place when Home no longer lets them through, and get none that they may not have', () => {
    const groups = [[channel('a', 1), channel('b', 2), channel('c', 3), channel('d', 4)]]
    const options = { places: ['a1', 'b2'], holds: ({ id }: Upload) => id !== 'a1', takes: ({ id }: Upload) => id !== 'a1' && id !== 'c3' }
    expect(mix(recommended(6), groups, options).places).toEqual(['d4', 'b2'])
    // one that may stay does, also when it would not get a place now
    expect(mix(recommended(6), groups, { places: ['a1', 'b2'], takes: () => false }).places).toEqual(['a1', 'b2'])
  })

  it('come after those not shown yet once they were on a Home that was refreshed', () => {
    const groups = [[channel('a', 1, 20), channel('b', 2, 30), channel('q', 700)]]
    const wasShown = ({ id }: Upload) => id === 'a1' || id === 'b2'
    expect(mix(recommended(8), groups, { wasShown }).places).toEqual(['a20', 'b30', 'a1'])
  })

  it('go on one after another after YouTube\'s last video, a page at a time', () => {
    const groups = [[channel('a', 1, 4)], [channel('b', 2, 3, 5)]]
    const first = mix([], groups, { rest: 3 })
    expect([ids(first.videos), first.more]).toEqual([['a1', 'b2', 'b3'], true])
    const all = mix(recommended(3), groups, { rest: 60 })
    expect([ids(all.videos), all.more]).toEqual([['r0', 'r1', 'a1', 'r2', 'b2', 'b3', 'a4', 'b5'], false])
    // a place without an upload does not end the list where a later one has one
    expect(ids(mix([], [[channel('b', 2)]], { places: [undefined, 'b2'], rest: 60 }).videos)).toEqual(['b2'])
    expect(ids(mix([], [[]], { waiting: true, rest: 3, silent: 5 }).videos)).toEqual([undefined, undefined, undefined])
  })
})
