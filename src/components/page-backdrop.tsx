import type { PageBackgroundImageStatus, PageBackgroundScope, PageBackgroundSettings } from '../theme/background'

import { css } from '@emotion/react'

import {
  computePageBackgroundStyle,
  computePageDimmerOpacity,
  isPageBackgroundActive,
} from '../theme/background'

/** Shared translucent header/bar background used over an active custom page backdrop. */
export const PAGE_BACKDROP_CHROME_BG = 'color-mix(in srgb, var(--bg-base) 82%, transparent)'

/** Shared translucent side guide and sticky chip rail background over an active custom backdrop. */
export const PAGE_BACKDROP_GUIDE_BG = 'color-mix(in srgb, var(--bg-base) 78%, transparent)'

/** Shared translucent card/description background over an active custom page backdrop. */
export const PAGE_BACKDROP_CARD_BG = 'color-mix(in srgb, var(--bg-subtle) 86%, transparent)'

const baseLayerCss = css`
  pointer-events: none;
  overflow: hidden;

  .page-backdrop-media,
  .page-backdrop-dimmer {
    position: absolute;
    inset: 0;
  }

  .page-backdrop-dimmer {
    background: var(--bg-base);
  }
`

const fixedStyle = css`
  position: fixed;
  inset: 0;
  z-index: -2;
  ${baseLayerCss}
`

const containedStyle = css`
  position: absolute;
  inset: 0;
  z-index: -2;
  ${baseLayerCss}
`

export type PageBackdropProps = {
  background: PageBackgroundSettings
  scope: PageBackgroundScope
  imageUrl?: string
  imageStatus?: PageBackgroundImageStatus
  contained?: boolean
}

/**
 * Shared backdrop layer for real pages and Appearance live previews.
 * Renders directly above `--bg-base` (`z-index: -2`) and strictly below Watch ambient lighting, content, and chrome.
 */
export const PageBackdrop = ({
  background,
  scope,
  imageUrl,
  imageStatus = 'idle',
  contained = false,
}: PageBackdropProps) => {
  if (!isPageBackgroundActive(background, scope, imageStatus)) return null

  const mediaStyle = computePageBackgroundStyle(background, imageUrl)
  const dimmerOpacity = computePageDimmerOpacity(background.dimmer)

  return (
    <div
      css={contained ? containedStyle : fixedStyle}
      data-page-backdrop-layer='true'
      data-backdrop-kind={background.kind}
      data-backdrop-scope={scope}
      data-backdrop-dimmer={String(background.dimmer)}
      data-backdrop-angle={background.kind === 'gradient' ? String(background.gradientAngle) : undefined}
      data-backdrop-pos={background.kind === 'image' ? `${background.imagePosX}% ${background.imagePosY}%` : undefined}
      aria-hidden='true'
    >
      <div className='page-backdrop-media' style={mediaStyle} />
      <div className='page-backdrop-dimmer' style={{ opacity: dimmerOpacity }} />
    </div>
  )
}
