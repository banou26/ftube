import type { NotificationLevel, SearchResultsQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { Link } from 'wouter'

import { CreatorLink } from './creator-link'
import { formatDuration } from './format'
import { GroupsButton } from './groups-button'
import { playlistHrefFor } from './playlist'
import SubscribeButton from './subscribe-button'
import { Play } from './symbols'
import { Thumbnail } from './thumbnail'
import { VerifiedBadge } from './verified-badge'
import { watchHrefFor } from './video-card'

export type TopicCardData = NonNullable<SearchResultsQuery['search']['topic']>

type TopicVideo = TopicCardData['videos'][number]

// youtube.com's card in the right column of a search for "minecraft" and "mkbhd"
const style = css`
  .topic-head {
    padding: 1.6rem;
    border-radius: 1.2rem 1.2rem 0 0;
    background: var(--bg-hover);
  }

  .topic-head-link {
    display: block;
  }

  .topic-head-link.with-avatar {
    display: flex;
    align-items: center;
    gap: 1.6rem;
  }

  .topic-avatar {
    flex: none;
    width: 6.4rem;
    height: 6.4rem;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .topic-avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .topic-identity {
    min-width: 0;
  }

  .topic-title {
    margin: 0;
    font-size: 1.8rem;
    font-weight: 400;
    line-height: 2.6rem;
    color: var(--text-primary);
  }

  .topic-subtitle {
    display: block;
    margin-top: 0.8rem;
    font-size: 1.6rem;
    line-height: 2.2rem;
    color: var(--text-secondary);
  }

  .topic-head-link.with-avatar .topic-subtitle {
    margin-top: 0.2rem;
    font-size: 1.4rem;
    line-height: 2rem;
  }

  .topic-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .topic-actions.indented {
    padding-left: 8rem;
  }

  .topic-hero,
  .topic-cover {
    position: relative;
    display: block;
    aspect-ratio: 16 / 9;
    border-radius: 0 0 1.2rem 1.2rem;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .topic-cover {
    aspect-ratio: 1;
  }

  .topic-hero img,
  .topic-cover img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .topic-play {
    position: absolute;
    bottom: 1.6rem;
    left: 1.6rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    height: 4rem;
    padding: 0 1.6rem 0 1.2rem;
    border-radius: 2rem;
    background: #fff;
    color: #0f0f0f;
    font-size: 1.4rem;
    font-weight: 500;
  }

  .topic-hero-text {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding: 10rem 1.6rem 2rem;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.9));
    color: var(--text-on-media);
  }

  .topic-hero-title {
    overflow: hidden;
    font-size: 1.8rem;
    line-height: 2.6rem;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .topic-hero-subtitle {
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .topic-list {
    display: flex;
    flex-direction: column;
    gap: 1.6rem;
    margin-top: 1.6rem;
  }

  .topic-row {
    display: grid;
    grid-template-columns: 12rem minmax(0, 1fr);
    gap: 1.6rem;
  }

  .topic-list.songs {
    gap: 0;
    margin-top: 0.8rem;
  }

  .songs .topic-row {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding: 0.8rem 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  .topic-row-thumb {
    position: relative;
    display: block;
    aspect-ratio: 120 / 68;
    border-radius: 0.8rem;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .topic-row-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .topic-row-thumb .badge {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
    padding: 0 0.4rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .topic-row-title {
    margin: 0 0 0.4rem;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    color: var(--text-primary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .topic-row-line {
    display: block;
    width: fit-content;
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
  }

  .topic-all {
    display: block;
    margin-top: 1.6rem;
    padding: 1.6rem 0;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    text-transform: uppercase;
  }
`

const scheduled = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short' })

const TopicRow = ({ video, list }: { video: TopicVideo, list?: string | null }) => {
  const href = watchHrefFor(video.id, { list: list ?? undefined })
  const duration = formatDuration(video.durationSeconds)
  const line = video.scheduledAt ? `Scheduled for ${scheduled.format(new Date(video.scheduledAt))}` : video.subtitle
  return (
    <article className='topic-row'>
      {list
        ? undefined
        : (
          <Link href={href} className='topic-row-thumb' tabIndex={-1} aria-hidden='true'>
            {video.thumbnail ? <Thumbnail src={video.thumbnail} /> : undefined}
            {duration ? <span className='badge'>{duration}</span> : undefined}
          </Link>
        )}
      <div>
        <h3 className='topic-row-title' dir='auto'>
          <Link href={href}>{video.title}</Link>
        </h3>
        {video.channel
          ? <CreatorLink channel={video.channel} className='topic-row-line'>{video.channel.name}</CreatorLink>
          : video.byline ? <span className='topic-row-line'>{video.byline}</span> : undefined}
        {line ? <span className='topic-row-line'>{line}</span> : undefined}
      </div>
      {list ? <span className='topic-row-line'>{duration}</span> : undefined}
    </article>
  )
}

/**
 * The card youtube.com puts in the right column of a broad search: the topic or
 * channel, which opens its channel, its newest video large, and a few more. An
 * album opens its playlist and lists its songs.
 */
export const TopicCard = ({ topic, subscribed, notificationLevel }: {
  topic: TopicCardData
  subscribed?: boolean | null
  notificationLevel?: NotificationLevel | null
}) => {
  const { hero, playlistId } = topic
  const href = playlistId ? playlistHrefFor(playlistId) : `/channel/${topic.channelId}`
  const showSubscribe = topic.isChannel === true || topic.subtitle?.startsWith('@') === true
  return (
    <aside css={style} aria-label={topic.title}>
      <div className='topic-head'>
        <Link href={href} className={topic.avatar ? 'topic-head-link with-avatar' : 'topic-head-link'}>
          {topic.avatar
            ? <span className='topic-avatar'><Thumbnail src={topic.avatar} /></span>
            : undefined}
          <div className='topic-identity'>
            <h2 className='topic-title'>
              {topic.title}
              <VerifiedBadge channel={topic} size={14} />
            </h2>
            {topic.subtitle ? <span className='topic-subtitle'>{topic.subtitle}</span> : undefined}
          </div>
        </Link>
        {showSubscribe
          ? (
            <div className={topic.avatar ? 'topic-actions indented' : 'topic-actions'}>
              <SubscribeButton
                channel={topic.channelId ? { id: topic.channelId, name: topic.title, avatar: topic.avatar } : undefined}
                subscribed={subscribed}
                notificationLevel={notificationLevel}
              />
              {topic.channelId
                ? (
                  <GroupsButton
                    channel={{ id: topic.channelId, name: topic.title, avatar: topic.avatar ?? undefined }}
                    hints={{ handle: topic.subtitle?.startsWith('@') ? topic.subtitle : undefined, isVerifiedArtist: topic.isVerifiedArtist }}
                  />
                )
                : undefined}
            </div>
          )
          : undefined}
      </div>
      {hero
        ? (
          <Link href={watchHrefFor(hero.id)} className='topic-hero'>
            {hero.thumbnail ? <Thumbnail src={hero.thumbnail} /> : undefined}
            <span className='topic-hero-text'>
              <span className='topic-hero-title' dir='auto'>{hero.title}</span>
              {hero.subtitle ? <span className='topic-hero-subtitle'>{hero.subtitle}</span> : undefined}
            </span>
          </Link>
        )
        : undefined}
      {topic.cover
        ? (
          <Link href={`${href}&play=1`} className='topic-cover'>
            <Thumbnail src={topic.cover} />
            {topic.playLabel ? <span className='topic-play'><Play filled />{topic.playLabel}</span> : undefined}
          </Link>
        )
        : undefined}
      {topic.videos.length > 0
        ? (
          <div className={playlistId ? 'topic-list songs' : 'topic-list'}>
            {topic.videos.map(video => <TopicRow key={video.id} video={video} list={playlistId} />)}
          </div>
        )
        : undefined}
      <Link href={href} className='topic-all'>View all</Link>
    </aside>
  )
}

export default TopicCard
