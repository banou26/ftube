import { describe, expect, it, vi } from 'vite-plus/test'
import { Parser } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { historyVideos } from '../../../../src/sources/youtube/history'

const shelf = Parser.parseItem({
  reelShelfRenderer: {
    title: { simpleText: 'Shorts' },
    items: [
      { reelItemRenderer: { videoId: 'first', headline: { simpleText: 'Legacy short' } } },
      { shortsLockupViewModel: {
        onTap: { reelWatchEndpoint: { videoId: 'second' } },
        overlayMetadata: { primaryText: { content: 'A second short' } },
      } },
    ],
  },
} as never)

describe('History source', () => {
  it('keeps a reel shelf under its watch day alongside ordinary videos', async () => {
    const contents = [shelf, { type: 'Video', id: 'other', title: 'Regular' }]
    const source = createYoutubeSource({
      fetch: vi.fn(),
      createClient: async () => ({
        session: { logged_in: true },
        getHistory: async () => ({ sections: [{ header: { title: 'Yesterday' }, contents }] }),
      }) as never,
    })
    const page = await source.history()
    expect(page.sections).toHaveLength(1)
    expect(page.sections[0]?.title).toBe('Yesterday')
    expect(page.sections[0]?.items.map(({ id, isShort }) => [id, isShort])).toEqual([
      ['first', true], ['second', true], ['other', undefined],
    ])
    expect(historyVideos(contents)).toEqual(page.sections[0]?.items)
  })
})
