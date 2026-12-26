import type { TargetedPointerEvent } from 'preact'

import { css } from '@emotion/react'
import { useCallback, useEffect, useState } from 'preact/hooks'

import { usePrefetchOnIntent } from '../player/prefetch'
import { useSetting } from '../settings'

/**
 * The `::before` that lies behind a card in the main color of its thumbnail while `cardHoverShown` applies. The card
 * isolates it, gives it its place and a `clip-path` with its corners (Firefox rounds none for `border-box`, 2026-12-26),
 * and names the thumbnail with `cardHoverStyle`.
 */
export const cardHoverTint = css`
  content: '';
  position: absolute;
  z-index: -1;
  /* The thumbnail in tiny tiles, blurred until only its main color is left. Tiles of one pixel would show a single spot
     of it in Chromium (2026-12-26). The gray sets the brightness, so every text on it stays readable, and goes on outside
     the clipped edges, where the blur alone would thin out. */
  background: #6b6b6b none 0 0 / 6px 6px;
  background-blend-mode: color;
  box-shadow: 0 0 0 6px #6b6b6b;
  filter: blur(3px) saturate(3);
  opacity: 0;
  pointer-events: none;
  /* the thumbnail stays until its color has faded out */
  transition: opacity 0.15s ease, background-image 0s 0.15s;
  transition-behavior: allow-discrete;

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`

export const cardHoverShown = css`
  background-image: var(--card-hover-image, none);
  opacity: var(--card-hover-alpha);
  transition-delay: 0s;
`

/** Names the thumbnail that `cardHoverTint` takes its color from, which loads at the first hover. */
export const cardHoverStyle = (thumbnail?: string | null) =>
  thumbnail ? { '--card-hover-image': `url(${JSON.stringify(thumbnail)})` } : undefined

/**
 * Coordinates card hover preview state, playback intent prefetching, animated thumbnail
 * fallback, and hover tinting for video cards and Shorts tiles.
 */
export const useCardHover = ({ id, thumbnail, playerParams, canPreview, animatedThumbnail }: {
  id: string
  thumbnail?: string | null
  playerParams?: string
  canPreview: boolean
  animatedThumbnail?: string | null
}) => {
  const hoverPreview = useSetting('hoverPreview')
  const willHoverPreview = canPreview && hoverPreview
  const prefetch = usePrefetchOnIntent(id, playerParams)
  const [hovered, setHovered] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const handlePreviewFail = useCallback(() => setPreviewFailed(true), [])
  useEffect(() => setPreviewFailed(false), [id, playerParams, canPreview])
  const moving = hovered && hoverPreview && (!canPreview || previewFailed) ? animatedThumbnail ?? undefined : undefined
  return {
    hovered,
    moving,
    tintStyle: cardHoverStyle(thumbnail),
    handlePreviewFail,
    handlers: {
      onPointerEnter: (event: TargetedPointerEvent<HTMLElement>) => {
        if (!willHoverPreview) prefetch.onPointerEnter()
        if (event.pointerType === 'mouse') setHovered(true)
      },
      onPointerLeave: () => {
        if (!willHoverPreview) prefetch.onPointerLeave()
        setHovered(false)
        setPreviewFailed(false)
      },
      onPointerDown: prefetch.onPointerDown,
    },
  }
}
