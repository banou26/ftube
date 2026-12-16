import type { DiscussionNode } from './views'

type Page = { items: readonly DiscussionNode[], cursor?: string | null, disabled?: boolean | null }
type Indexed = { comment: DiscussionNode, replies: Indexed[], matches: boolean }
type Pending = { cursor: string, parent?: Indexed }

/** Only the cursor and endpoint are sent to the reader. Matching stays in memory. */
export type CommentPageReader = (cursor: string, replies: boolean, signal: AbortSignal) => Promise<Page | undefined>
export type SearchPhase = 'running' | 'stopped' | 'more' | 'failed' | 'partial' | 'done'

const PAGE_BUDGET = 8
const normalize = (text: string) => text.normalize('NFKC').toLowerCase()

const resultPath = (node: Indexed): DiscussionNode[] => {
  const replies = node.replies.flatMap(resultPath)
  if (!node.matches && !replies.length) return []
  // Search renders only matching branches. Opening one must not fetch unrelated replies in the background.
  return [{ ...node.comment, replies, repliesCursor: null, replyCount: replies.length }]
}

/** Resume searches in bounded batches, alternating top-level and reply pages so neither can starve the other. */
export const createCommentSearch = (first: Page, query: string) => {
  const needle = normalize(query.trim())
  const roots: Indexed[] = []
  const indexed = new Map<string, Indexed>()
  const comments: Pending[] = []
  const replies: Pending[] = []
  const cursors = new Set<string>()
  let replyNext = false
  let incomplete = false
  let matches = 0

  const enqueue = (cursor?: string | null, parent?: Indexed) => {
    if (!cursor) return
    if (cursors.has(cursor)) {
      incomplete = true
      return
    }
    cursors.add(cursor)
    const queue = parent ? replies : comments
    queue.push({ cursor, parent })
  }

  const add = (page: Page, parent?: Indexed) => {
    if (page.disabled) incomplete = true
    for (const comment of page.items) {
      if (indexed.has(comment.id)) continue
      const matchesText = normalize(comment.text).includes(needle)
        || Boolean(comment.author && normalize(comment.author.name).includes(needle))
      const node: Indexed = { comment, replies: [], matches: matchesText }
      if (matchesText) matches++
      indexed.set(comment.id, node)
      const siblings = parent ? parent.replies : roots
      siblings.push(node)
      add({ items: comment.replies ?? [], cursor: comment.repliesCursor }, node)
    }
    enqueue(page.cursor, parent)
  }

  add(first)
  const snapshot = (phase: SearchPhase) => ({
    items: roots.flatMap(resultPath),
    matches,
    checked: indexed.size,
    phase,
  })

  const batch = async (
    read: CommentPageReader,
    signal: AbortSignal,
    progress: (state: ReturnType<typeof snapshot>) => void,
  ) => {
    for (let page = 0; page < PAGE_BUDGET && !signal.aborted; page++) {
      const queue = comments.length && (!replyNext || !replies.length) ? comments : replies
      const task = queue[0]
      if (!task) break
      const answer = await read(task.cursor, Boolean(task.parent), signal).catch(() => undefined)
      if (signal.aborted) return
      if (!answer) {
        progress(snapshot('failed'))
        return
      }
      queue.shift()
      replyNext = !task.parent
      add(answer, task.parent)
      if (comments.length || replies.length) progress(snapshot('running'))
    }
    if (signal.aborted) return
    if (comments.length || replies.length) {
      progress(snapshot('more'))
      return
    }
    for (const { comment, replies } of indexed.values()) {
      if ((comment.replyCount ?? 0) > replies.length) incomplete = true
    }
    progress(snapshot(incomplete ? 'partial' : 'done'))
  }

  return { snapshot, batch }
}
