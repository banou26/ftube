import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { gql } from '../generated'
import { FTUBE_ORIGIN } from '../origins'
import { getFullscreenElement } from '../player/fullscreen'
import { watchLink } from '../player/links'
import { subscribeFknInsetTop } from '../player/miniplayer-size'
import { copyShareLink } from '../player/quick-share'
import { askToSignIn } from '../sign-in'
import { creatorPlacement } from './creator-placement'
import { lineFor } from './data-failure'
import { formatDuration } from './format'
import { FollowButton } from './follow-button'
import { useToggleSubscription } from './subscribe-button'
import { More, Playlists, Share, Videos } from './symbols'
import { Thumbnail } from './thumbnail'
import { useBackCloses } from './ui/back-closes'
import { floatingTopInset } from './ui/popup'
import { showToast } from './ui/toast'
import { VerifiedBadge } from './verified-badge'

const COMMENT_PROFILE_CARD_QUERY = gql(`
  query CommentProfileCard($id: ID!) {
    channel(id: $id, tab: VIDEOS) {
      channel {
        id
        name
        avatar
        handle
        subscriberCountText
        videoCountText
        banner
        description
        isSubscribed
        isVerified
        isVerifiedArtist
      }
      videos {
        items {
          id
          title
          thumbnail
          durationSeconds
          publishedText
        }
      }
    }
    channelAbout(id: $id) {
      joinedDateText
    }
  }
`)

/** Known identity fields displayed immediately while the full channel is loading. */
export type CommentProfileAuthor = {
  id: string
  name: string
  avatar?: string | null
  handle?: string | null
  subscriberCountText?: string | null
  videoCountText?: string | null
  isSubscribed?: boolean | null
  isVerified?: boolean | null
  isVerifiedArtist?: boolean | null
}

const PREVIEW_VIDEOS = 3
let dismissCurrent: (() => void) | undefined

const style = css`
  position: fixed;
  z-index: calc(var(--z-dialog) + 1);
  width: 34rem;
  max-width: calc(100vw - 1.6rem);
  max-height: calc(100vh - 1.6rem - var(--fkn-inset-top, 0px));
  max-height: calc(100dvh - 1.6rem - var(--fkn-inset-top, 0px));
  border: 1px solid var(--border-subtle);
  border-radius: 1.2rem;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--bg-menu);
  box-shadow: var(--shadow-menu);
  color: var(--text-primary);

  .banner {
    display: block;
    width: 100%;
    height: 5.6rem;
    object-fit: cover;
    background: var(--bg-elevated);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    padding: 1.4rem 1.4rem 1rem;
  }

  .avatar {
    flex: none;
    width: 5.2rem;
    height: 5.2rem;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-chip);
  }

  .avatar.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 2rem;
    font-weight: 500;
  }

  .identity {
    flex: 1;
    min-width: 0;
  }

  .name-row {
    display: flex;
    align-items: center;
    font-size: 1.6rem;
    font-weight: 600;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  .name-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .handle {
    margin-top: 0.1rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    margin-top: 0.3rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    padding: 0 1.4rem 1.2rem;
  }

  .sub-btn,
  .view-channel {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 3.6rem;
    padding: 0 1.4rem;
    border: none;
    border-radius: 1.8rem;
    font-size: 1.3rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .sub-btn {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .sub-btn:hover:not(:disabled) {
    background: var(--bg-inverse-hover);
  }

  .sub-btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .sub-btn.subscribed {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .sub-btn.subscribed:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .view-channel {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .view-channel:hover {
    background: var(--bg-chip-hover);
  }

  .more,
  .more-items > * {
    display: flex;
    align-items: center;
    gap: 1rem;
    border: none;
    border-radius: 0.8rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
    font: inherit;
    text-decoration: none;
    min-height: 3.6rem;
  }

  .more {
    justify-content: center;
    width: 3.6rem;
    border-radius: 50%;
  }

  .more-items {
    display: grid;
    margin: 0 1.4rem 1.2rem;
    font-size: 1.3rem;
  }

  .more-items > * {
    padding: 0 1rem;
  }

  .more:hover,
  .more[aria-expanded='true'],
  .more-items > :hover {
    background: var(--bg-hover);
  }

  .description {
    margin: 0 1.4rem 1.2rem;
    padding: 0;
    font-size: 1.2rem;
    line-height: 1.7rem;
    color: var(--text-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .videos {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.8rem;
    padding: 0 1.4rem 1.4rem;
  }

  .video {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    color: var(--text-primary);
    text-decoration: none;
  }

  .thumb {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 0.6rem;
    overflow: hidden;
    background: var(--bg-elevated);
  }

  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .duration {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
    padding: 0 0.3rem;
    border-radius: 0.3rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.5rem;
  }

  .video-title {
    font-size: 1.1rem;
    font-weight: 500;
    line-height: 1.5rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .note {
    margin: 0;
    padding: 0 1.4rem 1.2rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }
`

