import type { ChannelShelf } from '../../../src/generated/graphql'

import { describe, expect, it } from 'vite-plus/test'

import { DEFAULT_FEED_VIEW_SETTINGS } from '../../../src/feeds/settings'
import { visibleChannelShelves } from '../../../src/routes/channel-rows'
import { categoryCards, musicTabs, trendingTabs } from '../../../src/routes/explore-shelves'

const video = (id: string) => ({ id, title: id, badges: [] })
const row = (title: string, ids: string[], extra: Partial<ChannelShelf> = {}): ChannelShelf => ({
  title,
  videos: ids.map(video),
  shorts: [],
  playlists: [],
  posts: [],
  channels: [],
  games: [],
  ...extra,
})

describe('Explore topic shelves', () => {
  it('mixes only identified trend shelves across topics, retaining source order without duplicates', () => {
    const tabs = trendingTabs({
      Music: [row('New This Week', ['release']), row('Artist On The Rise Trending', ['one', 'two'])],
      Gaming: [row('Featured', ['promo']), row('Trending videos', ['three', 'one', 'four'])],
      Sports: [row('Trending', ['five'])],
    })
    expect(tabs.map(tab => tab.label)).toEqual(['Now', 'Music', 'Gaming'])
    expect(tabs[0]?.items).toEqual(['one', 'three', 'five', 'two', 'four'].map(id => ({ video: video(id) })))
    expect(tabs[2]?.items).toEqual(['three', 'one', 'four'].map(id => ({ video: video(id) })))
  })

  it('writes views in one form, where YouTube has another on each topic\'s page', () => {
    const [now] = trendingTabs({
      Music: [row('Trending', [], { videos: [{ ...video('song'), viewCount: '3.7M', viewCountIcon: true, metaDelimiter: ' ' }] })],
      Gaming: [row('Trending', [], { videos: [{ ...video('game'), viewCount: '1.4M views' }], shorts: [{ ...video('short'), viewCount: '1 view' }] })],
      Sports: [row('Trending', [], { videos: [{ ...video('match'), viewCount: '1.7M', metaDelimiter: ' • ' }] })],
    })
    expect(now!.items).toEqual([
      { video: { ...video('song'), viewCount: '3.7M' } },
      { video: { ...video('game'), viewCount: '1.4M' } },
      { video: { ...video('match'), viewCount: '1.7M' } },
      { video: { ...video('short'), viewCount: '1', isShort: true } },
    ])
  })

  it('shows no trends for Hype, featured, recommendations, arbitrary text or missing rows', () => {
    expect(trendingTabs({
      Gaming: [row('Hype', ['one']), row('Recommended', ['two'])],
      Sports: [row('Featured', ['three']), row('Why this is trending', ['four'])],
      Music: [],
    })).toEqual([])
  })

  it('keeps a movie tab only for a matching source and removes hidden Shorts from every facet', () => {
    const mixed = [
      row('Trending movie trailers', ['trailer']),
      row('Trending videos', [], { shorts: [video('clip')], videos: [{ ...video('second'), isShort: true }] }),
    ]
    const tabs = (hidden: boolean) => trendingTabs({
      Music: [], Sports: [], Gaming: visibleChannelShelves(mixed, hidden, DEFAULT_FEED_VIEW_SETTINGS),
    })
    expect(tabs(false).map(tab => tab.label)).toEqual(['Now', 'Gaming', 'Movies', 'Shorts'])
    expect(tabs(false).at(-1)?.items).toHaveLength(2)
    expect(tabs(true).map(tab => tab.label)).toEqual(['Now', 'Gaming', 'Movies'])
    for (const tab of tabs(true)) expect(tab.items).toEqual([{ video: video('trailer') }])
  })

  it('uses Music’s actual New, playlist and Top Charts rows without inferring charts from popularity', () => {
    const list = { id: 'PLmusic', title: 'RELEASED' }
    const chart = { id: 'PLchart', title: 'Top songs' }
    const music = [
      row('New & Trending Songs', [], { playlists: [list] }),
      row('New This Week', ['release']),
      row('Today’s Biggest Hits', ['popular']),
    ]
    expect(musicTabs(music).map(tab => tab.label)).toEqual(['New', 'Playlists'])
    const tabs = musicTabs([...music, row('Top Charts', [], { playlists: [chart] })])
    expect(tabs).toEqual([
      { label: 'New', items: [{ video: video('release') }, { playlist: list }] },
      { label: 'Playlists', items: [{ playlist: list }, { playlist: chart }] },
      { label: 'Top Charts', items: [{ playlist: chart }] },
    ])
  })

  it('takes the first row with videos for the new music of a country whose rows have titles in its own language', () => {
    const list = { id: 'PLmusic', title: 'Neu' }
    const [releases] = musicTabs([
      row('New & Trending Songs', [], { playlists: [list] }),
      row('Die Neuesten Musikvideos', ['neu']),
      row('Livestreams', ['konzert']),
    ])
    expect(releases).toEqual({ label: 'New', items: [{ video: video('neu') }, { playlist: list }] })
  })

  it('keeps post-only News rows readable and limits each category preview', () => {
    const post = { id: 'post', text: 'Headline' }
    const news = row('Latest news posts', [], { posts: [post] })
    expect(categoryCards([news])).toEqual([{ post }])
    const cards = categoryCards([news, news, row('Live Now', Array.from({ length: 50 }, (_, i) => String(i)))])
    expect(cards).toHaveLength(16)
    expect(cards.slice(0, 2)).toEqual([{ post }, { video: video('0') }])
  })
})
