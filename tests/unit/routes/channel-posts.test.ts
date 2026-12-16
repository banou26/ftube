import { describe, expect, it } from 'vite-plus/test'

import { orderChannelPosts } from '../../../src/routes/channel-posts'

describe('channel Posts order', () => {
  const latest = { id: 'latest', publishedText: 'Just now', voteCountText: '13' }
  const older = { id: 'older', publishedText: '3 weeks ago (edited)', voteCountText: '1,201' }
  const unknown = { id: 'unknown', publishedText: null, voteCountText: null }
  const oldest = { id: 'oldest', publishedText: 'il y a 2 mois', voteCountText: '1.2K' }
  const tie = { id: 'tie', publishedText: '2か月前', voteCountText: '1.2K' }
  const popular = { id: 'popular', publishedText: '3d ago', voteCountText: '4.1M' }
  const first = [latest, older, unknown]
  const all = [...first, oldest, tie, popular]

  it('orders all loaded pages by readable dates, leaving ties stable and missing dates last', () => {
    expect(orderChannelPosts(first, 'Oldest')).toEqual([older, latest, unknown])
    expect(orderChannelPosts(all, 'Oldest')).toEqual([oldest, tie, older, popular, latest, unknown])
  })

  it('uses compact like counts and preserves the source order and card data', () => {
    const sorted = orderChannelPosts(all, 'Popular')
    expect(sorted).toEqual([popular, older, oldest, tie, latest, unknown])
    expect(sorted[0]).toBe(popular)
    expect(orderChannelPosts(all, 'Latest')).toBe(all)
    expect(all).toEqual([latest, older, unknown, oldest, tie, popular])
  })
})