const placeBeside = (card: HTMLElement, anchor: HTMLElement) => {
  const { clientWidth, clientHeight } = card.ownerDocument.documentElement
  const { left, top } = creatorPlacement(
    anchor.getBoundingClientRect(),
    { width: card.offsetWidth, height: card.offsetHeight },
    { width: clientWidth, height: clientHeight, inset: floatingTopInset(card) },
  )
  card.style.left = `${left}px`
  card.style.top = `${top}px`
}

/** One preview shared by commenter avatars, channel bylines and the subscriptions rail. */
export const CommentProfileCard = (
  { author, anchor, onClose, onEnter, onLeave, focusOnOpen }: {
    author: CommentProfileAuthor
    anchor: HTMLElement
    onClose: () => void
    onEnter?: () => void
    onLeave?: () => void
    focusOnOpen?: boolean
  },
) => {
  const cardRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const [more, setMore] = useState(false)
  const moreId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useBackCloses(true, onClose)
  const { fetching: subscribing, toggle } = useToggleSubscription()
  const [subscribedOverride, setSubscribedOverride] = useState<boolean | undefined>(undefined)

  const [{ data, error, fetching }] = useQuery({
    query: COMMENT_PROFILE_CARD_QUERY,
    variables: { id: author.id },
    requestPolicy: 'cache-first',
  })

  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card) return
    const dismiss = () => onCloseRef.current()
    dismissCurrent?.()
    dismissCurrent = dismiss
    const update = () => {
      if (!anchor.isConnected) {
        onCloseRef.current()
        return
      }
      placeBeside(card, anchor)
    }
    update()
    window.addEventListener('scroll', update, { capture: true, passive: true })
    window.addEventListener('resize', update)
    const resizeObserver = new ResizeObserver(update)
    resizeObserver.observe(card)
    resizeObserver.observe(anchor)
    const mutationObserver = new MutationObserver(() => {
      if (!anchor.isConnected) onCloseRef.current()
    })
    if (document.body) mutationObserver.observe(document.body, { childList: true, subtree: true })
    const unsubscribeInset = subscribeFknInsetTop(update)
    return () => {
      if (dismissCurrent === dismiss) dismissCurrent = undefined
      window.removeEventListener('scroll', update, { capture: true })
      window.removeEventListener('resize', update)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      unsubscribeInset()
    }
  }, [anchor])

  useLayoutEffect(() => {
    if (focusOnOpen) cardRef.current?.querySelector<HTMLElement>('.view-channel')?.focus({ preventScroll: true })
  }, [focusOnOpen])

  useLayoutEffect(() => {
    const onOutside = (event: Event) => {
      const card = cardRef.current
      const target = event.target
      if (target instanceof Node && (card?.contains(target) || anchor.contains(target))) return
      onCloseRef.current()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const card = cardRef.current
      if (!card) return
      const focused = document.activeElement
      if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const controls = card.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')
        if (focused === anchor && !event.shiftKey) {
          event.preventDefault()
          event.stopPropagation()
          controls[0]?.focus()
        } else if (card.contains(focused)) {
          // The guide drawer traps Tab on the document. Keep Tab local while the portalled card owns focus.
          event.stopPropagation()
          if (focused === controls[event.shiftKey ? 0 : controls.length - 1]) {
            event.preventDefault()
            anchor.focus({ preventScroll: true })
            onCloseRef.current()
          }
        }
        return
      }
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (more) {
        setMore(false)
        moreRef.current?.focus({ preventScroll: true })
        return
      }
      if (card.contains(focused)) anchor.focus({ preventScroll: true })
      onCloseRef.current()
    }
    const onBlur = () => {
      if (document.activeElement instanceof HTMLIFrameElement) onCloseRef.current()
    }
    document.addEventListener('pointerdown', onOutside, true)
    document.addEventListener('focusin', onOutside)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onOutside, true)
      document.removeEventListener('focusin', onOutside)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [anchor, more])

  const details = data?.channel?.channel
  const avatar = details?.avatar ?? author.avatar
  const name = details?.name ?? author.name
  const handle = details?.handle ?? author.handle
  const joinedDateText = data?.channelAbout?.joinedDateText
  const meta = [details?.subscriberCountText ?? author.subscriberCountText, details?.videoCountText ?? author.videoCountText]
    .filter((part): part is string => Boolean(part))
    .join(' • ')
  const badgeChannel = {
    isVerified: details?.isVerified ?? author.isVerified,
    isVerifiedArtist: details?.isVerifiedArtist ?? author.isVerifiedArtist,
  }
  const rawSubscribed = subscribedOverride ?? details?.isSubscribed ?? author.isSubscribed
  const isSubscribed = rawSubscribed === true
  const videos = (data?.channel?.videos?.items ?? []).slice(0, PREVIEW_VIDEOS)
  const channelHref = `/channel/${author.id}`
  const copyChannel = async () => {
    const copied = await copyShareLink(`${FTUBE_ORIGIN}${channelHref}`, anchor)
    showToast(copied ? 'Link copied to clipboard' : 'Could not copy the link')
    setMore(false)
    moreRef.current?.focus({ preventScroll: true })
  }

  const onSubscribe = () => {
    if (subscribing || (fetching && !data)) return
    if (rawSubscribed === undefined || rawSubscribed === null) {
      askToSignIn('Subscribing')
      return
    }
    void toggle(author.id, isSubscribed, restored => setSubscribedOverride(restored)).then((next) => {
      if (next !== undefined) setSubscribedOverride(next)
    })
  }

  return createPortal(
    <div
      ref={cardRef}
      css={style}
      role='dialog'
      aria-label={`${name} profile`}
      data-creator-card={author.id}
      data-comment-profile-card={author.id}
      onPointerEnter={onEnter}
      onPointerLeave={() => { if (!cardRef.current?.contains(document.activeElement)) onLeave?.() }}
      onFocusIn={onEnter}
    >
      {details?.banner ? <img className='banner' src={details.banner} alt='' referrerpolicy='no-referrer' /> : undefined}
      <div className='head'>
        {avatar
          ? <img className='avatar' src={avatar} alt='' referrerpolicy='no-referrer' />
          : <span className='avatar fallback' aria-hidden='true'>{name.slice(0, 1).toUpperCase()}</span>}
        <div className='identity'>
          <div className='name-row'>
            <span className='name-text'>{name}</span>
            <VerifiedBadge channel={badgeChannel} size={14} />
          </div>
          {handle ? <div className='handle'>{handle.startsWith('@') ? handle : `@${handle}`}</div> : undefined}
          {meta ? <div className='meta'>{meta}</div> : undefined}
          {joinedDateText ? <div className='meta'>{joinedDateText}</div> : undefined}
        </div>
      </div>
      <div className='actions'>
        {/* disabled at first: the comment has the channel's handle for a name */}
        <FollowButton className='sub-btn' channel={{ id: author.id, name, avatar }} disabled={fetching && !data}>
          <button
            type='button'
            className={isSubscribed ? 'sub-btn subscribed' : 'sub-btn'}
            disabled={subscribing || (fetching && !data)}
            aria-pressed={isSubscribed}
            onClick={onSubscribe}
          >
            {isSubscribed ? 'Subscribed' : 'Subscribe'}
          </button>
        </FollowButton>
        <Link href={channelHref} className='view-channel' onClick={onClose}>
          View channel
        </Link>
        <button
          type='button'
          className='more'
          ref={moreRef}
          aria-label='More'
          title='More'
          aria-expanded={more}
          aria-controls={more ? moreId : undefined}
          onClick={() => setMore(value => !value)}
        >
          <More size={20} />
        </button>
      </div>
      {more && (
        <div id={moreId} className='more-items' role='group' aria-label='More channel actions'>
          <Link href={`${channelHref}/videos`} onClick={onClose}><Videos size={18} />Videos</Link>
          <Link href={`${channelHref}/playlists`} onClick={onClose}><Playlists size={18} />Playlists</Link>
          <button type='button' onClick={() => void copyChannel()}><Share size={18} />Copy channel link</button>
        </div>
      )}
      {details?.description ? <p className='description'>{details.description}</p> : undefined}
      {error && !data
        ? <p className='note'>{lineFor(error)}</p>
        : videos.length > 0
          ? (
            <div className='videos'>
              {videos.map(video => {
                const duration = formatDuration(video.durationSeconds)
                return (
                  <Link key={video.id} href={watchLink('', video.id)} className='video' onClick={onClose}>
                    <div className='thumb'>
                      {video.thumbnail ? <Thumbnail src={video.thumbnail} /> : undefined}
                      {duration ? <span className='duration'>{duration}</span> : undefined}
                    </div>
                    <span className='video-title' dir='auto'>{video.title}</span>
                  </Link>
                )
              })}
            </div>
          )
          : undefined}
    </div>,
    getFullscreenElement(anchor.ownerDocument) ?? anchor.ownerDocument.body,
  )
}
