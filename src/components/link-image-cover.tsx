import { css } from '@emotion/react'

/** A 1x1 transparent GIF: an image that is always loaded and shows nothing. */
export const TRANSPARENT_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

const style = css`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  user-select: none;
  -webkit-user-drag: none;
`

/**
 * An invisible image over the whole of a link that lies on a video. Firefox
 * (media.contextmenu.video-overlay-detection) answers a right-click on anything
 * over a video that is not an image or a canvas with the video's own menu, so a
 * text link there loses Open Link in New Tab and Copy Link. On an image inside
 * the link, the menu is the link's. The link must be positioned.
 */
export const LinkImageCover = () => <img css={style} src={TRANSPARENT_GIF} alt='' draggable={false} aria-hidden='true' />
