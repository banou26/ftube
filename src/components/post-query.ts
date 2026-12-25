import { gql } from '../generated'

// a post's own page asks no count of comments: YouTube sends none there, and the null would take the lists' count out of
// the cache
gql(`
  fragment PostCore on Post {
    id
    text
    runs { text url videoId startSeconds browseId emojiUrl emojiLabel }
    publishedText
    voteCountText
    likeStatus
    actionsToken
    isCreator
    isMembersOnly
    membersOnlyLabel
    attachedImage
    attachedImages
    unavailableVideoText
    author { id name avatar isVerified isVerifiedArtist }
    attachedVideo {
      id
      title
      isShort
      descriptionSnippet
      thumbnail
      thumbnailSrcset
      durationSeconds
      viewCount
      publishedText
      channel { id name isVerified isVerifiedArtist }
      byline { text isVerified isVerifiedArtist }
    }
    attachedPlaylist { id title thumbnail videoCountText channel { id name } }
    poll {
      totalVotesText
      choices { text votePercentage image }
    }
  }
`)

gql(`
  fragment PostRow on Post {
    ...PostCore
    commentCountText
    commentCountLabel
    shared {
      ...PostCore
      commentCountText
      commentCountLabel
    }
  }
`)
