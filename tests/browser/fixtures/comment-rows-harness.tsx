import { render } from 'preact'
import { cacheExchange, Client, fetchExchange, Provider } from 'urql'

import { Comments } from '../../../src/components/comments'

type Row = {
  id: string
  text?: string
  creator?: boolean
  anonymous?: boolean
  heart?: boolean
  dislikes?: number | null
  disliked?: boolean
  replies?: Row[]
  count?: number
  cursor?: string
}
type Page = { items: Row[], cursor?: string, delayed?: boolean }

const comment = (row: Row): Record<string, unknown> => {
  const text = row.text ?? row.id
  return {
    id: row.id,
    author: row.anonymous ? null : { id: row.creator ? 'uploader' : row.id, name: row.creator ? 'Creator' : 'Viewer' },
    text,
    runs: [{ text }],
    likeCountText: '9',
    isHearted: !!row.heart,
    isCreator: !!row.creator,
    isDisliked: !!row.disliked,
    dislikeCount: row.dislikes,
    actionsToken: `action-${row.id}`,
    replies: row.replies?.map(comment) ?? [],
    replyCount: row.count,
    repliesCursor: row.cursor,
  }
}

/** Controlled discussion source for per-item counts and lazy, nested reply pages. */
export const mountCommentRows = ({ items, pages = {}, disabled }: {
  items: Row[], pages?: Record<string, Page>, disabled?: boolean
}) => {
  document.documentElement.dataset.engine = 'ready'
  document.getElementById('app')!.hidden = true
  const host = document.createElement('main')
  host.setAttribute('data-comment-rows', '')
  host.style.padding = '6rem 1rem'
  document.body.append(host)
  const calls: string[] = []
  const answer = (data: unknown) => new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } })
  const client = new Client({
    url: '/comment-rows',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string) as {
        operationName: string, variables: { cursor: string, actionsToken: string, status: string }
      }
      if (operationName === 'Session') return answer({ session: { signedIn: true, name: 'Viewer', accounts: [] } })
      if (operationName === 'Comments') return answer({
        comments: { items: items.map(comment), disabled, countText: `${items.length} Comments`, customEmojis: [] },
      })
      if (operationName === 'CommentReplies') {
        calls.push(variables.cursor)
        host.dataset.replyReads = calls.join(',')
        const page = pages[variables.cursor]
        if (page?.delayed) {
          await new Promise<void>(resolve => { host.addEventListener('release', () => resolve(), { once: true }) })
        }
        return answer({ commentReplies: { items: page?.items.map(comment) ?? [], cursor: page?.cursor } })
      }
      if (operationName === 'RateComment') {
        host.dataset.lastRate = `${variables.actionsToken}:${variables.status}`
        return answer({ rateComment: { id: variables.actionsToken.slice(7), isDisliked: variables.status === 'DISLIKE' } })
      }
      return answer(null)
    },
  })
  render(<Provider value={client}><Comments videoId='synthetic' /></Provider>, host)
}
