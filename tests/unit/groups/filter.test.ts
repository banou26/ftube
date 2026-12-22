import { describe, expect, it } from 'vite-plus/test'

import { EMPTY_PAGES_LIMIT, emptyPagesInARow, matchesFilter } from '../../../src/groups/filter'
import { watchedStore } from '../../../src/history/watched'

const item = (id: string, channelId: string | undefined, extra: { isLive?: boolean, isShort?: boolean, progressPercent?: number } = {}) =>
  ({ id, channel: channelId ? { id: channelId } : undefined, ...extra })

const FEED = [
  item('a1', 'UCa'),
  item('b1', 'UCb'),
  item('a-live', 'UCa', { isLive: true }),
  item('a-short', 'UCa', { isShort: true }),
  item('a-watched', 'UCa', { progressPercent: 100 }),
  item('a-started', 'UCa', { progressPercent: 30 }),
  item('no-channel', undefined),
]

const ids = (filter: Parameters<typeof matchesFilter>[1]) =>
  FEED.filter(entry => matchesFilter(entry, filter)).map(entry => entry.id)

describe('subscriptions filter', () => {
  it('keeps everything with nothing chosen', () => {
    expect(ids({})).toEqual(FEED.map(entry => entry.id))
  })

  it('keeps only the channels of the chosen group', () => {
    expect(ids({ channelIds: new Set(['UCa']) })).toEqual(['a1', 'a-live', 'a-short', 'a-watched', 'a-started'])
    expect(ids({ channelIds: new Set() })).toEqual([])
  })

  it('hides live videos, Shorts, and watched ones but not those left part way', () => {
    expect(ids({ hideLive: true })).not.toContain('a-live')
    expect(ids({ hideShorts: true })).not.toContain('a-short')
    expect(ids({ hideWatched: true })).toEqual(['a1', 'b1', 'a-live', 'a-short', 'a-started', 'no-channel'])
    expect(ids({ channelIds: new Set(['UCa']), hideLive: true, hideShorts: true, hideWatched: true })).toEqual(['a1', 'a-started'])
  })

  it("hides what FTube's own history has as watched too, unless YouTube says otherwise", () => {
    for (const [id, seconds] of [['a1', 30], ['b1', 100], ['a-started', 100]] as const) {
      watchedStore.add({ id, title: id, durationSeconds: 100, seconds })
    }
    expect(ids({ hideWatched: true })).toEqual(['a1', 'a-live', 'a-short', 'a-started', 'no-channel'])
    watchedStore.settle({ videos: [], deleted: {} })
  })
})

describe('automatic paging', () => {
  const page = (...channelIds: string[]) => ({ items: channelIds.map((channelId, index) => item(`${channelId}-${index}`, channelId)) })
  const shortPage = (channelId: string) => ({ items: [item(`${channelId}-short`, channelId, { isShort: true })] })
  const group = { channelIds: new Set(['UCa']) }

  it('counts the newest pages in a row with no match', () => {
    expect(emptyPagesInARow([page('UCa'), page('UCb'), page('UCb')], group)).toBe(2)
    expect(emptyPagesInARow([page('UCb'), page('UCa', 'UCb')], group)).toBe(0)
    expect(emptyPagesInARow([page('UCa'), shortPage('UCa')], { ...group, hideShorts: true })).toBe(1)
    expect(emptyPagesInARow([], group)).toBe(0)
  })

  it('reaches the limit after five empty pages, and a match starts the count again', () => {
    const empty = Array.from({ length: EMPTY_PAGES_LIMIT }, () => page('UCb', 'UCc'))
    expect(EMPTY_PAGES_LIMIT).toBe(5)
    expect(emptyPagesInARow([page('UCa'), ...empty.slice(1)], group)).toBeLessThan(EMPTY_PAGES_LIMIT)
    expect(emptyPagesInARow([page('UCa'), ...empty], group)).toBe(EMPTY_PAGES_LIMIT)
    expect(emptyPagesInARow([...empty, page('UCa')], group)).toBe(0)
  })
})
