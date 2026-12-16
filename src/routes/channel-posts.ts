import { parseRelativeAgeMs } from '../feeds/filter'
import { parseLikeCountText } from '../player/timed-comments'

export const POST_ORDERS = ['Latest', 'Popular', 'Oldest'] as const
export type PostOrder = typeof POST_ORDERS[number]

type Post = { publishedText?: string | null, voteCountText?: string | null }

/** The Posts feed supplies Latest. Keep its order for ties in the rounded dates and counts. */
export const orderChannelPosts = <T extends Post>(posts: T[], order: PostOrder): T[] => {
  if (order === 'Latest') return posts
  return posts
    .map(post => ({
      post,
      score: order === 'Oldest'
        ? parseRelativeAgeMs(post.publishedText) ?? -1
        : parseLikeCountText(post.voteCountText),
    }))
    .sort((a, b) => b.score - a.score)
    .map(row => row.post)
}
