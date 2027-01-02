import { describe, expect, it, vi } from 'vite-plus/test'

import type { SourceHomeFeed } from '../../../../src/sources/types'

import {
  createSessionHomeSeenStore,
  HOME_SEEN_KEY,
  selectFreshHomeFeed,
} from '../../../../src/sources/youtube/home-refresh'
import { createYoutubeSource } from '../../../../src/sources/youtube'

type FakeFeed = {
  page: SourceHomeFeed
  has_continuation: boolean
  getContinuation: () => Promise<FakeFeed>
  filters?: unknown[]
}

const videos = (ids: string[]) => ids.map(id => ({ id, title: `Title ${id}`, badges: [] }))

const makePage = (ids: string[], chips: SourceHomeFeed['chips'] = [], cursor?: string): SourceHomeFeed => ({
  items: videos(ids),
  shorts: [],
  newsShelves: [],
  playlists: [],
  chips,
  cursor,
})

const makeFeedChain = (pages: SourceHomeFeed[], failAt?: number): FakeFeed => {
  const build = (index: number): FakeFeed => ({
    page: pages[index]!,
    has_continuation: index < pages.length - 1,
    getContinuation: async () => {
      if (failAt === index + 1) throw new Error('continuation failed')
      return build(index + 1)
    },
  })
  return build(0)
}

const memoryStorage = () => {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    raw: map,
  }
}

