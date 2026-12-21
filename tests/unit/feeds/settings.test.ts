import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  addBlockedChannel,
  addBlockedKeyword,
  addCustomFeedFilter,
  DEFAULT_GRID_CARD_STYLE,
  DEFAULT_LIST_CARD_STYLE,
  feedCardCssVars,
  getFeedViewSettings,
  reloadFeedViewSettings,
  removeBlockedChannel,
  removeBlockedKeyword,
  removeCustomFeedFilter,
  resetFeedCardStyle,
  resetFeedViewSettings,
  setFeedLayout,
  subscribeFeedViewSettings,
  toggleCustomFeedFilter,
  updateFeedCardStyle,
  updateFeedHide,
  updateFeedViewSettings,
} from '../../../src/feeds/settings'

describe('feed view settings store', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => { store.clear() },
    })
    resetFeedViewSettings()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the default Subscriptions view separate from layout and accepts only known values', () => {
    for (const value of [undefined, 'oldest', true, 1, null]) {
      localStorage.setItem('yt-client:feed-view', JSON.stringify({ subscriptionsView: value }))
      expect(reloadFeedViewSettings().subscriptionsView).toBe('mixed')
    }
    setFeedLayout('subscriptions', 'list')
    updateFeedViewSettings({ subscriptionsView: 'timeline' })
    expect(reloadFeedViewSettings()).toMatchObject({ subscriptionsView: 'timeline', layouts: { subscriptions: 'list' } })
    expect(resetFeedViewSettings().subscriptionsView).toBe('mixed')
  })

  it('stores the Home Shorts choice independently of custom filters and defaults older settings to visible', () => {
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { live: true } }))
    expect(reloadFeedViewSettings().hide).toMatchObject({ homeShorts: false, live: true })
    const noShorts = addCustomFeedFilter({
      name: 'Long form', keyword: '', durationPreset: 'any', uploadDate: 'any', hideShorts: true,
    }).customFilters[0]!
    toggleCustomFeedFilter(noShorts.id)
    expect(getFeedViewSettings().hide.homeShorts).toBe(false)
    updateFeedHide({ homeShorts: true })
    toggleCustomFeedFilter(noShorts.id)
    expect(reloadFeedViewSettings().hide).toMatchObject({ homeShorts: true, live: true })
    expect(resetFeedViewSettings().hide.homeShorts).toBe(false)
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeShorts: 'yes' } }))
    expect(reloadFeedViewSettings().hide.homeShorts).toBe(false)
  })

  it('persists category visibility independently, defaulting older or malformed settings to hidden', () => {
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeMissed: 'yes', live: true } }))
    expect(reloadFeedViewSettings().hide).toMatchObject({ homeMissed: true, channelMissed: true, live: true })
    updateFeedHide({ homeMissed: false })
    expect(reloadFeedViewSettings().hide).toMatchObject({ homeMissed: false, channelMissed: true, live: true })
    updateFeedHide({ channelMissed: false })
    updateFeedHide({ homeMissed: true })
    expect(reloadFeedViewSettings().hide).toMatchObject({ homeMissed: true, channelMissed: false, live: true })
    expect(resetFeedViewSettings().hide).toMatchObject({ homeMissed: true, channelMissed: true })
  })

  it('stores the Home news shelf preference independently and defaults corrupted values to hidden', () => {
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeNews: 'yes', live: true } }))
    expect(reloadFeedViewSettings().hide).toMatchObject({
      homeNews: true,
      homeMissed: true,
      channelMissed: true,
      homeTopics: true,
      live: true,
    })
    updateFeedHide({ homeNews: false })
    expect(reloadFeedViewSettings().hide).toMatchObject({
      homeNews: false,
      homeMissed: true,
      channelMissed: true,
      homeTopics: true,
      live: true,
    })
    updateFeedHide({ homeNews: true })
    expect(reloadFeedViewSettings().hide.homeNews).toBe(true)
    updateFeedHide({ homeNews: false })
    expect(resetFeedViewSettings().hide.homeNews).toBe(true)
  })

  it('stores separate Grid and List layouts for Subscriptions, Channel Videos, and Home', () => {
    expect(getFeedViewSettings().layouts).toEqual({
      subscriptions: 'grid',
      channel: 'grid',
      posts: 'list',
      search: 'list',
      history: 'list',
      playlist: 'list',
      home: 'grid',
      other: 'grid',
    })

    setFeedLayout('subscriptions', 'list')
    expect(getFeedViewSettings().layouts.subscriptions).toBe('list')
    expect(getFeedViewSettings().layouts.channel).toBe('grid')

    setFeedLayout('channel', 'list')
    expect(getFeedViewSettings().layouts.channel).toBe('list')

    setFeedLayout('subscriptions', 'grid')
    expect(getFeedViewSettings().layouts.subscriptions).toBe('grid')
    expect(getFeedViewSettings().layouts.channel).toBe('list')

    reloadFeedViewSettings()
    expect(getFeedViewSettings().layouts).toMatchObject({ subscriptions: 'grid', channel: 'list' })
  })

  it('opens posts in a list for older settings and remembers a separate post layout', () => {
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ layouts: { channel: 'list' } }))
    expect(reloadFeedViewSettings().layouts.posts).toBe('list')
    setFeedLayout('posts', 'grid')
    expect(reloadFeedViewSettings().layouts).toMatchObject({ posts: 'grid', channel: 'list' })
    setFeedLayout('posts', 'list')
    setFeedLayout('channel', 'grid')
    expect(reloadFeedViewSettings().layouts).toMatchObject({ posts: 'list', channel: 'grid' })
  })

  it('keeps search layout independent of the other surfaces across reloads', () => {
    localStorage.setItem('yt-client:feed-view', JSON.stringify({ layouts: { posts: 'grid', channel: 'list' } }))
    expect(reloadFeedViewSettings().layouts.search).toBe('list')
    setFeedLayout('search', 'grid')
    expect(reloadFeedViewSettings().layouts).toMatchObject({ search: 'grid', posts: 'grid', channel: 'list' })
    setFeedLayout('posts', 'list')
    expect(reloadFeedViewSettings().layouts.search).toBe('grid')
  })

  it('keeps independent layout choices for History and playlists', () => {
    setFeedLayout('history', 'grid')
    expect(reloadFeedViewSettings().layouts).toMatchObject({ history: 'grid', playlist: 'list' })
    setFeedLayout('playlist', 'grid')
    setFeedLayout('history', 'list')
    expect(reloadFeedViewSettings().layouts).toMatchObject({ history: 'list', playlist: 'grid' })
  })

  it('edits and resets Grid and List card styles independently', () => {
    updateFeedCardStyle('list', {
      thumbSize: 300,
      thumbPosition: 'end',
      cardWidth: 960,
      listColumns: 3,
      titleSize: 20,
      titleColor: '#3ea6ff',
      boldTitle: true,
      font: 'serif',
      metaColor: '#cccccc',
      descriptionLines: 3,
      rowGap: 24,
      cornerRadius: 4,
    })

    const listVars = feedCardCssVars('list', getFeedViewSettings().cardStyles.list)
    expect(listVars).toEqual({
      '--feed-list-thumb-width': '300px',
      '--feed-list-max-width': '960px',
      '--feed-list-columns': '3',
      '--feed-row-gap': '24px',
      '--feed-title-size': '20px',
      '--feed-title-weight': '700',
      '--feed-title-color': '#3ea6ff',
      '--feed-meta-color': '#cccccc',
      '--feed-font-family': "Georgia, Cambria, 'Times New Roman', serif",
      '--feed-thumb-radius': '4px',
    })

    // Default Grid remains untouched so existing grid card geometry does not shift.
    expect(feedCardCssVars('grid', DEFAULT_GRID_CARD_STYLE)).toEqual({})

    resetFeedCardStyle('list')
    expect(getFeedViewSettings().cardStyles.list).toEqual(DEFAULT_LIST_CARD_STYLE)
  })

  it('manages blocked keywords, blocked channels, and custom filter buttons cleanly', () => {
    addBlockedKeyword('Clickbait')
    addBlockedKeyword('clickbait')
    expect(getFeedViewSettings().blockedKeywords).toEqual(['Clickbait'])
    removeBlockedKeyword('CLICKBAIT')
    expect(getFeedViewSettings().blockedKeywords).toEqual([])

    addBlockedChannel('@noisy')
    expect(getFeedViewSettings().blockedChannels).toEqual(['@noisy'])
    removeBlockedChannel('@noisy')
    expect(getFeedViewSettings().blockedChannels).toEqual([])

    const afterAdd = addCustomFeedFilter({
      name: 'Short Podcasts',
      keyword: 'podcast',
      durationPreset: 'under4',
      uploadDate: 'week',
    })
    expect(afterAdd.customFilters).toHaveLength(1)
    const id = afterAdd.customFilters[0]!.id

    toggleCustomFeedFilter(id)
    expect(getFeedViewSettings().activeCustomFilterIds).toEqual([id])
    removeCustomFeedFilter(id)
    expect(getFeedViewSettings().customFilters).toEqual([])
    expect(getFeedViewSettings().activeCustomFilterIds).toEqual([])

    const reversedCustom = addCustomFeedFilter({
      name: 'Mid Length',
      keyword: '',
      durationPreset: 'custom',
      minMinutes: 20,
      maxMinutes: 5,
      uploadDate: 'any',
    })
    expect(reversedCustom.customFilters[0]).toMatchObject({ minMinutes: 5, maxMinutes: 20 })
  })

  it('coerces corrupted localStorage values without throwing', () => {
    const listener = vi.fn()
    const stop = subscribeFeedViewSettings(listener)
    localStorage.setItem('yt-client:feed-view', '{"layouts":{"subscriptions":"bogus"},"cardStyles":{"list":{"thumbSize":9999,"listColumns":99,"titleColor":"not-a-hex"}}}')
    const recovered = reloadFeedViewSettings()
    expect(recovered.layouts.subscriptions).toBe('grid')
    expect(recovered.cardStyles.list.thumbSize).toBe(420)
    expect(recovered.cardStyles.list.listColumns).toBe(4)
    expect(recovered.cardStyles.list.titleColor).toBe('')
    stop()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('reads newer storage written by another tab before mutating so dismissals are not clobbered', () => {
    setFeedLayout('home', 'grid')
    const raw = JSON.parse(localStorage.getItem('yt-client:feed-view')!)
    raw.hide.homeMissed = true
    localStorage.setItem('yt-client:feed-view', JSON.stringify(raw))

    // A separate tab mutates an unrelated setting before handling a storage event.
    setFeedLayout('home', 'list')
    expect(getFeedViewSettings().hide.homeMissed).toBe(true)
    expect(getFeedViewSettings().layouts.home).toBe('list')
    expect(JSON.parse(localStorage.getItem('yt-client:feed-view')!).hide.homeMissed).toBe(true)
  })

  it('updates subscribers on cross-tab storage events without writing back to localStorage', async () => {
    vi.resetModules()
    const events = new EventTarget()
    let raw: string | null = null
    const storage = {
      getItem: () => raw,
      setItem: vi.fn((_key: string, value: string) => { raw = value }),
      removeItem: vi.fn(() => { raw = null }),
      clear: vi.fn(() => { raw = null }),
    }
    vi.stubGlobal('window', events)
    vi.stubGlobal('localStorage', storage)
    const feedSettings = await import('../../../src/feeds/settings')
    const listener = vi.fn()
    const stop = feedSettings.subscribeFeedViewSettings(listener)
    const dispatch = (nextRaw: string | null, key: string | null = 'yt-client:feed-view', storageArea: unknown = storage) => {
      if (storageArea === storage && (key === null || key === 'yt-client:feed-view')) raw = nextRaw
      events.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: nextRaw, storageArea }))
    }

    dispatch(JSON.stringify({ hide: { homeMissed: false } }))
    expect(feedSettings.getFeedViewSettings().hide.homeMissed).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(storage.setItem).not.toHaveBeenCalled()

    // Duplicate event or unrelated key/area does not notify again or write back.
    dispatch(JSON.stringify({ hide: { homeMissed: false } }))
    dispatch(JSON.stringify({ hide: { homeMissed: true } }), 'other-key')
    dispatch(JSON.stringify({ hide: { homeMissed: true } }), 'yt-client:feed-view', {})
    expect(listener).toHaveBeenCalledTimes(1)

    // A change this tab read before its event came is still told, and as one made elsewhere.
    raw = JSON.stringify({ hide: { homeMissed: false, live: true } })
    expect(feedSettings.getFeedViewSettings().hide.live).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    dispatch(raw)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(listener.mock.calls.map(([, elsewhere]) => elsewhere)).toEqual([true, true])

    // Clearing all storage resets to defaults and notifies subscribers.
    dispatch(null, null)
    expect(feedSettings.getFeedViewSettings().hide.homeMissed).toBe(true)
    expect(listener).toHaveBeenCalledTimes(3)
    expect(storage.setItem).not.toHaveBeenCalled()

    // A save made here says so, and keeps an option that a newer build added.
    raw = JSON.stringify({ hide: { live: true, later: true }, addedLater: 1 })
    feedSettings.updateFeedHide({ live: false })
    expect(listener.mock.calls.at(-1)![1]).toBe(false)
    expect(JSON.parse(raw)).toMatchObject({ hide: { live: false, later: true }, addedLater: 1 })
    stop()
  })
})
