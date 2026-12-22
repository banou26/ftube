import type { SubscribedChannelItem } from '../routes/feed-channels-filter'

import { css } from '@emotion/react'
import { useQuery } from 'urql'

import { formatAgo } from '../components/format'
import { PostCard } from '../components/post-card'
import { chipStyle } from '../components/ui/choice-styles'
import { VideoCard } from '../components/video-card'
import { matchesBlockedChannels, matchesBlockedKeywords, matchesGlobalFeedRules } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { CommunityPostsDocument } from '../generated/graphql'
import { useSetting } from '../settings'

// the feed has no live state or avatar, and Video is keyed by id: selecting those would write nulls over other views
const CHANNEL_UPLOADS_QUERY = gql(`
  query ChannelUploads($channelId: ID!) {
    channelUploads(channelId: $channelId) {
      id
      title
      description
      thumbnail
      durationSeconds
      viewCount
      publishedAt
    }
  }
`)

const style = css`
  padding: 0.4rem 0 2rem;

  .recent-cards {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1.6rem;
  }

  .recent-cards .post-shelf-card {
    width: 100%;
    min-width: 0;
    padding-inline: 1rem;
  }

  .recent-cards .post-shelf-thumb { max-width: 40%; }

  .recent-status {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem;
    color: var(--text-secondary);
  }

  .recent-status button { ${chipStyle} }
  .recent-cards + .recent-status { margin-top: 1rem; }

  @container (max-width: 88rem) {
    .recent-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }

  @container (max-width: 46rem) {
    .recent-cards { grid-template-columns: minmax(0, 1fr); }
  }
`

/** Only an open directory row requests content. A failed Posts read leaves its uploads usable and vice versa. */
export const RecentActivity = ({ channel }: { channel: SubscribedChannelItem }) => {
  const variables = { channelId: channel.id }
  const [uploads, retryUploads] = useQuery({ query: CHANNEL_UPLOADS_QUERY, variables })
  const [community, retryPosts] = useQuery({ query: CommunityPostsDocument, variables })
  const settings = useFeedViewSettings()
  const hideShorts = useSetting('hideShorts')
  const videos = (uploads.data?.channelUploads ?? [])
    .filter(video => matchesGlobalFeedRules({ ...video, channel }, settings, hideShorts))
    .slice(0, 3)
    .map(video => (
      <VideoCard
        key={video.id}
        variant='channel'
        video={{ ...video, channel, publishedText: video.publishedAt ? formatAgo(video.publishedAt) : undefined }}
        showDuration={settings.showDuration}
      />
    ))
  const posts = (community.data?.communityPosts?.items ?? [])
    .filter(post => {
      if (post.author && post.author.id !== channel.id) return false
      const item = { title: post.text, channel }
      return !matchesBlockedChannels(item, settings.blockedChannels)
        && !matchesBlockedKeywords(item, settings.blockedKeywords)
        && (!post.attachedVideo || matchesGlobalFeedRules(post.attachedVideo, settings, hideShorts))
    })
    .slice(0, 4 - videos.length)
    .map(post => (
      <PostCard key={post.id} post={{ ...post, author: post.author ?? channel }} variant='shelf' readMore={false} showCommentLink interactive />
    ))
  const loading = uploads.fetching || community.fetching
  const empty = videos.length + posts.length === 0

  return (
    <section css={style} aria-label={`Latest from ${channel.name}`} aria-busy={loading}>
      {!empty && <div className='recent-cards'>{videos.slice(0, 1)}{posts}{videos.slice(1)}</div>}
      {(loading || uploads.error || community.error || empty) && (
        <div className='recent-status' role='status'>
          {loading && 'Loading recent activity…'}
          {!loading && !uploads.error && !community.error && empty && 'No recent uploads or posts to show.'}
          {uploads.error && !uploads.fetching && (
            <button type='button' onClick={() => retryUploads({ requestPolicy: 'network-only' })}>Retry uploads</button>
          )}
          {community.error && !community.fetching && (
            <button type='button' onClick={() => retryPosts({ requestPolicy: 'network-only' })}>Retry posts</button>
          )}
        </div>
      )}
    </section>
  )
}
