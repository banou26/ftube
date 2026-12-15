import type { TargetedPointerEvent } from 'preact'

import type { VideoCardData, WatchContext } from './video-card'

import { css } from '@emotion/react'
import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { useDeArrow } from '../player/dearrow'
import { usePrefetchOnIntent } from '../player/prefetch'
import { useSetting } from '../settings'
import { BylineNames } from './byline'
import { cardHoverStyle, useCardHoverTint } from './card-hover-tint'
import { CreatorLink } from './creator-link'
import { formatDuration, rowByline } from './format'
import { CornerBadge, MembersOnly, MusicNote, RowMeta } from './row-marks'
import { Thumbnail } from './thumbnail'
import { VerifiedBadge } from './verified-badge'
import { resumePercent, VideoCardMenu, watchHrefFor } from './video-card'

const style = css`
  position: relative;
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
  .thumb {
    position: relative;
    flex: none;
    display: block;
    width: var(--compact-thumb-width, 16.8rem);
    aspect-ratio: 16 / 9;
    border-radius: 0.8rem;
    overflow: hidden;
    background: var(--bg-elevated);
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
    background: var(--brand);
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
  }

  .progress span {
    display: block;
    height: 100%;
    background: var(--brand-red);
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

export const VideoCardCompact = ({ video, context, recommendable }: { video: VideoCardData, context?: WatchContext, recommendable?: boolean }) => {
  const articleRef = useRef<HTMLElement>(null)
  const titleId = useId()
  const watchHref = watchHrefFor(video.id, context)
  const deArrow = useDeArrow(video.id, {
    title: video.title,
    thumbnail: video.thumbnail,
    containerRef: articleRef,
    allowThumbnail: video.isLive !== true && video.isUpcoming !== true,
  })
  const duration = formatDuration(video.durationSeconds)
  const progress = resumePercent(video.progressPercent)
  const hoverPreview = useSetting('hoverPreview')
  const prefetch = usePrefetchOnIntent(video.id)
  const [hovered, setHovered] = useState(false)
  const [tintRequested, setTintRequested] = useState(false)
  useEffect(() => setTintRequested(false), [video.thumbnail])
  const hoverTint = useCardHoverTint(video.thumbnail, hovered || tintRequested)
  // youtube.com plays these few seconds over the still in the watch page's column, where it mounts no player
  const moving = hovered && hoverPreview && video.animatedThumbnail ? video.animatedThumbnail : undefined
  return (
    <article
      ref={articleRef}
      css={style}
      style={cardHoverStyle(hoverTint)}
      data-kb-card='true'
      data-kb-card-key={`video:${video.id}`}
      aria-labelledby={titleId}
      onPointerEnter={(event: TargetedPointerEvent<HTMLElement>) => {
        prefetch.onPointerEnter()
        if (event.pointerType === 'mouse' || event.pointerType === 'pen') setTintRequested(true)
        if (event.pointerType === 'mouse') setHovered(true)
      }}
      onPointerLeave={() => {
        prefetch.onPointerLeave()
        setHovered(false)
      }}
      onPointerDown={prefetch.onPointerDown}
      onFocusCapture={() => setTintRequested(true)}
    >
      <Link href={watchHref} className='thumb' tabIndex={-1} aria-hidden='true'>
        {deArrow.thumbnail
          ? (
            <Thumbnail
              src={deArrow.thumbnail}
              srcSet={deArrow.isDeArrowThumbnail ? undefined : video.thumbnailSrcset}
              fallbackSrc={deArrow.isDeArrowThumbnail ? video.thumbnail : undefined}
              fallbackSrcSet={deArrow.isDeArrowThumbnail ? video.thumbnailSrcset : undefined}
              sizes='16.8rem'
            />
          )
          : undefined}
        {moving ? <img className='moving' src={moving} alt='' /> : undefined}
        {video.thumbnailBadge ? <CornerBadge label={video.thumbnailBadge} /> : undefined}
        {video.isLive
          ? <span className='badge live'>LIVE</span>
          : duration && !moving ? <span className='badge'>{video.isMusic ? <MusicNote /> : undefined}{duration}</span> : undefined}
        {/* After the badge so the resume bar wins wherever the two overlap. */}
        {progress !== undefined
          ? (
            <span className='progress'>
              <span style={{ width: `${progress}%` }} />
            </span>
          )
          : undefined}
      </Link>
      <div className='text'>
        <h3 className='title'>
          <Link id={titleId} href={watchHref} data-kb-card-primary='true'>{deArrow.title}</Link>
        </h3>
        {rowByline(video) === 'names'
          ? (
            <Link href={watchHref} className='channel-name' tabIndex={-1}>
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
