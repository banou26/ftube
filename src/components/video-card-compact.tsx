import type { VideoCardData, WatchContext } from './video-card'

import { css } from '@emotion/react'
import { useId } from 'preact/hooks'
import { Link } from 'wouter'

import { BylineNames } from './byline'
import { covered } from './card-cover'
import { CreatorLink } from './creator-link'
import { rowByline } from './format'
import { MembersOnly, RowLabels, RowMeta } from './row-marks'
import { VerifiedBadge } from './verified-badge'
import { useVideoCardThumbnail, VideoCardMenu } from './video-card'

const style = css`
  ${covered}
  isolation: isolate;
  display: flex;
  align-items: flex-start;
  min-width: 0;

  &::before {
    content: '';
    position: absolute;
    inset: var(--card-hover-inset, -0.6rem);
    z-index: -1;
    border-radius: var(--card-hover-radius, 1.2rem);
    background: transparent;
    pointer-events: none;
    transition: background-color 0.15s ease;
  }

  @media (hover: hover) {
    &:hover::before {
      background: var(--card-hover-bg, var(--bg-hover));
    }
  }

  &:has(:focus-visible)::before,
  &:has(.more-menu[data-open])::before {
    background: var(--card-hover-bg, var(--bg-hover));
  }

  @media (prefers-reduced-motion: reduce) {
    &::before {
      transition: none;
    }
  }

  /* --compact-thumb-width lets a wider column, the watch sidebar on a wide
     screen, grow the thumbnail */
  .thumb-wrap {
    position: relative;
    /* above the card's cover, which comes after it */
    z-index: 1;
    flex: none;
    display: block;
    width: var(--compact-thumb-width, 16.8rem);
    aspect-ratio: 16 / 9;
    border-radius: 0.8rem;
    overflow: hidden;
    background: var(--bg-elevated);
  }

  .thumb {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
  }

  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .thumb img.moving {
    position: absolute;
    inset: 0;
  }

  .badge {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
    display: flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.1rem 0.4rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .badge.live {
    background: var(--live);
    text-transform: uppercase;
  }

  .progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    display: block;
    height: 0.3rem;
    background: var(--bg-scrim);
    color-scheme: dark;
  }

  .progress span {
    display: block;
    height: 100%;
    background: var(--brand);
  }

  .text {
    flex: 1;
    min-width: 0;
    margin-left: 0.8rem;
  }

  .title {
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

  .channel-name {
    display: flex;
    align-items: center;
    width: fit-content;
    max-width: 100%;
    margin-top: 0.4rem;
    font-size: 1.2rem;
    font-weight: 400;
    color: var(--text-secondary);
    transition: color 0.15s ease;
  }

  .channel-name:hover {
    color: var(--text-primary);
  }

  /* the badge stays after the ellipsis, as on youtube.com */
  .channel-name .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    font-size: 1.2rem;
    font-weight: 400;
    color: var(--text-secondary);
  }

  .members-only {
    margin-top: 0.2rem;
  }

  .more {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    margin: 0;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    opacity: 0;
    transition: background 0.15s ease, opacity 0.15s ease;
  }

  /* The third selector keeps the trigger of an OPEN menu on screen: the pointer
     has moved onto the panel by then, so the row is no longer hovered and the
     button would fade out from under its own menu. */
  &:hover .more,
  .more:focus-visible,
  .more-menu[data-open] .more {
    opacity: 1;
  }

  .more:hover {
    background: var(--bg-hover);
  }
`

export const VideoCardCompact = ({ video, context, recommendable }: {
  video: VideoCardData
  context?: WatchContext
  recommendable?: boolean
}) => {
  const titleId = useId()
  const { articleRef, watchHref, state, deArrow, hover, thumbnail, cover } = useVideoCardThumbnail(video, {
    context, compact: true,
  })
  return (
    <article
      ref={articleRef}
      css={style}
      style={hover.tintStyle}
      data-kb-card='true'
      data-kb-card-key={`video:${video.id}`}
      aria-labelledby={titleId}
      {...hover.handlers}
    >
      {thumbnail}
      {cover}
      <div className='text'>
        <h3 className='title' dir='auto'>
          <Link id={titleId} href={watchHref} state={state} data-kb-card-primary='true'>{deArrow.title}</Link>
        </h3>
        {rowByline(video) === 'names'
          ? (
            <Link href={watchHref} state={state} className='channel-name' tabIndex={-1}>
              <span className='name'><BylineNames parts={video.byline} badgeSize={12} /></span>
            </Link>
          )
          : video.channel
          ? (
            <CreatorLink channel={video.channel} className='channel-name'>
              <span className='name'>{video.channel.name}</span>
              <VerifiedBadge channel={video.channel} size={12} />
            </CreatorLink>
          )
          : undefined}
        <RowMeta video={video} />
        {video.isMembersOnly ? <MembersOnly /> : undefined}
        <RowLabels badges={video.badges} />
      </div>
      <VideoCardMenu
        deArrow={deArrow}
        videoId={video.id}
        title={video.title}
        thumbnail={video.thumbnail}
        durationSeconds={video.durationSeconds}
        channel={video.channel}
        notInterestedToken={video.notInterestedToken}
        dontRecommendToken={video.dontRecommendToken}
        recommendable={recommendable}
        live={Boolean(video.isLive || video.isUpcoming)}
        iconSize={16}
        class='more-menu'
      />
    </article>
  )
}

const skeletonStyle = css`
  display: flex;
  align-items: flex-start;
  min-width: 0;
  animation: video-card-compact-pulse 1.6s ease-in-out infinite;

  .thumb {
    flex: none;
    width: var(--compact-thumb-width, 16.8rem);
    aspect-ratio: 16 / 9;
    border-radius: 0.8rem;
    background: var(--bg-elevated);
  }

  .text {
    flex: 1;
    min-width: 0;
    margin-left: 0.8rem;
  }

  .bar {
    height: 1.4rem;
    border-radius: 0.4rem;
    background: var(--bg-elevated);
    margin-top: 0.4rem;
  }

  .bar.short {
    width: 60%;
    margin-top: 0.8rem;
  }

  @keyframes video-card-compact-pulse {
    0%,
    100% {
      opacity: 1;
    }

    50% {
      opacity: 0.55;
    }
  }
`

export const VideoCardCompactSkeleton = () => (
  <div css={skeletonStyle} aria-hidden='true'>
    <div className='thumb' />
    <div className='text'>
      <div className='bar' />
      <div className='bar short' />
    </div>
  </div>
)

export default VideoCardCompact
