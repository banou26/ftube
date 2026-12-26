import { describe, expect, it, vi } from 'vite-plus/test'
import { Mixins } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'

const post = (id: string, attachment?: object) => ({
  backstagePostRenderer: {
    postId: id,
    authorText: { runs: [{ text: 'Test studio', navigationEndpoint: { browseEndpoint: { browseId: 'UCstudio' } } }] },
    contentText: { runs: [{ text: 'Update ' + id }] },
    publishedTimeText: { simpleText: '2 hours ago' },
    ...(attachment ? { backstageAttachment: attachment } : {}),
  },
})

const feed = (contents: object[]) => new Mixins.Feed({} as never, {
  data: {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{ tabRenderer: {
          selected: true,
          content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents } }] } },
        } }],
      },
    },
  },
} as never)

describe('channel posts in feeds', () => {
  it('reads Home posts from the same two pages as the recommendations', async () => {
    const first = feed([post('first')])
    const second = feed([post('next')])
    const getContinuation = vi.fn(async () => second)
    const getHomeFeed = vi.fn(async () => ({
      videos: first.videos, posts: first.posts, memo: first.memo, has_continuation: true, getContinuation,
    }))
    const source = createYoutubeSource({
      fetch: vi.fn(),
      createClient: async () => ({ session: { logged_in: true }, getHomeFeed }) as never,
    })
    const home = await source.home()
    expect(home.posts).toMatchObject([{ id: 'first', text: 'Update first', author: { id: 'UCstudio' } }])
    expect(home.cursor).toBeTruthy()
    expect((await source.home(undefined, home.cursor)).posts).toMatchObject([{ id: 'next' }])
    expect(getHomeFeed).toHaveBeenCalledTimes(1)
    expect(getContinuation).toHaveBeenCalledTimes(1)
  })

  it('uses the same browse and continuation for video, text, image and poll updates', async () => {
    const image = 'https://example.invalid/post.jpg'
    const first = feed([
      { gridVideoRenderer: { videoId: 'demo', title: { simpleText: 'Demo' }, thumbnail: { thumbnails: [] }, thumbnailOverlays: [] } },
      post('text'),
      post('image', { backstageImageRenderer: { image: { thumbnails: [{ url: image, width: 480 }] } } }),
    ])
    const second = feed([post('poll', { pollRenderer: {
      choices: [{ text: { simpleText: 'Red' } }, { text: { simpleText: 'Blue' } }],
      totalVotes: { simpleText: '10 votes' },
    } })])
    const getContinuation = vi.fn(async () => second)
    const getSubscriptionsFeed = vi.fn(async () => ({
      videos: first.videos, posts: first.posts, memo: first.memo, has_continuation: true, getContinuation,
    }))
    const getChannel = vi.fn()
    const source = createYoutubeSource({
      fetch: vi.fn(),
      createClient: async () => ({ session: { logged_in: true }, getSubscriptionsFeed, getChannel }) as never,
    })
    const initial = await source.subscriptions()
    expect(initial.items.map(item => item.id)).toEqual(['demo'])
    expect(initial.posts).toMatchObject([
      { id: 'text', text: 'Update text', author: { id: 'UCstudio' }, publishedText: '2 hours ago' },
      { id: 'image', attachedImage: image },
    ])
    expect(initial.cursor).toBeTruthy()
    const later = await source.subscriptions(initial.cursor)
    expect(later.posts).toMatchObject([{ id: 'poll', poll: { choices: [{ text: 'Red' }, { text: 'Blue' }] } }])
    expect(getSubscriptionsFeed).toHaveBeenCalledTimes(1)
    expect(getContinuation).toHaveBeenCalledTimes(1)
    expect(getChannel).not.toHaveBeenCalled()
  })
})
