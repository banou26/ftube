import type { CommentPageReader } from '../../../src/comments/search'
import type { DiscussionNode } from '../../../src/comments/views'

import { describe, expect, it } from 'vite-plus/test'

import { createCommentSearch } from '../../../src/comments/search'
import { discussionView } from '../../../src/comments/views'

const row = (id: string, fields?: Partial<DiscussionNode>): DiscussionNode => ({ id, text: id, runs: [], ...fields })
const stamp = (startSeconds: number, videoId = 'film') => ({ text: '1:23', startSeconds, videoId })
const ids = (nodes: DiscussionNode[]) => nodes.map(node => node.id)

describe('comment views', () => {
  it('preserves source order for Top and Newest, sorts loaded likes stably and keeps every valid timed comment', () => {
    const items = [
      row('pinned', { likeCountText: '10', isPinned: true, runs: [stamp(90)] }),
      row('hit', { likeCountText: '1.2K', runs: [stamp(15), stamp(3)] }),
      row('second', { likeCountText: '1,200', runs: [stamp(3)] }),
      row('other', { runs: [stamp(4, 'other')] }),
      row('text only 1:23'),
      row('negative', { runs: [stamp(-1)] }),
    ]
    expect(discussionView(items, 'top').items).toBe(items)
    expect(discussionView(items, 'newest').items).toBe(items)
    expect(ids(discussionView(items, 'liked').items).slice(0, 3)).toEqual(['hit', 'second', 'pinned'])
    expect(ids(discussionView(items, 'timed', 'film').items)).toEqual(['hit', 'second', 'pinned'])
    expect(items[0]?.id).toBe('pinned')
  })

  it('groups explicit Unicode hashtags case-insensitively without inventing a topic for untagged text', () => {
    const items = [
      row('first', { text: '#Music #東京' }),
      row('second', { text: 'Another #music review' }),
      row('third', { text: 'Just music https://example.org/#fragment' }),
    ]
    const grouped = discussionView(items, 'topics')
    expect([...grouped.topics.values()]).toEqual(['#Music', '#東京'])
    expect(ids(grouped.items)).toEqual(['first', 'second'])
    expect(ids(discussionView(items, 'topics', undefined, '#東京').items)).toEqual(['first'])
    expect(discussionView([items[2]!], 'topics').items).toEqual([])
  })

  it('retains the parent when a search reply supplies the timestamp or hashtag', () => {
    const items = [row('context', { replies: [row('hit', { text: 'Reply #Music', runs: [stamp(42)] })] })]
    expect(discussionView(items, 'topics', 'film', '#music', true).items).toEqual(items)
    expect(discussionView(items, 'timed', 'film', undefined, true).items).toEqual(items)
  })
})

describe('local comment search', () => {
  it('preserves a complete path to a nested reply on later pages and drops unrelated replies', async () => {
    const root = row('parent', { repliesCursor: 'replies', replyCount: 2 })
    const scan = createCommentSearch({ items: [row('first')], cursor: 'next' }, 'NeEdLe')
    const seen: string[] = []
    const read: CommentPageReader = async (cursor, replies) => {
      seen.push(cursor)
      expect(replies).toBe(cursor !== 'next')
      if (cursor === 'next') return { items: [row('first'), root] }
      if (cursor === 'replies') return { items: [row('unrelated')], cursor: 'more' }
      if (cursor === 'more') return { items: [row('middle', { repliesCursor: 'nested' })] }
      return { items: [row('child', { text: 'The needle!' })] }
    }
    let last = scan.snapshot('running')
    await scan.batch(read, new AbortController().signal, state => { last = state })
    expect(seen).toEqual(['next', 'replies', 'more', 'nested'])
    expect(last).toMatchObject({ phase: 'done', matches: 1, checked: 5 })
    expect(ids(last.items)).toEqual(['parent'])
    expect(last.items[0]).toMatchObject({ repliesCursor: null, replies: [{ id: 'middle', replies: [{ id: 'child' }] }] })
    expect(root.repliesCursor).toBe('replies')
  })

  it('stops at a per-action budget and continues at the exact next page on request', async () => {
    const scan = createCommentSearch({ items: [], cursor: '1' }, 'ninth')
    const seen: string[] = []
    const read: CommentPageReader = async cursor => {
      seen.push(cursor)
      if (seen.length > 9) throw new Error('Exceeded fixture')
      return cursor === '9' ? { items: [row('ninth')] } : { items: [row(cursor)], cursor: String(Number(cursor) + 1) }
    }
    let last = scan.snapshot('running')
    const batch = () => scan.batch(read, new AbortController().signal, state => { last = state })
    await batch()
    expect(last).toMatchObject({ phase: 'more', matches: 0, checked: 8 })
    expect(seen).toHaveLength(8)
    await batch()
    expect(last).toMatchObject({ phase: 'done', matches: 1, checked: 9 })
    expect(seen.at(-1)).toBe('9')
  })

  it('retains checked matches on failure, retries that cursor, and suppresses results after cancellation', async () => {
    const scan = createCommentSearch({ items: [row('one')], cursor: 'late' }, 'one')
    let last = scan.snapshot('running')
    const progress = (state: typeof last) => { last = state }
    const abort = new AbortController()
    await scan.batch(async () => { throw new Error('offline') }, abort.signal, progress)
    expect(last).toMatchObject({ phase: 'failed', matches: 1 })
    await scan.batch(async cursor => {
      expect(cursor).toBe('late')
      abort.abort()
      return { items: [row('ignored')] }
    }, abort.signal, progress)
    expect(scan.snapshot('stopped').checked).toBe(1)
    await scan.batch(async cursor => {
      expect(cursor).toBe('late')
      return { items: [row('someone')] }
    }, new AbortController().signal, progress)
    expect(last).toMatchObject({ phase: 'done', matches: 2, checked: 2 })
  })

  it('reports unaddressable replies and repeated cursors as partial without looping', async () => {
    for (const source of [{ items: [row('missing', { replyCount: 12 })] }, { items: [], cursor: 'cycle' }]) {
      const scan = createCommentSearch(source, 'test')
      let calls = 0
      let last = scan.snapshot('running')
      await scan.batch(async cursor => {
        calls++
        return { items: [row('test')], cursor }
      }, new AbortController().signal, state => { last = state })
      expect(last.phase).toBe('partial')
      expect(calls).toBeLessThanOrEqual(1)
    }
  })
})
