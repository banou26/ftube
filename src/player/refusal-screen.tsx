import type { ComponentChildren } from 'preact'
import type { PlaybackRefusal } from '../frame/protocol'

import { css } from '@emotion/react'

import { isComing, isLoginPrompt, NOT_IN_FTUBE, SPHERICAL_VIDEO } from '../frame/protocol'
import { startText } from './coming'

// youtube.com's two screens, measured in its 880 px player on 2026-11-10
const style = css`
  position: absolute;
  inset: 0;
  color: #ffffff;
  font-family: Roboto, Arial, sans-serif;

  &.notice {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: flex-start;
    padding: 0 12%;
    cursor: default;
    background: radial-gradient(circle at 72% 50%, rgba(88, 20, 100, 0.55), transparent 42%), #0f0f0f;
  }

  .refusal-title {
    margin: 0;
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 3.2rem;
  }

  .refusal-text {
    margin: 1.6rem 0 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: rgba(255, 255, 255, 0.7);
  }

  .refusal-action {
    display: inline-flex;
    align-items: center;
    margin-top: 1.6rem;
    height: 4rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 2rem;
    background: #ffffff;
    color: #000000;
    font-size: 1.4rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
  }

  .refusal-action.large {
    height: 4.8rem;
    padding: 0 2rem;
    border-radius: 2.4rem;
    font-size: 1.8rem;
  }

  .refusal-action:hover {
    background: #d9d9d9;
  }

  .refusal-ways {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0 0.8rem;
  }

  .youtube-player, .refusal-ways.login a { gap: 0.6rem; }

  .youtube-player ~ .refusal-action,
  .refusal-action.secondary {
    background: rgba(255, 255, 255, 0.1);
    color: #ffffff;
  }

  .youtube-player ~ .refusal-action:hover,
  .refusal-action.secondary:hover {
    background: rgba(255, 255, 255, 0.2);
  }

  .refusal-action:focus-visible {
    outline: 2px solid #3ea6ff;
    outline-offset: 2px;
  }

  /* a members-only video: its thumbnail under a 75% black, the channel's avatar beside the text */
  &.offer {
    background: #000000;
    cursor: default;
  }

  .refusal-backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  &.offer::after {
    content: '';
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.75);
  }

  .refusal-offer {
    position: absolute;
    z-index: 1;
    top: 5.6rem;
    left: 2.1rem;
    right: 2.1rem;
    display: flex;
    gap: 1rem;
    color: #eeeeee;
  }

  .refusal-avatar {
    flex: none;
    width: 10rem;
    height: 10rem;
    border-radius: 50%;
  }

  &.offer .refusal-title {
    font-size: 2rem;
    font-weight: 400;
    line-height: 2.4rem;
  }

  &.offer .refusal-text {
    margin: 0;
    color: inherit;
    line-height: 1.68rem;
  }

  /* a stream that has not begun, in the corner of its picture */
  &.slate {
    display: flex;
    align-items: flex-end;
    padding: 1.2rem;
  }

  .refusal-slate {
    padding: 0.8rem 1.2rem;
    border-radius: 0.8rem;
    background: rgba(0, 0, 0, 0.8);
  }

  &.slate .refusal-title {
    font-size: 1.5rem;
    font-weight: 400;
    line-height: 2rem;
  }

  &.slate .refusal-text {
    display: block;
    margin: 0;
    color: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.6rem;
  }

  /* the dock of a phone has room for the picture alone */
  @container player (max-width: 160px) {
    & > :not(.refusal-backdrop) {
      display: none;
    }
  }

  @container player (max-width: 600px) {
    &.notice {
      padding: 0 2.4rem;
    }

    &.notice:has(.refusal-ways.login) {
      padding-inline: min(2.4rem, 4cqw);
      justify-content: safe center;
      overflow: auto;
    }

    .refusal-title,
    &.offer .refusal-title {
      font-size: 1.6rem;
      line-height: 2.2rem;
    }

    .refusal-text {
      margin-top: 0.8rem;
      font-size: 1.2rem;
      line-height: 1.6rem;
    }

    .refusal-ways.login .refusal-action {
      margin-top: 0.8rem;
      height: 3.6rem;
      padding: 0 1rem;
      font-size: 1.3rem;
    }

    .refusal-offer {
      top: 1.6rem;
      left: 1.6rem;
      right: 1.6rem;
    }

    .refusal-avatar {
      width: 4.8rem;
      height: 4.8rem;
    }
  }
`

