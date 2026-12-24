import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { Comments } from '../../../src/components/comments'

export type CommentFixture = 'regular' | 'thread' | 'interrupt' | 'held' | 'disabled'

const comment = (id: string, text: string, likeCountText = '5', seconds?: number) => ({
  id,
  text,
  author: { id: `UC${id}`, name: `@${id}` },
  likeCountText,
  runs: seconds === undefined ? [] : [{ text: `${seconds}s`, videoId: 'video', startSeconds: seconds }, { text: ` ${text}` }],
  replies: [],
  replyCount: 0,
})

const LONG_TEXT = 'A sentence that goes on for a while, as they do in a long comment. '.repeat(20)

/** A search target occurs only on the second reply page of a later thread. */
export const mountCommentViews = (scenario: CommentFixture, compact: boolean) => {
  document.getElementById('app')!.hidden = true
  document.documentElement.dataset.engine = 'ready'
  const host = document.createElement('div')
  host.setAttribute('data-views-fixture', '')
  host.style.cssText = compact
    ? 'height: 100dvh; width: 100%; max-width: 42rem; overflow: hidden'
    : 'max-width: 84rem; padding: 1.6rem'
  document.body.append(host)
  let first = true
  const requests: string[] = []
  const client = new Client({
    url: '/comments-fixture',
    exchanges: [fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string)
      if (operationName === 'Session') return Response.json({ data: { session: { signedIn: scenario !== 'thread', name: 'Viewer', accounts: [] } } })
      if (JSON.stringify(variables).includes('quartz')) host.dataset.sentTerm = 'true'
      const { sort, cursor } = variables
      requests.push(`${operationName}:${sort || ''}:${cursor || ''}`)
      host.dataset.requests = requests.join(' ')
      if (operationName === 'PostComments') return Response.json({ data: { postComments: { items: [], disabled: true } } })
      if (operationName === 'Comments' && scenario === 'thread') return Response.json({ data: { comments: {
        countText: '2,412,345 Comments',
        items: [{ ...comment('asked', 'A short question'), repliesCursor: 'answers', replyCount: 3 }, comment('long', LONG_TEXT)],
      } } })
      if (operationName === 'CommentReplies' && cursor === 'answers') return Response.json({ data: { commentReplies: {
        items: [comment('short', 'A short answer'), comment('essay', LONG_TEXT), comment('last', 'Another short answer')],
      } } })
      if (operationName === 'Comments') {
        if (sort === 'NEWEST') return Response.json({ data: { comments: { items: [comment('latest', 'New quartz thread')] } } })
        if (!cursor) return Response.json({ data: { comments: {
          countText: '6 Comments',
          items: [
            comment('first', 'Top by interactions #Music'),
            comment('popular', 'Many likes #music', '2K', 90),
            comment('early', 'Early chapter #Art', '15', 12),
          ],
          cursor: 'second',
        } } })
        return Response.json({ data: { comments: {
          items: [{ ...comment('parent', 'Later parent thread'), repliesCursor: 'child', replyCount: 2 }],
        } } })
      }
      if (operationName === 'CommentReplies') {
        if (cursor === 'child') return Response.json({ data: { commentReplies: {
          items: [comment('other', 'Unrelated reply')],
          cursor: 'last',
        } } })
        if (first && scenario === 'interrupt') {
          first = false
          return Response.json({ errors: [{ message: 'Interrupted fixture' }] })
        }
        if (first && scenario === 'held') {
          first = false
          await new Promise<void>(resolve => host.addEventListener('release', () => resolve(), { once: true }))
          host.dataset.released = 'true'
        }
        return Response.json({ data: { commentReplies: { items: [comment('answer', 'A quartz reply')] } } })
      }
      return Response.json({ data: {} })
    },
  })
  render(
    <Provider value={client}>
      <Comments
        variant={compact ? 'compact' : 'default'}
        videoId={scenario === 'disabled' ? undefined : 'video'}
        post={scenario === 'disabled' ? { id: 'post', channelId: 'channel' } : undefined}
      />
    </Provider>,
    host,
  )
}
