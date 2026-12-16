import type { Channel } from '../generated/graphql'

import { css } from '@emotion/react'
import { Link } from 'wouter'

import { VerifiedBadge } from '../components/verified-badge'

const tile = css`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: var(--channel-tile-width, 20.6rem);
  text-align: center;
  color: var(--text-primary);
  overflow-wrap: anywhere;

  img,
  .initial {
    width: min(13.6rem, 100%);
    aspect-ratio: 1;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-chip);
  }

  .initial {
    display: grid;
    place-items: center;
    font-size: 4.8rem;
  }

  .name {
    margin-top: 1.2rem;
    font-size: 1.4rem;
    font-weight: 500;
  }

  .subscribers {
    margin-top: 0.4rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  &:hover .name {
    text-decoration: underline;
  }
`

const grid = css`
  --channel-tile-width: 100%;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
  gap: 3.2rem 1.6rem;
  margin: 2.4rem 0;
  padding: 0;
  list-style: none;

  @media (max-width: 480px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
`

/** One featured creator, shared between the Home rail and the Channels directory. */
export const ChannelTile = ({ channel }: { channel: Channel }) => (
  <Link css={tile} className='channel-tile' href={`/channel/${encodeURIComponent(channel.id)}`}>
    {channel.avatar
      ? <img src={channel.avatar} alt='' loading='lazy' />
      : <span className='initial' aria-hidden='true'>{channel.name.slice(0, 1).toUpperCase()}</span>}
    <span className='name'>{channel.name}<VerifiedBadge channel={channel} /></span>
    {channel.handle && <span className='subscribers'>{channel.handle}</span>}
    {channel.subscriberCountText && <span className='subscribers'>{channel.subscriberCountText}</span>}
  </Link>
)

/** Only channel tiles supplied on this creator's Home appear here. */
export const FeaturedChannels = ({ channels }: { channels: readonly Channel[] }) => channels.length
  ? (
    <ul css={grid} aria-label='Featured channels'>
      {channels.map(channel => <li key={channel.id}><ChannelTile channel={channel} /></li>)}
    </ul>
  )
  : null