/**
 * What the player shows in place of a video upstream refused, laid out as youtube.com does. A film, which says in `offer`
 * what it takes to watch it, a 360° video and one refused where FKN's server is lead to youtube.com, the last also to the
 * `extension` (./get-extension.tsx). A player on another site offers neither that nor Sign in, and so has no `onSignIn`.
 */
export const RefusalScreen = ({ refusal, videoId, offer, onSignIn, onRetry, extension, youtubePlayer }: {
  refusal: PlaybackRefusal
  videoId: string
  offer?: string | null
  onSignIn?: () => void
  onRetry?: () => void
  extension?: ComponentChildren
  youtubePlayer?: ComponentChildren
}) => {
  if (isComing(refusal)) {
    return (
      <div css={style} className='slate' data-refusal data-playability-status={refusal.status}>
        <div className='refusal-slate'>
          <p className='refusal-title'>{refusal.title}</p>
          {refusal.startsAt
            ? <time className='refusal-text' dateTime={new Date(refusal.startsAt).toISOString()}>{startText(refusal.startsAt)}</time>
            : undefined}
        </div>
      </div>
    )
  }
  const description = refusal.description ? <p className='refusal-text'>{refusal.description}</p> : undefined
  if (refusal.avatar !== undefined || refusal.thumbnail !== undefined) {
    return (
      <div css={style} className='offer' data-refusal data-playability-status={refusal.status}>
        {refusal.thumbnail ? <img className='refusal-backdrop' src={refusal.thumbnail} alt='' /> : undefined}
        <div className='refusal-offer'>
          {refusal.avatar ? <img className='refusal-avatar' src={refusal.avatar} alt='' /> : undefined}
          <div>
            <p className='refusal-title'>{refusal.title}</p>
            {description}
          </div>
        </div>
      </div>
    )
  }
  if (refusal.title === NOT_IN_FTUBE || refusal.title === SPHERICAL_VIDEO || (offer && refusal.status === 'UNPLAYABLE')) {
    return (
      <div css={style} className='notice' data-refusal data-playability-status={refusal.status}>
        <p className='refusal-title'>{offer || refusal.title}</p>
        <div className='refusal-ways'>
          <a className='refusal-action' href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} target='_blank' rel='noopener noreferrer'>
            Watch on YouTube
          </a>
          {offer || refusal.title === SPHERICAL_VIDEO ? undefined : extension}
        </div>
      </div>
    )
  }
  const login = isLoginPrompt(refusal)
  return (
    <div css={style} className='notice' role='status' data-refusal data-playability-status={refusal.status}>
      <p className='refusal-title'>{refusal.title}</p>
      {description}
      <div className={login ? 'refusal-ways login' : 'refusal-ways'}>
        {login ? youtubePlayer : undefined}
        {(refusal.signIn || login) && onSignIn
          ? <button type='button' className={refusal.largeSignIn ? 'refusal-action large' : 'refusal-action'} title='Sign in' onClick={onSignIn}>Sign in</button>
          : undefined}
        {(refusal.manualRetry || login) && onRetry
          ? <button type='button' className='refusal-action secondary' data-playback-retry onClick={onRetry}>Retry</button>
          : undefined}
        {login && onSignIn
          ? (
            <a className='refusal-action secondary' href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} target='_blank' rel='noopener noreferrer'>
              Watch on YouTube <span aria-hidden='true'>↗</span>
            </a>
          )
          : undefined}
      </div>
    </div>
  )
}
