import { css } from '@emotion/react'
import { Link } from 'wouter'

/** For the part of a card that starts with a `CardCover`: its text, or all of it. */
export const covered = css`
  position: relative;

  .card-cover {
    position: absolute;
    inset: 0;
  }

  /* above the cover, which comes first. A selector without weight, so that the arrow of a rail in there stays where its own rule puts it */
  *:where(&) :where(a, button) {
    position: relative;
  }
`

/**
 * Makes a press beside a card's title, on the views or on the description open what the title opens, as on youtube.com.
 * What has a use of its own there stays above it. The title's own link cannot be stretched over the text instead: Chrome
 * then takes the whole text for that link's box, and the middle of it is often the channel's name.
 */
export const CardCover = (props: { href: string, state?: unknown, onClick?: (event: MouseEvent) => void }) => (
  <Link {...props} className='card-cover' tabIndex={-1} aria-hidden='true' />
)
