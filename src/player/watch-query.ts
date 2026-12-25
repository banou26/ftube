import type { WatchMetaQuery } from '../generated/graphql'

import { gql } from '../generated'

/**
 * The watch page's read, shared with the persistent player so both subscribe
 * to ONE operation: urql runs a single /next for the two when the document and
 * the variables match, and the player needs the related list and the queue to
 * decide what the end of the video moves on to.
 */
export const WATCH_META_QUERY = gql(`
  query WatchMeta($id: ID!, $playlistId: ID, $playlistIndex: Int) {
    watch(id: $id, playlistId: $playlistId, playlistIndex: $playlistIndex) {
      id
      unavailableText
      offerText
      isStored
      isLive
      hasChatReplay
      isChatOff
      concurrentViewers
      title
      titleRuns { text url }
      isMembersOnly
      badges
      commentsHidden
      viewCountText
      publishedDateText
      shortViewCountText
      relativeDateText
      hashtags
      superTitle { text url }
      likeCount
      likeCountText
      commentCountText
      publisherNote { text url }
      description
      descriptionRuns { text bold url videoId startSeconds browseId }
      likeStatus
      channel { id name avatar handle subscriberCountText isSubscribed notificationLevel isVerified isVerifiedArtist }
      byline { text isVerified isVerifiedArtist }
      collaborators { id name avatar handle subscriberCountText isSubscribed notificationLevel isVerified isVerifiedArtist }
      relatedCursor
      relatedChips { id label selected }
      autoplayId
      chapters { title startSeconds thumbnail }
      heatmap { startMs durationMs intensity }
      transcriptPanel { panelId params }
      summary { title label subtitle paragraphs }
      howThisWasMade { title header body bodyRuns { text url videoId startSeconds browseId } }
      music { countText channelId songs { title artist album thumbnail videoId } }
      shelves { title subtitle cards { title subtitle thumbnail duration url } }
      details { label runs { text url } }
      channelCard {
        id
        name
        avatar
        subscriberCountText
        videosUrl
        aboutUrl
        links { title url }
        cards { title subtitle thumbnail duration videoId channelId url }
      }
      cardTeasers { text startMs durationMs }
      hype {
        pointsText
        exactPointsText
        rankText
        leaderboardUrl
        canHype
        infoPanel {
          panelId
          params
        }
      }
      related {
        id
        title
        thumbnail
        thumbnailSrcset
        animatedThumbnail
        inlinePlayerParams
        thumbnailBadge
        durationSeconds
        isMusic
        viewCount
        viewCountIcon
        publishedText
        metaDelimiter
        isLive
        isUpcoming
        isMembersOnly
        isShort
        channel { id name avatar isVerified isVerifiedArtist }
        byline { text isVerified isVerifiedArtist }
        collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
        notInterestedToken
        dontRecommendToken
      }
      relatedPlaylists { id title thumbnail videoCountText maker pageLabel mixVideoId mixNames }
      playlist {
        id
        title
        author
        currentIndex
        offset
        total
        isInfinite
        items {
          id
          title
          thumbnail
          thumbnailSrcset
          durationSeconds
          isLive
          channel { id name }
          byline { text }
        }
      }
    }
  }
`)

type Watch = NonNullable<WatchMetaQuery['watch']>

/** What stands beside a video: the chat of a live stream, the replay of a finished one's, or neither. */
export const conversationOf = (watch: Pick<Watch, 'isLive' | 'isChatOff' | 'hasChatReplay'> | null | undefined) => {
  if (watch?.isLive) return watch.isChatOff ? undefined : 'live'
  return watch?.hasChatReplay ? 'replay' : undefined
}

/** What a description box shows of a video, as the watch page and the full screen description panel both draw it. */
export const descriptionOf = (watch: Watch) => ({
  viewCountText: watch.viewCountText,
  publishedDateText: watch.publishedDateText,
  shortViewCountText: watch.shortViewCountText,
  relativeDateText: watch.relativeDateText,
  likeCount: watch.likeCount,
  likeCountText: watch.likeCountText,
  hashtags: watch.hashtags,
  superTitle: watch.superTitle,
  description: watch.description,
  runs: watch.descriptionRuns,
  summary: watch.summary,
  howThisWasMade: watch.howThisWasMade,
  music: watch.music,
  shelves: watch.shelves,
  moreDetails: watch.details,
  channelCard: watch.channelCard,
  hypePointsText: watch.hype?.pointsText,
  hypeExactPointsText: watch.hype?.exactPointsText,
  hypeRankText: watch.hype?.rankText,
  hypeLeaderboardUrl: watch.hype?.leaderboardUrl,
})

export type Description = ReturnType<typeof descriptionOf>
