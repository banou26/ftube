import { css } from '@emotion/react'

/** Keeps what stands in it clear of a turned phone's camera, while its ground reaches the sides of the screen. */
export const clearOfCamera = css`
  border: solid transparent;
  border-width: 0 env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
`
