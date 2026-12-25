import { describe, expect, it } from 'vite-plus/test'

import { Parser, YT } from 'youtubei.js/web'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import tab from '../../fixtures/posts-tab-mkbhd.json'

/* A post that shares another one, in the shape of UgkxRpC9hsrTQtR9UA7Zul133SesD0IMmeJO as youtube.com sent it signed out
   on 2026-12-25, between the two posts of posts-tab-mkbhd.json: the picture of who shares it is no part of a name, and
   the likes and the comments are those of the post inside. */

const MKBHD = 'UCBJycsmduvYEL83R_U4JriQ'
const SHARING = 'UgkxSharing'
const ORIGINAL = 'UgkxOriginal'

const channel = (text: string, browseId: string) => ({ runs: [{ text, navigationEndpoint: { browseEndpoint: { browseId } } }] })
const vote = (action: string) => ({ toggleButtonRenderer: { defaultServiceEndpoint: { performCommentActionEndpoint: { action } } } })
const sharing = {
  sharedPostRenderer: {
    postId: SHARING,
    displayName: channel('Marques Brownlee', MKBHD),
    thumbnail: { thumbnails: [{ url: 'https://yt3.example/mkbhd', width: 76, height: 76 }] },
    content: { runs: [{ text: 'new car just dropped' }] },
    publishedTimeText: { runs: [{ text: 'shared 6 days ago' }] },
    originalPost: {
      backstagePostRenderer: {
        postId: ORIGINAL,
        authorText: channel('Auto Focus', 'UC2J-0g_nxlwcD9JBK1eTleQ'),
        authorThumbnail: { thumbnails: [{ url: 'https://yt3.example/auto-focus', width: 76, height: 76 }] },
        contentText: { runs: [{ text: 'The review is up' }] },
        publishedTimeText: { runs: [{ text: '6 days ago' }] },
        voteCount: { simpleText: '250' },
        voteStatus: 'INDIFFERENT',
        backstageAttachment: {
          backstageImageRenderer: { image: { thumbnails: [{ url: 'https://yt3.example/car', width: 360, height: 360 }] } },
        },
        actionButtons: {
          commentActionButtonsRenderer: {
            likeButton: vote('LIKE_ORIGINAL'),
            dislikeButton: vote('DISLIKE_ORIGINAL'),
            replyButton: { buttonRenderer: { text: { simpleText: '58' }, accessibility: { label: '58 comments' } } },
          },
        },
      },
    },
  },
}

const answer = () => {
  const page = structuredClone(tab)
  const threads: unknown[] = page.contents.twoColumnBrowseResultsRenderer.tabs[0]!.tabRenderer.content.sectionListRenderer.contents[0]!.itemSectionRenderer.contents
  threads.splice(1, 0, { backstagePostThreadRenderer: { post: sharing } })
  return page
}

const sent: unknown[] = []
const source = createYoutubeSource({
  fetch: globalThis.fetch,
  createClient: async () => ({
    session: { logged_in: true },
    resolveURL: async () => ({ payload: { browseId: 'FEpost_detail' } }),
    actions: {
      execute: async (path: string, args: { actions?: unknown }) => {
        if (path === '/browse') return { data: answer() }
        sent.push(args.actions)
        return { success: true }
      },
    },
    getChannel: async () => new YT.Channel(undefined as never, Parser.parseResponse(answer() as never), true),
  }) as never,
})

const SHARED = {
  id: SHARING,
  author: { id: MKBHD, name: 'Marques Brownlee', avatar: 'https://yt3.example/mkbhd' },
  text: 'new car just dropped',
  publishedText: 'shared 6 days ago',
  shared: {
    id: ORIGINAL,
    author: { name: 'Auto Focus', avatar: 'https://yt3.example/auto-focus' },
    text: 'The review is up',
    publishedText: '6 days ago',
    voteCountText: '250',
    commentCountText: '58',
    attachedImage: 'https://yt3.example/car',
  },
}

describe('a post that shares another post', () => {
  it('has the other one inside, on its own page and in its channel\'s tab', async () => {
    expect(await source.post(SHARING)).toMatchObject(SHARED)
    const { items } = await source.communityPosts(MKBHD)
    expect(items.find(({ id }) => id === SHARING)).toMatchObject(SHARED)
  })

  it('stands in the tab where YouTube has it, and the other one not once more by itself', async () => {
    const { items } = await source.communityPosts(MKBHD)
    expect(items.map(({ id }) => id)).toEqual(['UgkxX6gkDxQ0KRucvyG7NLui0LhjHp0CLlfZ', SHARING, 'UgkxWw9Nf4Kb453wM6hA2d9pySxjBixo0fXT'])
  })

  it('takes a like for the other one', async () => {
    const post = await source.post(SHARING)
    expect(post?.actionsToken).toBeUndefined()
    await source.ratePost(post!.shared!.actionsToken!, 'LIKE')
    expect(sent).toEqual([['LIKE_ORIGINAL']])
  })

  it('leaves the other one a page of its own', async () => {
    const post = await source.post(ORIGINAL)
    expect(post).toMatchObject(SHARED.shared)
    expect(post?.shared).toBeUndefined()
  })
})
