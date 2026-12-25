import { describe, expect, it } from 'vite-plus/test'

import { DEFAULT_FEED_VIEW_SETTINGS } from '../../../src/feeds/settings'
import { channelMatches } from '../../../src/routes/channel-matches'

const channel = { id: 'UCcreator', name: 'Home' }
const other = { id: 'UCother', name: 'Home' }
const none = { videos: [], playlists: [] }
const options = {
  channel, kind: 'All' as const, query: 'a+b', newest: false, hideShorts: false, settings: DEFAULT_FEED_VIEW_SETTINGS,
}

describe('channel search', () => {
  it('keeps literal matching, relevance, local source ownership and native metadata-only hits separate', () => {
    const results = channelMatches(
      { videos: [{ id: 'video', title: 'Upstream title', badges: [] }], playlists: [] },
      {
        videos: [{ id: 'video', title: 'A+B', badges: [] }, { id: 'local', title: 'AB', badges: [] }],
        playlists: [{ id: 'playlist', title: 'A+B lessons', channel }, { id: 'other', title: 'A+B', channel: other }],
      },
      [{ id: 'video', text: 'A+B', author: channel, runs: [] }, { id: 'other', text: 'A+B', author: other, runs: [] }],
      options,
    )
    expect(results.map(result => result.kind)).toEqual(['Posts', 'Playlists', 'Videos'])
  })

  it('keeps the Shorts and blocklist rules on each source, including attachments, without mutating the source', () => {
    const items = [{ id: 'a', title: 'A+B', isShort: true, badges: [] }, { id: 'b', title: 'A+B unlisted', badges: [] }]
    const settings = { ...options.settings, blockedKeywords: ['unlisted'] }
    const results = channelMatches(
      { videos: items, playlists: [{ id: 'p', title: 'A+B unlisted' }] }, none,
      [{ id: 'x', text: 'A+B', runs: [], attachedVideo: { id: 'short', title: 'short', isShort: true } }],
      { ...options, hideShorts: true, settings },
    )
    expect(results).toEqual([])
    expect(items).toHaveLength(2)
    expect(channelMatches({ videos: items, playlists: [] }, none, [], { ...options, query: '  ' })).toEqual([])
  })

  // @veritasium's search for "light" finds "Controversies and misconceptions" (2026-12-25)
  it('keeps a playlist that YouTube found by more than its title, and asks the word of one from the Playlists tab', () => {
    const playlist = (id: string) => ({ id, title: 'Controversies and misconceptions', channel })
    expect(channelMatches({ videos: [], playlists: [playlist('found')] }, { videos: [], playlists: [playlist('listed')] }, [], options))
      .toEqual([{ kind: 'Playlists', playlist: playlist('found') }])
  })
})
