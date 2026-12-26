import type { ComponentChildren } from 'preact'

import type { ChannelLink, ChannelViewQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { Globe } from 'lucide-react'
import { useMemo } from 'preact/hooks'
import { Link } from 'wouter'

import { useMediaQuery } from '../app'
import { OutLink } from '../components/out-link'
import { VerifiedBadge } from '../components/verified-badge'
import { channelLinks } from './channel-links'

const style = css`
  container: channel-header / inline-size;
  --portrait: 13.2rem;
  --inset: 1.6rem;

  .artwork { position: relative; }

  .banner {
    display: block;
    width: 100%;
    aspect-ratio: 6.2 / 1;
    min-height: 7.2rem;
    border-radius: 1.6rem;
    object-fit: cover;
    background: var(--bg-elevated);
  }

  .identity {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) fit-content(48%);
    align-items: center;
    gap: 1.2rem 2rem;
  }

  .artwork + .identity { padding: 1.2rem 0 0 var(--inset); }

  .avatar-wrap {
    position: relative;
    display: block;
    width: var(--portrait);
    height: var(--portrait);
    padding: 0.4rem;
    border-radius: 50%;
    background: var(--bg-base);
  }

  .artwork + .identity .avatar-wrap {
    align-self: start;
    margin-top: calc(var(--portrait) * -0.5);
  }

  .avatar-wrap.live {
    box-shadow: 0 0 0 0.25rem var(--live), 0 0 0 0.55rem var(--bg-base);
  }

  .avatar-live-badge {
    position: absolute;
    bottom: -0.6rem;
    left: 50%;
    transform: translateX(-50%);
    padding: 0.15rem 0.6rem;
    border: 0.2rem solid var(--bg-base);
    border-radius: 0.4rem;
    background: var(--live);
    color: #fff;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.4rem;
    letter-spacing: 0.04em;
    pointer-events: none;
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: var(--bg-chip);
    object-fit: cover;
    color: var(--text-primary);
    font-size: calc(var(--portrait) * 0.4);
    font-weight: 500;
  }

  .info { min-width: 0; }

  .name {
    display: flex;
    align-items: center;
    color: var(--text-primary);
    font-size: 3.2rem;
    line-height: 3.8rem;
    font-weight: 700;
  }

  .description-text, .site {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .meta, .description {
    margin-top: 0.4rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .name span, .meta {
    min-width: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }

  .description {
    display: flex;
    gap: 0.4rem;
    width: fit-content;
    max-width: min(60rem, 100%);
  }

  .more { flex: none; font-weight: 500; color: var(--text-primary); }
  .description:hover .more { text-decoration: underline; }

  .subscribe-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
  }

  .owner-action {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
  }

  .owner-action:hover { background: var(--bg-chip-hover); }

  .links {
    width: fit-content;
    max-width: 100%;
    display: flex;
    align-items: center;
    margin-top: 1.2rem;
    padding-inline: 0.4rem;
    border-radius: 2.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
  }

  .artwork .links {
    position: absolute;
    right: var(--inset);
    bottom: 1.2rem;
    margin: 0;
    max-width: calc(100% - var(--portrait) - 3 * var(--inset));
    background: rgb(0 0 0 / 78%);
    color: #fff;
  }

  .links a {
    display: flex;
    justify-content: center;
    align-items: center;
    min-width: 4rem;
    height: 4rem;
    padding-inline: 1rem;
    gap: 0.6rem;
    border-radius: 2rem;
    color: inherit;
  }

  .links a:is(:hover, :focus-visible) { background: var(--bg-hover-strong); }
  .artwork .links a:is(:hover, :focus-visible) { background: rgb(255 255 255 / 18%); }
  .links a:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
  .links svg, .more-links { flex: none; }
  .site { max-width: 15rem; }
  .links-skeleton { width: 14rem; height: 4rem; }

  &.skeleton-pulse, .links-skeleton { animation: channel-skeleton-pulse 1.6s ease-in-out infinite; }
  .placeholder { background: var(--bg-elevated); border-radius: 0.6rem; }
  .name.placeholder { width: min(24rem, 70%); height: 1lh; }
  .meta.placeholder { width: min(28rem, 85%); height: 1lh; }
  .description.placeholder { width: min(42rem, 100%); height: 1lh; }
  .subscribe-row.placeholder { width: 11rem; height: 3.6rem; border-radius: 2rem; justify-self: end; }

  @container channel-header (max-width: 75rem) {
    .identity { --portrait: 10.4rem; grid-template-columns: auto minmax(0, 1fr); gap: 1.2rem; }
    .name { font-size: 2.6rem; line-height: 3.2rem; }
    .subscribe-row { grid-column: 1 / -1; }
  }

  @container channel-header (max-width: 55rem) {
    .artwork, .identity { --portrait: 7.6rem; --inset: 0.8rem; }
    .artwork .links { bottom: 0.8rem; }
    .name { font-size: 2.2rem; line-height: 2.6rem; }
    .meta, .description { font-size: 1.3rem; line-height: 1.8rem; }
    .avatar-live-badge { font-size: 1rem; }
    .subscribe-row { gap: 0.6rem; }
    .subscribe-row > .owner-action,
    .subscribe-row > div > button,
    .subscribe-row .subscribe { padding-inline: 1rem; }
  }

  /* a phone with the browser's text at double size: beside the portrait there is no room for the name, nor for the links */
  @container channel-header (max-width: 24rem) {
    .identity { grid-template-columns: minmax(0, 1fr); }
    .artwork + .identity .avatar-wrap { margin-top: 0; }
    .artwork .links { position: static; max-width: 100%; margin-top: 0.8rem; }
  }
`

// Use the destination host for service marks. Rendering a banner never fetches icons from third-party sites.
const serviceMark = (host: string) => {
  switch (host) {
    case 'instagram.com': return (
      <>
        <rect x='2.5' y='2.5' width='19' height='19' rx='5.5' fill='none' stroke='currentColor' strokeWidth='2' />
        <circle cx='12' cy='12' r='4.5' fill='none' stroke='currentColor' strokeWidth='2' />
        <circle cx='17.8' cy='6.2' r='1.3' />
      </>
    )
    case 'twitter.com':
    case 'x.com': return <path fillRule='evenodd' d='M2 2h6.4l5.1 6.9L19.5 2H22l-7.4 8.5L22 22h-6.3l-5.5-7.5L3.7 22H1.2l7.9-9.1L2 2Zm3.2 1.8 11.4 16.4h2.3L7.5 3.8z' />
    case 'facebook.com': return <path d='M14.2 22v-9h3l.5-3.5h-3.5V7c0-1 .3-1.7 1.8-1.7h2V2.2a26 26 0 0 0-2.9-.2C12.2 2 10 3.8 10 7v2.5H7V13h3v9z' />
    case 'tiktok.com': return <path d='M14 2h3a5 5 0 0 0 5 5v3.5a8 8 0 0 1-5-1.7v6.7a6.5 6.5 0 1 1-6.5-6.4v3.5a3 3 0 1 0 3 3V2z' />
    case 'youtube.com':
    case 'youtu.be': return <path fillRule='evenodd' d='M2 6Q3 4 12 4t10 2q1 2 1 6t-1 6q-1 2-10 2T2 18q-1-2-1-6t1-6Zm8 2v8l7-4z' />
    case 'open.spotify.com':
    case 'spotify.com': return (
      <path d='M4 8q9-3 16 1M5 12q7-2.5 14 1M6 16q6-2 12 1' fill='none' stroke='currentColor' strokeWidth='2.5' strokeLinecap='round' />
    )
    case 'twitch.tv': return <path fillRule='evenodd' d='M4 2h18v13l-5 5h-4l-3 3H7v-3H2V6Zm2 2v13h4v3l3-3h4l3-3V4Zm4 3h2v6h-2zm5 0h2v6h-2z' />
    default: return undefined
  }
}

const CreatorLinks = ({ links: source, aboutHref, pending }: { links?: readonly ChannelLink[], aboutHref: string, pending: boolean }) => {
  const links = useMemo(() => channelLinks(source), [source])
  const compact = useMediaQuery('(max-width: 600px)')
  const visible = links.slice(0, compact ? 2 : 4)
  const remaining = links.length - visible.length
  if (!links.length) return pending ? <div className='links links-skeleton' aria-hidden='true' /> : null

  return (
    <div className='links' role='group' aria-label='Channel links'>
      {visible.map(({ url, host, title }, index) => {
        const mark = serviceMark(host)
        const label = title === host ? host : `${title} (${host})`
        const showTitle = !mark || index === 0 || visible.some(other => other.host === host && other.url !== url)
        return (
          <OutLink key={url} href={url} aria-label={label} title={label}>
            {mark
              ? <svg width='20' height='20' viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>{mark}</svg>
              : <Globe size={20} strokeWidth={1.75} aria-hidden='true' />}
            {showTitle && <span className='site'>{title}</span>}
          </OutLink>
        )
      })}
      {remaining > 0 && (
        <Link className='more-links' href={aboutHref} aria-label={`${remaining} more ${remaining === 1 ? 'link' : 'links'}`}>
          +{remaining}
        </Link>
      )}
    </div>
  )
}

/** One channel identity and action row across all of its tabs, including the live avatar playback link. */
export const ChannelHeader = ({ channel, meta, aboutHref, links, pending, children }: {
  channel: ChannelViewQuery['channel']['channel']
  meta?: string
  aboutHref?: string
  links?: readonly ChannelLink[]
  pending: boolean
  children: ComponentChildren
}) => {
  const destinations = aboutHref && <CreatorLinks links={links} aboutHref={aboutHref} pending={pending} />
  const portrait = (
    <>
      {channel.avatar
        ? <img className='avatar' src={channel.avatar} alt='' />
        : <span className='avatar fallback' aria-hidden='true'>{Array.from(channel.name)[0]?.toUpperCase()}</span>}
      {channel.isLive && <span className='avatar-live-badge'>LIVE</span>}
    </>
  )

  return (
    <header className='header' css={style}>
      {channel.banner && (
        <div className='artwork'>
          <img className='banner' src={channel.banner} alt='' />
          {destinations}
        </div>
      )}
      <div className='identity'>
        {channel.isLive && channel.liveVideoId
          ? (
            <Link href={`/watch?v=${encodeURIComponent(channel.liveVideoId)}`} className='avatar-wrap live' aria-label={`Watch ${channel.name} live`}>
              {portrait}
            </Link>
          )
          : <div className={channel.isLive ? 'avatar-wrap live' : 'avatar-wrap'}>{portrait}</div>}
        <div className='info'>
          <h1 className='name'><span>{channel.name}</span><VerifiedBadge channel={channel} size={20} /></h1>
          {meta && <p className='meta'>{meta}</p>}
          {aboutHref
            ? (
              <Link className='description' href={aboutHref}>
                <span className='description-text'>{channel.description || 'More about this channel'}</span>
                {channel.description && <span className='more'>...more</span>}
              </Link>
            )
            : channel.description && <p className='description'><span className='description-text'>{channel.description}</span></p>}
        </div>
        <div className='subscribe-row'>{children}</div>
      </div>
      {!channel.banner && destinations}
    </header>
  )
}

/** Reserve the same banner, overlap and responsive action rows before channel data arrives. */
export const ChannelHeaderSkeleton = () => (
  <header className='header skeleton-pulse' css={style} aria-hidden='true'>
    <div className='artwork'><div className='banner' /></div>
    <div className='identity'>
      <div className='avatar-wrap'><div className='avatar' /></div>
      <div className='info'>
        <div className='placeholder name' />
        <div className='placeholder meta' />
        <div className='placeholder description' />
      </div>
      <div className='placeholder subscribe-row' />
    </div>
  </header>
)
