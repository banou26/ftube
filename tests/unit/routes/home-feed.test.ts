import type { HomeFeedPage } from '../../../src/routes/home-feed'

import { describe, expect, it } from 'vite-plus/test'

import { matchesFeedViewFilter } from '../../../src/feeds/filter'
import { DEFAULT_FEED_VIEW_SETTINGS } from '../../../src/feeds/settings'
import { homeFeedFilters, homeFeedPages } from '../../../src/routes/home-feed'

const feedPage = (cursor: string, shorts: string[]): HomeFeedPage => ({
  items: [],
  shorts: shorts.map(id => ({ id, title: id })),
  chips: [],
  cursor,
})

const shortIds = (feed: ReturnType<typeof homeFeedPages>) => feed.shorts.map(entry => entry.items.map(short => short.id))

describe('home feed pages', () => {
  const loaded = [feedPage('c1', ['s1']), feedPage('c2', ['s2'])]

  it('adds the page in hand after the loaded ones', () => {
    const page = feedPage('c3', ['s3'])
    const feed = homeFeedPages(loaded, page)
    expect(feed.videos).toEqual([...loaded, page])
    expect(shortIds(feed)).toEqual([['s1'], ['s2'], ['s3']])
    expect(feed.shorts.map(entry => entry.cursor)).toEqual(['c1', 'c2', 'c3'])
  })

  it('keeps the loaded videos and shorts when a continuation fails', () => {
    const feed = homeFeedPages(loaded, undefined)
    expect(feed.videos).toEqual(loaded)
    expect(shortIds(feed)).toEqual([['s1'], ['s2']])
  })
})

describe('Home Shorts visibility', () => {
  const dismissed = { videos: new Set(['dismissed']), channels: new Set<string>() }
  const mixedPage = (cursor: string): HomeFeedPage => ({
    ...feedPage(cursor, ['shelf-' + cursor]),
    items: [
      { id: 'video-' + cursor, title: 'Short regular video', durationSeconds: 15, badges: [] },
      { id: 'short-' + cursor, title: 'A Short', isShort: true, badges: [] },
    ],
  })
  const feed = homeFeedPages([mixedPage('one')], mixedPage('two'))

  it.each([
    { global: false, home: false, hidden: false },
    { global: false, home: true, hidden: true },
    { global: true, home: false, hidden: true },
    { global: true, home: true, hidden: true },
  ])('filters inline and shelf Shorts on every page with global=$global and home=$home', ({ global, home, hidden }) => {
    const settings = structuredClone(DEFAULT_FEED_VIEW_SETTINGS)
    settings.hide.homeShorts = home
    const { keepsVideo, keepsShort } = homeFeedFilters(settings, global, dismissed)
    const videos = feed.videos.flatMap(page => page.items.filter(keepsVideo)).map(item => item.id)
    const shorts = feed.shorts.flatMap(page => page.items.filter(keepsShort)).map(item => item.id)
    expect(videos).toEqual(hidden ? ['video-one', 'video-two'] : ['video-one', 'short-one', 'video-two', 'short-two'])
    expect(shorts).toEqual(hidden ? [] : ['shelf-one', 'shelf-two'])
    expect(matchesFeedViewFilter({ isShort: true }, settings, global)).toBe(!global)
  })

  it('respects active No Shorts filters, blocklists and dismissals without changing Home preferences', () => {
    const settings = structuredClone(DEFAULT_FEED_VIEW_SETTINGS)
    settings.blockedKeywords = ['spoiler']
    settings.customFilters = [{
      id: 'long', name: 'Long form', hideShorts: true, keyword: '', durationPreset: 'any', uploadDate: 'any',
    }]
    const shelf = feedPage('one', ['dismissed', 'spoiler', 'allowed']).shorts
    settings.activeCustomFilterIds = ['long']
    const active = homeFeedFilters(settings, false, dismissed)
    expect(shelf.filter(active.keepsShort)).toEqual([])
    expect(mixedPage('one').items.filter(active.keepsVideo).map(video => video.id)).toEqual(['video-one'])
    settings.activeCustomFilterIds = []
    expect(shelf.filter(homeFeedFilters(settings, false, dismissed).keepsShort).map(item => item.id)).toEqual(['allowed'])
    expect(settings.hide.homeShorts).toBe(false)
  })
})
