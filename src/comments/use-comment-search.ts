import type { OperationResult, OperationResultSource } from 'urql'
import type { CommentSort } from '../generated/graphql'
import type { CommentPageReader } from './search'
import type { DiscussionNode } from './views'

import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { CommentRepliesDocument, CommentsDocument, PostCommentsDocument } from '../generated/graphql'
import { createCommentSearch } from './search'

type Scan = ReturnType<typeof createCommentSearch>
type Results = ReturnType<Scan['snapshot']>
type Target = { videoId?: string, post?: { id: string, channelId: string }, sort: CommentSort }

// Unsubscribe on cancellation, including when the client resolves synchronously from its cache.
const response = <T extends OperationResult>(request: OperationResultSource<T>, signal: AbortSignal) =>
  new Promise<T['data'] | undefined>(resolve => {
    if (signal.aborted) return resolve(undefined)
    let settled = false
    const finish = (data?: T['data']) => {
      if (settled) return
      settled = true
      queueMicrotask(() => subscription.unsubscribe())
      signal.removeEventListener('abort', cancel)
      resolve(data)
    }
    const cancel = () => finish()
    signal.addEventListener('abort', cancel, { once: true })
    const subscription = request.subscribe(answer => {
      if (!answer.stale && !answer.hasNext) finish(answer.error ? undefined : answer.data)
    })
  })

/** Scope local searches to one video or post, source ordering and submitted term. */
export const useCommentSearch = (
  { videoId, post, sort }: Target,
  rows: DiscussionNode[],
  cursor: string | null | undefined,
  ready: boolean,
) => {
  const client = useClient()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Results>()
  const active = useRef<{ scan: Scan, controller: AbortController } | undefined>(undefined)
  const read: CommentPageReader = async (cursor, replies, signal) => {
    if (replies) {
      return (await response(client.query(CommentRepliesDocument, { cursor }), signal))?.commentReplies
    }
    if (post) {
      const variables = { postId: post.id, channelId: post.channelId, cursor, sort }
      return (await response(client.query(PostCommentsDocument, variables), signal))?.postComments
    }
    if (videoId) {
      return (await response(client.query(CommentsDocument, { videoId, cursor, sort }), signal))?.comments
    }
  }

  const run = (scan: Scan) => {
    active.current?.controller.abort()
    const controller = new AbortController()
    active.current = { scan, controller }
    setResults(scan.snapshot('running'))
    void scan.batch(read, controller.signal, setResults)
  }

  // A mutation or a cache refresh must not spend another batch. Only a new search or a change of source starts one.
  useLayoutEffect(() => {
    if (query && ready) run(createCommentSearch({ items: rows, cursor }, query))
    else setResults(undefined)
    return () => {
      active.current?.controller.abort()
      active.current = undefined
    }
  }, [query, ready, videoId, post?.id, post?.channelId, sort])

  const stop = () => {
    if (!active.current) return
    active.current.controller.abort()
    setResults(active.current.scan.snapshot('stopped'))
  }
  const resume = () => {
    if (active.current) run(active.current.scan)
  }
  return { query, results, setQuery, stop, resume }
}
