import { gql } from '../generated'

gql(`
  fragment CommentCore on Comment {
    id
    text
    runs { text bold url videoId startSeconds browseId emojiUrl emojiLabel }
    publishedText
    likeCountText
    dislikeCount
    replyCount
    repliesCursor
    actionsToken
    isPinned
    pinnedText
    isHearted
    heartAvatar
    heartTooltip
    isCreator
    memberBadge { url label }
    isLiked
    isDisliked
    author { id name avatar isVerified isVerifiedArtist }
  }
`)

gql(`
  fragment CommentPageFields on CommentPage {
    items {
      ...CommentCore
      replies {
        ...CommentCore
        replies {
          ...CommentCore
          replies {
            ...CommentCore
          }
        }
      }
    }
    cursor
    disabled
    countText
    customEmojis { id shortcut url group locked lockReason }
  }
`)

export const COMMENTS_QUERY = gql(`
  query Comments($videoId: ID!, $sort: CommentSort, $cursor: String) {
    comments(videoId: $videoId, sort: $sort, cursor: $cursor) { ...CommentPageFields }
  }
`)