describe('selectFreshHomeFeed', () => {
  for (const ids of [['c', 'd'], ['b', 'c'], ['a', 'b']]) {
    it(`keeps posts once across a refresh that found videos ${ids.join(', ')}`, async () => {
      const initialPage = { ...makePage(['a', 'b']), posts: [{ id: 'a', text: 'First' }] }
      const next = { ...makePage(ids), posts: [...initialPage.posts, { id: 'second', text: 'Second' }] }
      const { page } = await selectFreshHomeFeed({
        initialFeed: makeFeedChain([initialPage, next]), initialPage, seenIds: ['a', 'b'], extractPage: feed => feed.page,
      })
      expect(page.posts).toEqual(next.posts)
    })
  }

  it('returns page 1 unchanged with zero continuations on first load', async () => {
    const p1 = makePage(['a', 'b', 'c', 'd'], [{ id: 'c1', label: 'All', selected: true }])
    const p2 = makePage(['e', 'f', 'g', 'h'])
    const spy = vi.fn(async () => makeFeedChain([p2]))
    const initialFeed = { page: p1, has_continuation: true, getContinuation: spy }

    const result = await selectFreshHomeFeed({
      initialFeed,
      initialPage: p1,
      seenIds: [],
      maxContinuations: 3,
      extractPage: feed => feed.page,
    })

    expect(spy).not.toHaveBeenCalled()
    expect(result.page.items.map(v => v.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(result.page.chips).toEqual([{ id: 'c1', label: 'All', selected: true }])
    expect(result.finalFeed).toBe(initialFeed)
  })

  it('advances via getContinuation when page 1 repeats seen IDs and preserves page 1 chips', async () => {
    const chips = [{ id: 'all', label: 'All', selected: true }, { id: 'music', label: 'Music', selected: false }]
    const p1 = makePage(['v1', 'v2', 'v3', 'v4'], chips)
    const p2 = makePage(['v5', 'v6', 'v7', 'v8'])
    const p3 = makePage(['v9', 'v10', 'v11', 'v12'])
    const initialFeed = makeFeedChain([p1, p2, p3])

    const refresh2 = await selectFreshHomeFeed({
      initialFeed,
      initialPage: p1,
      seenIds: ['v1', 'v2', 'v3', 'v4'],
      maxContinuations: 3,
      extractPage: feed => feed.page,
    })

    expect(refresh2.page.items.map(v => v.id)).toEqual(['v5', 'v6', 'v7', 'v8'])
    expect(refresh2.page.chips).toEqual(chips)
    expect(refresh2.finalFeed.has_continuation).toBe(true)

    const refresh3 = await selectFreshHomeFeed({
      initialFeed: makeFeedChain([p1, p2, p3]),
      initialPage: p1,
      seenIds: ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8'],
      maxContinuations: 3,
      extractPage: feed => feed.page,
    })

    expect(refresh3.page.items.map(v => v.id)).toEqual(['v9', 'v10', 'v11', 'v12'])
    expect(refresh3.page.chips).toEqual(chips)
    expect(refresh3.finalFeed.has_continuation).toBe(false)
  })

  it('narrows exclusion to the immediately previous batch when all continuations were already seen', async () => {
    const p1 = makePage(['v1', 'v2', 'v3', 'v4'])
    const p2 = makePage(['v5', 'v6', 'v7', 'v8'])
    const p3 = makePage(['v9', 'v10', 'v11', 'v12'])
    const seen = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9', 'v10', 'v11', 'v12']

    const result = await selectFreshHomeFeed({
      initialFeed: makeFeedChain([p1, p2, p3]),
      initialPage: p1,
      seenIds: seen,
      lastBatchIds: ['v9', 'v10', 'v11', 'v12'],
      maxContinuations: 3,
      extractPage: feed => feed.page,
    })

    expect(result.page.items.length).toBeGreaterThan(0)
    expect(result.page.items.length).toBe(p1.items.length)
    expect(result.page.items.some(v => !['v9', 'v10', 'v11', 'v12'].includes(v.id))).toBe(true)
  })

  it('promotes unseen videos first without calling getContinuation when overlap is below 50%', async () => {
    const p1 = makePage(['seen1', 'new1', 'new2', 'new3'])
    const spy = vi.fn(async () => makeFeedChain([makePage(['extra'])]))
    const initialFeed = { page: p1, has_continuation: true, getContinuation: spy }

    const result = await selectFreshHomeFeed({
      initialFeed,
      initialPage: p1,
      seenIds: ['seen1'],
      maxContinuations: 3,
      extractPage: feed => feed.page,
    })

    expect(spy).not.toHaveBeenCalled()
    expect(result.page.items.map(v => v.id)).toEqual(['new1', 'new2', 'new3', 'seen1'])
    expect(result.finalFeed).toBe(initialFeed)
  })

  it('puts unseen Shorts first even when the videos or the Shorts are the only fresh items', async () => {
    for (const ids of [[], ['fresh'], ['seen1', 'fresh', 'seen2']]) {
      const initialPage = { ...makePage(ids), shorts: videos(['seen3', 'new-short', 'seen4']) }
      const { page } = await selectFreshHomeFeed({
        initialFeed: makeFeedChain([initialPage]), initialPage, seenIds: ['seen1', 'seen2', 'seen3', 'seen4'],
        extractPage: feed => feed.page,
      })
      expect(page.shorts.map(short => short.id)).toEqual(['new-short', 'seen3', 'seen4'])
      if (ids.length) expect(page.items[0]?.id).toBe('fresh')
    }
  })

  it('rotates a repeated shelf when YouTube has no new Shorts, without dropping the only choices', async () => {
    const initialPage = { ...makePage(['video']), shorts: videos(['a', 'b', 'c', 'd']) }
    const { page } = await selectFreshHomeFeed({
      initialFeed: makeFeedChain([initialPage]), initialPage, seenIds: ['a', 'b', 'c', 'd'],
      extractPage: feed => feed.page,
    })
    expect(page.shorts[0]?.id).not.toBe('a')
    expect(page.shorts.map(short => short.id).sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('falls back cleanly to page 1 when getContinuation throws', async () => {
    const p1 = makePage(['v1', 'v2', 'v3', 'v4'])
    const p2 = makePage(['v5', 'v6', 'v7', 'v8'])
    const initialFeed = makeFeedChain([p1, p2], 1)

    const result = await selectFreshHomeFeed({
      initialFeed,
      initialPage: p1,
      seenIds: ['v1', 'v2', 'v3', 'v4'],
      maxContinuations: 3,
      extractPage: feed => feed.page,
    })

    expect(result.page.items.map(v => v.id)).toEqual(['v1', 'v2', 'v3', 'v4'])
  })
})

describe('createSessionHomeSeenStore', () => {
  it('resets stored IDs when scope changes', () => {
    const storage = memoryStorage()
    let scope = 'out::'
    const store = createSessionHomeSeenStore(() => scope, storage)

    store.write(['v1', 'v2'])
    expect(store.read()).toEqual(['v1', 'v2'])
    expect(storage.raw.has(HOME_SEEN_KEY)).toBe(true)

    scope = 'in:0:UC123'
    expect(store.read()).toEqual([])
    store.write(['a1'])
    expect(store.read()).toEqual(['a1'])
  })
})

describe('createYoutubeSource homeSeen integration', () => {
  it('lets a granted interface read recommendations without rotating built-in Home or sharing cursors', async () => {
    const storage = memoryStorage()
    const homeSeen = createSessionHomeSeenStore(() => 'in::', storage)
    let signedIn = true
    const feed = (id: string) => ({
      videos: [{ type: 'Video', video_id: id, title: { toString: () => 'Video ' + id },
        author: { id: 'UC1', name: 'Maker' }, thumbnails: [] }],
      has_continuation: id === 'first',
      getContinuation: async (): Promise<unknown> => feed('second'),
    })
    const getHomeFeed = vi.fn(async () => feed('first'))
    const source = createYoutubeSource({
      fetch: globalThis.fetch, homeSeen, signedIn: () => signedIn,
      createClient: async () => ({ session: { logged_in: true }, getHomeFeed }) as never,
    })
    const first = await source.home(undefined, undefined, 'interface')
    expect(first.items.map(v => v.id)).toEqual(['first'])
    expect(first.cursor).toBeTruthy()
    expect(homeSeen.read()).toEqual([])
    await expect(source.home(undefined, first.cursor)).rejects.toThrow()
    const more = await source.home(undefined, first.cursor, 'interface')
    expect(more.items.map(v => v.id)).toEqual(['second'])
    expect(homeSeen.read()).toEqual([])
    const normal = await source.home()
    expect(normal.items.map(v => v.id)).toEqual(['first'])
    expect(homeSeen.read()).toEqual(['first'])
    await expect(source.home(undefined, normal.cursor, 'interface')).rejects.toThrow()
    signedIn = false
    await expect(source.home(undefined, undefined, 'interface')).rejects.toThrow()
    await expect(source.home(undefined, first.cursor, 'interface')).rejects.toThrow()
    expect(getHomeFeed).toHaveBeenCalledTimes(2)
  })

  it('serves unseen continuation videos on repeated unfiltered home() calls and continues past them', async () => {
    const storage = memoryStorage()
    const homeSeen = createSessionHomeSeenStore(() => 'out::', storage)
    const videoRenderer = (id: string) => ({
      type: 'Video',
      video_id: id,
      title: { toString: () => `Video ${id}` },
      author: { id: 'UC1', name: 'Channel 1' },
      thumbnails: [],
    })
    const makeHomeFeed = (page: number): unknown => {
      const ids = page === 1 ? ['v1', 'v2', 'v3', 'v4'] : page === 2 ? ['v5', 'v6', 'v7', 'v8'] : ['v9', 'v10', 'v11', 'v12']
      return {
        filters: page === 1 ? ['All', 'Music'] : [],
        videos: ids.map(videoRenderer),
        has_continuation: page < 3,
        getContinuation: async () => makeHomeFeed(page + 1),
      }
    }

    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      homeSeen,
      createClient: async () => ({
        session: { logged_in: false },
        actions: { execute: async () => ({ data: {} }) },
        getHomeFeed: async () => makeHomeFeed(1),
      }) as never,
    })

    const first = await source.home()
    expect(first.items.map(v => v.id)).toEqual(['v1', 'v2', 'v3', 'v4'])

    const second = await source.home()
    expect(second.items.map(v => v.id)).toEqual(['v5', 'v6', 'v7', 'v8'])
    expect(second.cursor).toBeTruthy()

    const pageAfterSecond = await source.home(undefined, second.cursor)
    expect(pageAfterSecond.items.map(v => v.id)).toEqual(['v9', 'v10', 'v11', 'v12'])
    expect(homeSeen.read().slice(-4)).toEqual(['v9', 'v10', 'v11', 'v12'])
  })
})
