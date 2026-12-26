import type { TargetedMouseEvent } from 'preact'
import type { Channel, ChannelAboutQuery } from '../generated/graphql'

import { css } from '@emotion/react'

import { OutLink } from '../components/out-link'
import { Calendar, Channel as ChannelIcon, Explore, Groups, Share, Videos, Views } from '../components/symbols'
import { pillStyle } from '../components/ui/choice-styles'
import { showToast } from '../components/ui/toast'
import { gql } from '../generated'
import { FTUBE_ORIGIN } from '../origins'
import { copyShareLink } from '../player/quick-share'
import { channelLinks } from './channel-links'

export const CHANNEL_ABOUT_QUERY = gql(`
  query ChannelAbout($id: ID!) {
    channelAbout(id: $id) {
      description
      biography
      country
      joinedDateText
      viewCountText
      subscriberCountText
      videoCountText
      canonicalUrl
      links { title url displayUrl }
    }
  }
`)

type About = NonNullable<ChannelAboutQuery['channelAbout']>

const style = css`
  display: grid;
  gap: 3.2rem;
  padding: 2.4rem 0;
  font-size: 1.4rem;
  line-height: 2.1rem;
  overflow-wrap: anywhere;

  &.columns {
    grid-template-columns: minmax(0, 1.8fr) minmax(24rem, 1fr);
    column-gap: clamp(3.2rem, 6vw, 9.6rem);
  }

  h2 {
    margin: 0 0 1.6rem;
    font-size: 2rem;
    line-height: 2.6rem;
    font-weight: 700;
  }

  .about-description {
    margin: 0 0 2.8rem;
    white-space: pre-wrap;
  }

  .about-description:last-child {
    margin-bottom: 0;
  }

  ul {
    display: grid;
    gap: 1.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  a {
    color: var(--accent);
  }

  a:hover {
    text-decoration: underline;
  }

  .about-links span {
    display: block;
    font-weight: 500;
  }

  .about-details {
    margin-bottom: 2.4rem;
  }

  .about-details li {
    display: flex;
    gap: 1.6rem;
    align-items: flex-start;
  }

  .about-details svg {
    flex: none;
    color: var(--text-secondary);
  }

  .views {
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }

  @media (max-width: 760px) {
    &.columns {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`

const canonicalChannelUrl = (value: string | null | undefined) => {
  if (!value) return
  try {
    const url = new URL(value, 'https://www.youtube.com')
    if (!['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname)
      || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port
      || !/^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/?$/.test(url.pathname)) return
    return `https://www.youtube.com${url.pathname}`
  } catch {
    return
  }
}

const shareChannel = async (channel: Channel, button: HTMLButtonElement) => {
  const url = `${FTUBE_ORIGIN}/channel/${encodeURIComponent(channel.id)}`
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: channel.name, url })
      return
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
    }
  }
  const copied = await copyShareLink(url, button)
  showToast(copied ? 'Link copied to clipboard' : 'Could not copy the link')
}

/** The linkable About page shares the header's request and preserves the source's localized counts. */
export const ChannelAbout = ({ channel, about, pending }: { channel: Channel, about?: About, pending: boolean }) => {
  const text = about?.description ?? channel.description
  const links = channelLinks(about?.links)
  const canonical = canonicalChannelUrl(about?.canonicalUrl)
  const details = [
    { key: 'views', icon: Views, value: about?.viewCountText },
    { key: 'joined', icon: Calendar, value: about?.joinedDateText },
    { key: 'country', icon: Explore, value: about?.country },
    { key: 'subscribers', icon: Groups, value: about?.subscriberCountText ?? channel.subscriberCountText },
    { key: 'videos', icon: Videos, value: about?.videoCountText ?? channel.videoCountText },
  ].filter(detail => detail.value)
  const hasDescription = Boolean(text || about?.biography || links.length)
  return (
    <section css={style} className={hasDescription ? 'columns' : undefined} aria-label='About' aria-busy={pending}>
      {hasDescription && (
        <div>
          {text && (
            <>
              <h2>Description</h2>
              <p className='about-description' dir='auto'>{text}</p>
            </>
          )}
          {about?.biography && (
            <>
              <h2>Biography</h2>
              <p className='about-description'>{about.biography}</p>
            </>
          )}
          {links.length > 0 && (
            <>
              <h2>Links</h2>
              <ul className='about-links'>
                {links.map(link => (
                  <li key={link.url}>
                    <span>{link.title}</span>
                    <OutLink href={link.url}>{link.displayUrl || link.url}</OutLink>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <div>
        <h2>Channel details</h2>
        {(details.length > 0 || canonical) && (
          <ul className='about-details'>
            {details.map(({ key, icon: Icon, value }) => (
              <li key={key} className={key === 'views' ? key : undefined}><Icon size={22} /><span>{value}</span></li>
            ))}
            {canonical && (
              <li>
                <ChannelIcon size={22} />
                <a href={canonical} target='_blank' rel='noreferrer noopener'>{canonical}</a>
              </li>
            )}
          </ul>
        )}
        <button type='button' css={pillStyle} onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => void shareChannel(channel, event.currentTarget)}>
          <Share size={20} />Share channel
        </button>
      </div>
    </section>
  )
}
