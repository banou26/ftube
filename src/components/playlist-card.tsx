import type { PlaylistIcon } from './playlist'

import { css } from '@emotion/react'
import { Link } from 'wouter'

import { highlight as emphasize } from './highlight'
import { playlistHrefFor, restrictedPrivacyIcon } from './playlist'
import { Play, Playlists } from './symbols'
import { Thumbnail } from './thumbnail'

export const playlistCardStyle = css`
  position: relative;
  min-width: 0;
  container: playlist-card / inline-size;

  .playlist-link {
    display: block;
    border-radius: 1.2rem;
  }

  .cover-actions {
    position: absolute;
    inset: 0.6rem 0 auto;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    display: flex;
    flex-wrap: wrap;
    place-content: center;
    align-items: center;
    gap: 0.6rem;
    color: var(--text-on-media);
    pointer-events: none;
  }

  .cover-actions > * {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.2rem;
    padding: 0 1.2rem;
    min-height: 3.6rem;
    border-radius: 2rem;
    background: var(--bg-badge);
    color: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    white-space: nowrap;
  }

  .play-all {
    pointer-events: auto;
  }

  .play-all:hover,
  .play-all:focus-visible,
  .playlist-link:hover + .cover-actions > span,
  .playlist-link:focus-visible + .cover-actions > span {
    color: #111;
    background: #fff;
  }

  @media (hover: hover) and (pointer: fine) {
    &:not(:hover, :focus-within) .cover-actions {
      opacity: 0;
      .play-all { visibility: hidden; }
    }

    /* A tap first hovers, then clicks whatever appeared under the finger. Keep the original link there through the tap. */
    &:hover:not(:has(:focus-visible)) .play-all { transition: visibility 0s 0.2s; }

    .cover-actions {
      background: var(--bg-scrim);
    }
  }

  @container playlist-card (max-width: 218px) {
    .cover-actions > * {
      font-size: 1.2rem;
      padding-inline: 0.6rem;
      min-height: 3.2rem;
    }

    .play-all svg {
      display: none;
    }
  }

  .cover-stack {
    position: relative;
    padding-top: 0.6rem;
  }

  .cover-stack::before {
    content: '';
    position: absolute;
    top: 0;
    left: 1.2rem;
    right: 1.2rem;
    height: 1.4rem;
    border-radius: 0.8rem 0.8rem 0 0;
    background: var(--bg-chip-hover);
    opacity: 0.55;
  }

  .cover {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    overflow: hidden;
    background: var(--bg-elevated);
  }

  .cover img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .cover.square::before {
    content: '';
    position: absolute;
    inset: -2rem;
    background: var(--cover) center / cover;
    filter: blur(1.6rem);
  }

  .cover.square img {
    position: relative;
    object-fit: contain;
  }

  .cover-fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: var(--text-tertiary);
  }

  .count {
    position: absolute;
    right: 0.6rem;
    bottom: 0.6rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.1rem 0.4rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .card-title {
    margin: 1.2rem 0 0;
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2.2rem;
    color: var(--text-primary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .card-meta {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.4rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  .card-meta svg {
    flex: none;
  }

  &:hover .card-meta {
    color: var(--text-primary);
  }

  /* as a video's small card, with the picture beside the text */
  &.compact .playlist-link {
    display: grid;
    grid-template: auto 1fr / var(--compact-thumb-width, 16.8rem) minmax(0, 1fr);
    column-gap: 0.8rem;
  }

  &.compact .cover-stack {
    grid-row: span 2;
  }

  &.compact .cover {
    border-radius: 0.8rem;
  }

  &.compact .card-title {
    margin-top: 0.6rem;
    font-size: 1.4rem;
    line-height: 2rem;
  }

  &.compact .card-meta {
    align-items: flex-start;
    font-size: 1.2rem;
  }

  &.compact .cover-actions {
    display: none;
  }
`

export const PlaylistCard = (
  { id, title, highlight, thumbnail, videoCountText, updatedText, privacy, channelName, pageLabel, mixVideoId, mixNames, compact, fallbackIcon: FallbackIcon }: {
    id: string
    highlight?: string
    title: string
    thumbnail?: string | null
    videoCountText?: string | null
    updatedText?: string | null
    privacy?: string | null
    channelName?: string | null
    pageLabel?: string | null
    mixVideoId?: string | null
    mixNames?: string | null
    compact?: boolean
    fallbackIcon?: PlaylistIcon
  },
) => {
  const href = playlistHrefFor(id, mixVideoId)
  const Privacy = restrictedPrivacyIcon(privacy)
  // a playlist's own cover is a square, often with words up to its edges, where the still of its first video is as wide as the card
  const square = thumbnail?.includes('.ytimg.com/s_p/')
  const meta = [channelName ?? mixNames, updatedText].filter(part => part !== undefined && part !== null && part !== '')
  return (
    <div css={playlistCardStyle} className={compact ? 'card compact' : 'card'} data-kb-card='true' data-kb-card-key={`playlist:${id}`}>
      <Link
        href={href}
        className='playlist-link'
        data-kb-card-primary='true'
        aria-label={mixVideoId ? title : `View playlist ${title}`}
        aria-description={[videoCountText, ...meta].filter(Boolean).join(' • ') || undefined}
      >
        <div className='cover-stack'>
          <div className={square ? 'cover square' : 'cover'} style={square ? { '--cover': `url(${JSON.stringify(thumbnail)})` } : undefined}>
            {thumbnail
              ? <Thumbnail src={thumbnail} />
              : (
                <span className='cover-fallback'>
                  {FallbackIcon
                    ? <FallbackIcon size={40} strokeWidth={1.5} />
                    : <Playlists size={40} />}
                </span>
              )}
            {videoCountText
              ? (
                <span className='count'>
                  <Playlists size={16} />
                  {videoCountText}
                </span>
              )
              : undefined}
          </div>
        </div>
        <h3 className='card-title'>{emphasize(title, highlight)}</h3>
        <div className='card-meta'>
          {Privacy ? <Privacy size={14} strokeWidth={1.5} /> : undefined}
          <span>{meta.length > 0 ? meta.join(' • ') : pageLabel ?? 'View full playlist'}</span>
        </div>
      </Link>
      <div className='cover-actions'>
        {mixVideoId ? undefined : <span aria-hidden='true'>View playlist</span>}
        <Link className='play-all' href={mixVideoId ? href : `${href}&play=1`} aria-label={`Play all in ${title}`}>
          <Play size={18} filled />
          Play all
        </Link>
      </div>
    </div>
  )
}

export default PlaylistCard
