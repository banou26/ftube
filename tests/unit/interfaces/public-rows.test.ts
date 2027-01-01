import type { SourceChannelPage, SourceChannelShelf, SourceHashtagPage, SourceSearchPage, SourceVideo } from '../../../src/sources/types'

import { describe, expect, it, vi } from 'vite-plus/test'

import { DEFAULT_FEED_VIEW_SETTINGS } from '../../../src/feeds/settings'
import { watchedPercent } from '../../../src/history/watched'
import { exploreVideos, hashtagVideos, searchVideos } from '../../../src/interfaces/public-rows'

vi.mock('../../../src/history/watched', () => ({ watchedPercent: vi.fn(() => 100) }))

const video = (id: string, fields: Partial<SourceVideo> = {}): SourceVideo => ({ id, title: id, badges: [], ...fields })
const channel = { id: 'UCtopic', name: 'Topic' }
const shelf = (title: string, videos: SourceVideo[], shorts: SourceVideo[] = []): SourceChannelShelf => ({
  title, videos, shorts, playlists: [], channels: [], games: [], posts: [],
})
const topic = (shelves?: SourceChannelShelf[], items: SourceVideo[] = []): SourceChannelPage => ({
  channel, home: shelves && { shelves }, videos: { items, playlists: [] },
  tab: shelves ? 'HOME' : 'VIDEOS', availableTabs: [], sortMenu: false, sortOptions: [], filterOptions: [],
})
const hashtag = (items: SourceVideo[]): SourceHashtagPage => ({
  tag: 'technology', title: '#technology', tab: 'ALL', availableTabs: ['ALL'], items,
})
const search = (results: SourceSearchPage['results']): SourceSearchPage => ({ results, refinements: [] })
const settings = () => structuredClone(DEFAULT_FEED_VIEW_SETTINGS)
const ids = (items: SourceVideo[]) => items.map(item => item.id)

describe('public interface video rows', () => {
  it('keeps the first visible copy across Search rows, defers related shelves and omits recommendations', () => {
    const page = search([
      { kind: 'shelf', ...shelf('Similar', [video('related'), video('first')]), subtitle: 'People also search for' },
      { kind: 'channel', ...channel },
      { kind: 'shelf', ...shelf('People also watched', [video('rec'), video('second')]) },
      { kind: 'video', ...video('first', { title: 'Recommended for you' }) },
      { kind: 'playlist', id: 'list', title: 'My playlist', mixVideoId: 'mix' },
      { kind: 'card', channel, videos: [video('first'), video('second', { title: 'First visible' })] },
      { kind: 'shelf', ...shelf('Latest', [video('second'), video('third')], [video('short')]) },
      { kind: 'shelf', ...shelf('Mix', [video('hidden')]), subtitle: 'You might also like' },
    ])
    const rows = searchVideos(page, false, settings())
    expect(ids(rows)).toEqual(['first', 'second', 'third', 'short', 'related'])
    expect(rows[1]?.title).toBe('First visible')
    expect(rows[3]?.isShort).toBe(true)
    expect(ids(searchVideos(page, true, settings()))).toEqual(['first', 'second', 'third', 'related'])
  })

  it('checks the Search card channel even when its videos have no byline', () => {
    const rules = settings()
    rules.blockedChannels = ['@hidden']
    const page = search([
      { kind: 'card', channel: { ...channel, handle: 'Hidden' }, videos: [video('uncredited')] },
      { kind: 'card', channel, videos: [video('ok'), video('collab', { collaborators: [{ ...channel, handle: '@hidden' }] })] },
    ])
    expect(ids(searchVideos(page, false, rules))).toEqual(['ok'])
  })

  it('uses Explore shelf order, deduplicates mixed Shorts and skips posts and the channel tab behind Home', () => {
    const short = video('short')
    const mixed = shelf('Latest', [video('first'), video('short', { isShort: true })], [short, video('another')])
    mixed.posts.push({ id: 'post', text: 'Pinned', attachedVideo: video('attachment') })
    mixed.playlists.push({ id: 'playlist', title: 'Mix', mixVideoId: 'mix' })
    const page = topic([mixed, shelf('Next', [video('first'), video('last')])], [video('other tab')])
    const rows = exploreVideos(page, false, settings())
    expect(ids(rows)).toEqual(['first', 'short', 'another', 'last'])
    expect(rows[2]?.isShort).toBe(true)
    expect(ids(exploreVideos(page, true, settings()))).toEqual(['first', 'last'])
    expect(short.isShort).toBeUndefined()
    expect(exploreVideos(topic([], [video('other tab')]), false, settings())).toEqual([])
  })

  it('filters mixed cards, collaborators, keywords and shelf headings in all applicable views', () => {
    const rules = settings()
    rules.blockedChannels = ['UCblocked']
    rules.blockedKeywords = ['unwanted']
    rules.hide.live = rules.hide.mostRelevant = true
    const blocked = { id: 'UCblocked', name: 'Collaborator' }
    const items = [
      video('live', { isLive: true }), video('ok'), video('collab', { collaborators: [blocked] }),
      video('key', { descriptionSnippet: 'UNWANTED term' }), video('short', { isShort: true }),
      video('dup', { channel: blocked }), video('dup'), video('ok'),
    ]
    const latest = shelf('Latest', items, [video('blocked short', { channel: blocked })])
    const hidden = shelf('Most relevant', [video('hidden')])
    const results = search([
      { ...latest, kind: 'shelf' }, { ...hidden, kind: 'shelf' }, { kind: 'video', ...video('blocked', { channel: blocked }) },
    ])
    for (const rows of [
      searchVideos(results, true, rules), exploreVideos(topic([hidden, latest]), true, rules),
      exploreVideos(topic(undefined, items), true, rules), hashtagVideos(hashtag(items), true, rules),
    ]) expect(ids(rows)).toEqual(['ok', 'dup'])
    expect(ids(exploreVideos(topic([latest]), false, rules))).toEqual(['ok', 'short', 'dup'])
    expect(exploreVideos({ ...topic(undefined, items), channel: blocked }, false, rules)).toEqual([])
  })

  it('treats every item of a Shorts tab as a Short even if its individual flag is absent', () => {
    const items = [video('short'), video('short')]
    const page = { ...hashtag(items), tab: 'SHORTS' as const }
    expect(hashtagVideos(page, true, settings())).toEqual([])
    expect(hashtagVideos(page, false, settings())).toEqual([video('short', { isShort: true })])
    expect(exploreVideos({ ...topic(undefined, items), tab: 'SHORTS' }, true, settings())).toEqual([])
  })

  it('never consults private history or uses progress to remove videos in an anonymous view', () => {
    const rules = settings()
    rules.hide.watched = true
    const items = [video('with progress', { progressPercent: 100 }), video('without progress')]
    const page = search([
      { ...items[0]!, kind: 'video' }, { ...shelf('Latest', items), kind: 'shelf' },
      { kind: 'card', channel, videos: [video('card')] },
    ])
    expect(ids(searchVideos(page, false, rules))).toEqual(['with progress', 'without progress', 'card'])
    expect(exploreVideos(topic([shelf('Latest', items)]), false, rules)).toEqual(items)
    expect(exploreVideos(topic(undefined, items), false, rules)).toEqual(items)
    expect(hashtagVideos(hashtag(items), false, rules)).toEqual(items)
    expect(watchedPercent).not.toHaveBeenCalled()
    expect(rules.hide.watched).toBe(true)
  })
})
