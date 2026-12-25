import type { PlaybackRefusal } from '../frame/protocol'

import { css } from '@emotion/react'

import { isComing } from '../frame/protocol'
import { signIn } from '../sign-in'

// as youtube.com writes it: "December 28 at 6:00 AM"
const START = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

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
    &.slate {
      display: none;
    }
  }

  @container player (max-width: 600px) {
    &.notice {
      padding: 0 2.4rem;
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
 * what it takes to watch it, leads to youtube.com. A player on another site has no Sign in.
 */
export const RefusalScreen = ({ refusal, videoId, offer, embedded = false }: {
  refusal: PlaybackRefusal
  videoId: string
  offer?: string | null
  embedded?: boolean
}) => {
  if (isComing(refusal)) {
    return (
      <div css={style} className='slate' data-refusal data-playability-status={refusal.status}>
        <div className='refusal-slate'>
          <p className='refusal-title'>{refusal.title}</p>
          {refusal.startsAt
            ? <time className='refusal-text' dateTime={new Date(refusal.startsAt).toISOString()}>{START.format(refusal.startsAt)}</time>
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
  if (offer && refusal.status === 'UNPLAYABLE') {
    return (
      <div css={style} className='notice' data-refusal data-playability-status={refusal.status}>
        <p className='refusal-title'>{offer}</p>
        <a className='refusal-action' href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} target='_blank' rel='noopener noreferrer'>
          Watch on YouTube
        </a>
      </div>
    )
  }
  return (
    <div css={style} className='notice' data-refusal data-playability-status={refusal.status}>
      <p className='refusal-title'>{refusal.title}</p>
      {description}
      {refusal.signIn && !embedded
        ? <button type='button' className={refusal.largeSignIn ? 'refusal-action large' : 'refusal-action'} title='Sign in' onClick={signIn}>Sign in</button>
        : undefined}
    </div>
  )
}
