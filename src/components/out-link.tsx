import type { AnchorHTMLAttributes } from 'preact'

import { Link } from 'wouter'

import { pageOfLink, YOUTUBE_ORIGIN } from '../player/links'

/** A link that a creator wrote: to this app's own page where it has one, or else to the website, in a tab of its own. */
export const OutLink = ({ href, ...rest }: AnchorHTMLAttributes & { href: string }) => {
  // YouTube gives a link within itself as a path alone
  const url = href.startsWith('/') ? `${YOUTUBE_ORIGIN}${href}` : href
  const page = pageOfLink(url)
  return page ? <Link href={page} {...rest} /> : <a href={url} target='_blank' rel='noreferrer noopener' {...rest} />
}
