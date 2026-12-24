import type { ComponentChildren } from 'preact'

import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'

import { playerHost } from './session'

/** The player's box, which a page changes for theater mode and for phones. */
export const playerBox = css`
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 12px;
  background: #000;
`

const placeStyle = css`
  ${playerBox}
  display: grid;
  align-content: center;
`

/** Stands where a page shows the player until the player's code is there, so the page does not jump when it comes. `children` says why it does not come. */
export const PlayerPlace = ({ children }: { children?: ComponentChildren }) =>
  createPortal(<div css={placeStyle} className='player-place'>{children}</div>, playerHost())
