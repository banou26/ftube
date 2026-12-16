import { describe, expect, it, vi } from 'vite-plus/test'
import { Parser } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'

const button = (action: string) => ({
  toggleButtonRenderer: {
    defaultServiceEndpoint: { performCommentActionEndpoint: { action } },
    toggledServiceEndpoint: { performCommentActionEndpoint: { action: 'UN' + action } },
  },
})

const post = (id: string, actions = false) => Parser.parseItem({
  postRenderer: {
    postId: id,
    authorText: { runs: [{ text: 'A creator' }] },
    authorEndpoint: { browseEndpoint: { browseId: 'UCstudio' } },
    contentText: { simpleText: 'Update ' + id },
    publishedTimeText: { simpleText: '2 hours ago' },
    ...(actions ? { actionButtons: { commentActionButtonsRenderer: {
      likeButton: button('LIKE'),
      dislikeButton: button('DISLIKE'),
    } } } : {}),
  },
} as never)

const sourceFor = (owner: boolean, includePosts = true) => {
  const execute = vi.fn(async (_endpoint: string, _input: unknown) => ({}))
  const getChannel = vi.fn(async () => ({
    has_home: true,
    page: { header_memo: new Map([['ButtonView', owner ? [{ on_tap: { payload: { url: 'https://studio.youtube.com/' } } }] : []]]) },
    current_tab: { content: { contents: [{ contents: [
      { type: 'Shelf', title: 'Popular videos', items: [{ type: 'GridVideo', id: 'v', title: 'Popular video' }] },
      ...(includePosts ? [{
        type: 'Shelf', title: 'Latest posts', endpoint: { metadata: { url: '/channel/UCstudio/posts' } },
        items: [post('current', true), post('current', true), post('older')],
      }] : []),
    ] }] } },
  }))
  const source = createYoutubeSource({
    fetch: vi.fn(),
    createClient: async () => ({ session: { logged_in: true }, actions: { execute }, getChannel }) as never,
  })
  return { source, execute, getChannel }
}

describe('featured channel posts', () => {
  it.each([true, false])('retains the supplied shelf and authorized reaction tokens for owner=%s', async owner => {
    const { source, execute, getChannel } = sourceFor(owner)
    const page = await source.channel('UCstudio', 'HOME')
    expect(Boolean(page.channel.isOwnChannel)).toBe(owner)
    expect(page.home?.shelves.map(shelf => shelf.title)).toEqual(['Popular videos', 'Latest posts'])
    const row = page.home!.shelves[1]!
    expect(row.url).toBe('/channel/UCstudio/posts')
    expect(row.posts.map(post => post.id)).toEqual(['current', 'older'])
    expect(row.posts[1]?.actionsToken).toBeUndefined()
    const token = row.posts[0]?.actionsToken
    expect(token).toBeTruthy()
    expect(execute).not.toHaveBeenCalled()
    execute.mockRejectedValueOnce(new Error('Write failed'))
    await expect(source.ratePost(token!, 'LIKE')).rejects.toThrow('Write failed')
    await expect(source.ratePost(token!, 'LIKE')).resolves.toMatchObject({ id: 'current', likeStatus: 'LIKE' })
    await source.ratePost(token!, 'INDIFFERENT')
    expect(execute.mock.calls.map(([, input]) => input)).toEqual([
      { actions: ['LIKE'] }, { actions: ['LIKE'] }, { actions: ['UNLIKE'] },
    ])
    expect(getChannel).toHaveBeenCalledTimes(1)
  })

  it('keeps a channel without a featured posts row unchanged', async () => {
    const { source } = sourceFor(true, false)
    const page = await source.channel('UCstudio', 'HOME')
    expect(page.home?.shelves.map(shelf => shelf.title)).toEqual(['Popular videos'])
  })
})
