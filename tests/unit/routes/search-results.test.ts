import { describe, expect, it } from 'vite-plus/test'

import { durationCheck } from '../../../src/components/search-ranges'
import { isWatchedVideo } from '../../../src/feeds/filter'
import { hasWatchedResult, visibleSearchRows } from '../../../src/routes/search-results'

describe('visibleSearchRows', () => {
  const rows = [
    { __typename: 'Video' as const, id: 'v1', isShort: null },
    { __typename: 'Video' as const, id: 's1', isShort: true },
    { __typename: 'Channel' as const, id: 'c1' },
    { __typename: 'Playlist' as const, id: 'p1' },
    {
      __typename: 'SearchShelf' as const,
      title: 'Shorts',
      videos: [],
      shorts: [{ id: 's2' }],
    },
    {
      __typename: 'SearchShelf' as const,
      title: 'Mixed shelf',
      videos: [
        { id: 'v2', isShort: null },
        { id: 's3', isShort: true },
      ],
      shorts: [],
    },
    {
      __typename: 'SearchShelf' as const,
      title: 'All Shorts videos',
      videos: [{ id: 's4', isShort: true }],
      shorts: [],
    },
    {
      __typename: 'SearchCard' as const,
      videos: [
        { id: 'v3', isShort: null },
        { id: 's5', isShort: true },
      ],
    },
  ]

  it('keeps every row unchanged when hideShorts is false', () => {
    expect(visibleSearchRows(rows, false)).toEqual(rows)
  })

  it('keeps a shelf of Shorts among the videos under one minute, and only there', () => {
    const shelves = (length: string) => visibleSearchRows(rows, false, undefined, durationCheck(length)).filter(row => 'shorts' in row && row.shorts?.length)
    expect(shelves('UNDER_ONE_MINUTE')).toEqual([rows[4]])
    expect(shelves('ONE_TO_FOUR_MINS')).toEqual([])
  })

  it('removes Short rows, Shorts shelves, and Short cards inside shelves and channel cards', () => {
    expect(visibleSearchRows(rows, true)).toEqual([
      { __typename: 'Video', id: 'v1', isShort: null },
      { __typename: 'Channel', id: 'c1' },
      { __typename: 'Playlist', id: 'p1' },
      {
        __typename: 'SearchShelf',
        title: 'Mixed shelf',
        videos: [{ id: 'v2', isShort: null }],
        shorts: [],
      },
      {
        __typename: 'SearchCard',
        videos: [{ id: 'v3', isShort: null }],
      },
    ])
  })
})

describe('search result order and watch state', () => {
  const video = { __typename: 'Video' as const, title: 'People also watched', progressPercent: 90 }
  const shelf = { __typename: 'SearchShelf' as const, title: 'Popular', videos: [video], shorts: [] }
  const related = { ...shelf, title: 'Related query', subtitle: 'People also search for' }

  it('keeps actual results in source order and defers related searches even after a continuation', () => {
    const channel = { __typename: 'Channel' as const, id: 'UC-creator', name: 'Recommended for you' }
    const playlist = { __typename: 'Playlist' as const, id: 'PL-user' }
    const latest = { ...shelf, title: 'Latest from People also watched' }
    const rows = [channel, related, { ...shelf, title: 'People also watched' }, video, latest,
      { ...shelf, subtitle: 'Recommended for you' }, playlist]
    expect(visibleSearchRows(rows, false)).toEqual([channel, video, latest, playlist, related])
  })

  it('preserves genuine videos in a mixed shelf when Shorts are hidden', () => {
    const mixed = { ...shelf, shorts: [{ ...video, isShort: true }] }
    expect(visibleSearchRows([mixed], true)).toEqual([shelf])
  })

  it('uses only confirmed progress and applies local video filters to nested videos', () => {
    const partial = { ...video, progressPercent: 89 }
    const unknown = { ...video, progressPercent: null }
    const card = { __typename: 'SearchCard' as const, videos: [partial, video, unknown] }
    expect(hasWatchedResult([partial, unknown])).toBe(false)
    expect(hasWatchedResult([card])).toBe(true)
    expect(visibleSearchRows([video, partial, unknown, shelf, card], false, undefined, isWatchedVideo))
      .toEqual([video, shelf, { ...card, videos: [video] }])
  })
})
