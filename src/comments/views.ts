import type { CommentCoreFragment } from '../generated/graphql'

import { parseLikeCountText } from '../player/timed-comments'

/** The visible discussion tabs. Top and Newest use the two supported upstream sorts. */
export const COMMENT_VIEWS = [
  { id: 'top', label: 'Top' },
  { id: 'liked', label: 'Most Liked' },
  { id: 'newest', label: 'Newest' },
  { id: 'timed', label: 'Timed' },
  { id: 'topics', label: 'Topics' },
] as const

export type CommentView = typeof COMMENT_VIEWS[number]['id']
export type DiscussionNode = CommentCoreFragment & { replies?: readonly DiscussionNode[] | null }

/** Old saved settings and unknown tab names open in the upstream Top order. */
export const commentView = (value: unknown): CommentView => COMMENT_VIEWS.find(view => view.id === value)?.id ?? 'top'

const firstTimestamp = (node: DiscussionNode, videoId?: string, includeReplies = false): number => {
  let first = Infinity
  for (const run of node.runs ?? []) {
    if (videoId && run.videoId === videoId && typeof run.startSeconds === 'number' && run.startSeconds >= 0) {
      first = Math.min(first, run.startSeconds)
    }
  }
  if (includeReplies) {
    for (const reply of node.replies ?? []) first = Math.min(first, firstTimestamp(reply, videoId, true))
  }
  return first
}

const tagsOf = (node: DiscussionNode, includeReplies: boolean): string[] => {
  const tags = Array.from(node.text.matchAll(/(?:^|[\s([{"'])#([\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*)/gu), match => '#' + match[1]!)
  if (includeReplies) {
    for (const reply of node.replies ?? []) tags.push(...tagsOf(reply, true))
  }
  return tags
}

/** Group by explicit hashtags and order by observed metrics, keeping source order for ties. */
export const discussionView = (rows: DiscussionNode[], view: CommentView, videoId?: string, topic?: string, includeReplies = false) => {
  const topics = new Map<string, string>()
  let items = rows
  if (view === 'liked') {
    items = [...rows].sort((a, b) => parseLikeCountText(b.likeCountText) - parseLikeCountText(a.likeCountText))
  } else if (view === 'timed') {
    items = rows
      .map(node => ({ node, at: firstTimestamp(node, videoId, includeReplies) }))
      .filter(row => Number.isFinite(row.at))
      .sort((a, b) => a.at - b.at)
      .map(row => row.node)
  } else if (view === 'topics') {
    const groups = rows.map(node => {
      const tags = tagsOf(node, includeReplies).map(tag => {
        const key = tag.normalize('NFKC').toLowerCase()
        if (!topics.has(key)) topics.set(key, tag)
        return key
      })
      return { node, tags }
    })
    const selected = topic && topics.has(topic) ? topic : undefined
    items = groups.filter(group => selected ? group.tags.includes(selected) : group.tags.length > 0).map(group => group.node)
  }
  return { items, topics }
}
