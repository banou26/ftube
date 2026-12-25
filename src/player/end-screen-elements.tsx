import type { EndScreenElement } from '../frame/protocol'
import type { ChannelLike } from '../groups/store'
import type { Picture } from './end-screen-layout'
import type { UpNext } from './up-next'

import { css } from '@emotion/react'
import { Eye, EyeOff, Link as LinkIcon, ListVideo } from 'lucide-react'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { FollowButton } from '../components/follow-button'
import { useToggleSubscription } from '../components/subscribe-button'
import { ownLanguage } from '../engine/accept-language'
import { playsAsNobody } from '../engine/signed-in'
import { gql } from '../generated'
import { useSession } from '../session'
import { askToSignIn } from '../sign-in'
import { openOnClick, upNextHref } from './end-screen'
import { pictureOf, placeElement, showsAt } from './end-screen-layout'

// the elements and their images load this long before they are due rather than with the video, which most never play to
const PRELOAD_MS = 10_000

const VIDEO_TITLES_QUERY = gql(`
  query VideoTitles($ids: [ID!]!) {
    videoTitles(ids: $ids)
  }
`)

const usePicture = (video: HTMLVideoElement) => {
  const [picture, setPicture] = useState(() => pictureOf(video))
  useEffect(() => {
    const update = () => setPicture((previous) => {
      const next = pictureOf(video)
      return Object.keys(next).every(key => next[key as keyof Picture] === previous[key as keyof Picture]) ? previous : next
    })
    const observer = new ResizeObserver(update)
    observer.observe(video)
    // `resize` fires when the stream's own size changes, which the element's box does not show
    video.addEventListener('resize', update)
    video.addEventListener('loadedmetadata', update)
    update()
    return () => {
      observer.disconnect()
      video.removeEventListener('resize', update)
      video.removeEventListener('loadedmetadata', update)
    }
  }, [video])
  return picture
}

// youtube.com sizes the text for the player class nearest the picture's width (346 to 1920), so each step starts halfway between two classes
const style = css`
  position: absolute;
  inset: 0;
  pointer-events: none;
  font-family: Roboto, Arial, sans-serif;

  .picture {
    position: absolute;
    container: end-screen / inline-size;
    font-size: 12px;
    line-height: 1.3em;
  }

  .element {
    position: absolute;
    z-index: 0;
    display: block;
    box-sizing: content-box;
    margin: -1px;
    border: 1px solid rgba(255, 255, 255, 0.4);
    box-shadow: 0 0 4px rgba(0, 0, 0, 0.5);
    color: #ffffff;
    text-decoration: none;
    cursor: pointer;
    opacity: 0;
    visibility: hidden;
    transition: visibility linear 0.2s, opacity 0.2s cubic-bezier(0, 0, 0.2, 1), border-color 0.2s;
  }

  .element.shown {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transition: visibility linear, opacity 0.2s cubic-bezier(0.4, 0, 1, 1), border-color 0.2s;
  }

  .element.shown:hover {
    z-index: 1;
    border-color: #ffffff;
  }

  /* youtube.com's miniplayer lays its hover wash over the tiles, so a click there plays or pauses instead */
  &.docked .element.shown {
    pointer-events: none;
  }

  .element::after {
    content: '';
    position: absolute;
    z-index: 3;
    inset: -1px;
    border-radius: inherit;
    background: #000000;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s;
  }

  &:has(.element.shown:hover) .element.shown:not(:hover)::after {
    opacity: 0.25;
  }

  .tile {
    overflow: hidden;
  }

  .tile > img,
  .tile::before {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .tile > img {
    object-fit: cover;
    background: #ffffff;
  }

  .tile::before {
    content: '';
    z-index: 1;
    height: 33%;
    opacity: 0.8;
    background: linear-gradient(#000000, transparent);
  }

  .tile-title {
    position: relative;
    z-index: 1;
    display: block;
    max-width: 85%;
    margin: 6px 8px;
    overflow: hidden;
    font-size: 12px;
    font-weight: 500;
    line-height: 14px;
    text-overflow: ellipsis;
    text-shadow: 0 1px 0 rgba(0, 0, 0, 0.4);
    white-space: nowrap;
  }

  .duration {
    position: absolute;
    z-index: 1;
    right: 0;
    bottom: 0;
    margin: 0 4px 4px 0;
    padding: 4px 6px;
    border-radius: 2px;
    background: rgba(0, 0, 0, 0.8);
    color: rgba(255, 255, 255, 0.8);
    line-height: 1.3em;
  }

  .count {
    position: absolute;
    z-index: 1;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 24px;
    padding-left: 8px;
    background: rgba(0, 0, 0, 0.75);
    color: rgba(255, 255, 255, 0.8);
  }

  .round {
    border: 0;
    margin: 0;
  }

  .round.channel,
  .round.channel::after,
  .round.channel .face {
    border-radius: 50%;
  }

  .face {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: block;
    overflow: hidden;
    background: #ffffff;
  }

  .face img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .link-icon {
    position: absolute;
    z-index: 2;
    right: 2px;
    bottom: 2px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 2px;
    background: #000000;
    color: #ffffff;
    transition: opacity 0.2s;
  }

  .round:hover .link-icon {
    opacity: 0;
  }

  .card {
    position: absolute;
    top: 0;
    left: 0;
    height: 100%;
    padding-left: 100%;
    opacity: 0;
    visibility: hidden;
    transition: visibility linear 0.2s, opacity 0.2s cubic-bezier(0, 0, 0.2, 1);
  }

  .opens-left .card {
    left: auto;
    right: 0;
    padding: 0 100% 0 0;
  }

  .round:hover .card {
    opacity: 1;
    visibility: visible;
    transition: visibility linear, opacity 0.2s cubic-bezier(0.4, 0, 1, 1);
  }

  .card::before {
    content: '';
    position: absolute;
    inset: -8px;
    border-radius: var(--radius);
    background: #ffffff;
    box-shadow: 0 0 4px #000000;
  }

  .card-body {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    width: 115px;
    height: 100%;
    margin: 0 4px 0 12px;
    color: #767676;
  }

  .opens-left .card-body {
    margin: 0 12px 0 4px;
  }

  .card-title {
    color: #333333;
    font-weight: 500;
    text-decoration: none;
  }

  a.card-title,
  .card-action {
    color: #167ac6;
  }

  a.card-title:hover,
  .card-action:hover {
    text-decoration: underline;
  }

  .card-action {
    margin-top: 4px;
    overflow: hidden;
    font-weight: 500;
    text-decoration: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-metadata {
    margin-top: 4px;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }

  .channel .card-metadata {
    display: none;
  }

  .subscribe {
    align-self: flex-start;
    margin-top: 4px;
    padding: 0;
    border: 0;
    background: none;
    color: #0f0f0f;
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }

  /* above the full screen title's shade, which youtube.com never draws over it, and 48 px from the top, under the info
     cards' "i", when the video has cards (measured 2026-11-10) */
  &.under-cards .hide {
    top: 48px;
  }

  .hide {
    position: absolute;
    z-index: 1;
    top: 12px;
    right: 12px;
    display: flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 8px;
    border: 0;
    border-radius: 12px;
    background: #ffffff;
    color: #000000;
    font: 500 12px/24px Roboto, Arial, sans-serif;
    cursor: pointer;
    pointer-events: auto;
  }

  @container end-screen (min-width: 448px) {
    .tile-title {
      max-width: none;
      max-height: 28px;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      white-space: normal;
    }

    .card-body {
      width: 136px;
    }

    .card-title {
      font-size: 12px;
      line-height: 14px;
    }
  }

  @container end-screen (min-width: 605px) {
    .tile-title {
      max-height: 30px;
      font-size: 13px;
      line-height: 15px;
    }

    .card-title {
      font-size: 13px;
      line-height: 15px;
    }

    .card-body {
      margin: 0 8px 0 16px;
    }

    .opens-left .card-body {
      margin: 0 16px 0 8px;
    }
  }

  @container end-screen (min-width: 746.5px) {
    .element {
      font-size: 14px;
    }

    .tile-title {
      max-height: 36px;
      margin: 10px 12px;
      font-size: 15px;
      line-height: 18px;
    }

    .duration {
      margin: 0 6px 6px 0;
    }

    .count {
      gap: 12px;
      height: 32px;
    }

    .link-icon {
      right: 8px;
      bottom: 8px;
      width: 32px;
      height: 32px;
    }

    .card-body {
      width: 176px;
    }

    .card-title {
      font-size: 15px;
      line-height: 18px;
    }

    .channel .card-metadata {
      display: -webkit-box;
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid #ebebeb;
      font-size: 12px;
      line-height: 14px;
    }
  }

  @container end-screen (min-width: 1066.5px) {
    .element {
      font-size: 18px;
    }

    .tile-title {
      max-height: 48px;
      margin: 18px 20px;
      font-size: 21px;
      line-height: 24px;
    }

    .duration {
      margin: 0 12px 12px 0;
    }

    .count {
      gap: 14px;
      height: 40px;
    }

    .card-body {
      width: 264px;
      margin: 0 16px 0 32px;
    }

    .opens-left .card-body {
      margin: 0 32px 0 16px;
    }

    .card-title {
      font-size: 21px;
      line-height: 24px;
    }

    .card-action,
    .card-metadata {
      margin-top: 8px;
    }

    .channel .card-metadata {
      margin-top: 12px;
      padding-top: 12px;
      font-size: 18px;
      line-height: 21px;
    }
  }

  @container end-screen (min-width: 1600px) {
    .element {
      font-size: 28px;
    }

    .tile-title {
      max-height: 76px;
      font-size: 32px;
      line-height: 38px;
    }

    .duration {
      margin: 0 20px 20px 0;
    }

    .card-body {
      width: 392px;
      margin: 0 24px 0 48px;
    }

    .opens-left .card-body {
      margin: 0 48px 0 24px;
    }

    .card-title {
      font-size: 32px;
      line-height: 38px;
    }

    .channel .card-metadata {
      margin-top: 18px;
      padding-top: 18px;
      font-size: 28px;
      line-height: 34px;
    }
  }
`

const ChannelSubscribe = ({ channel, subscribed }: { channel: ChannelLike, subscribed?: boolean }) => {
  const { signedIn } = useSession()
  const { fetching, toggle } = useToggleSubscription()
  const [on, setOn] = useState(subscribed === true)
  const mountedRef = useRef(true)
  useEffect(() => () => {
    mountedRef.current = false
  }, [])
  const onClick = () => {
    if (!signedIn) {
      askToSignIn('Subscribing')
      return
    }
    void toggle(channel.id, on, (restored) => {
      if (mountedRef.current) setOn(restored)
    }).then((next) => {
      if (next !== undefined && mountedRef.current) setOn(next)
    })
  }
  return (
    <FollowButton className='subscribe' channel={channel}>
      <button type='button' className='subscribe' aria-pressed={on} title={on ? 'Subscribed' : 'Subscribe'} disabled={fetching} onClick={onClick}>
        {on ? 'Subscribed' : 'Subscribe'}
      </button>
    </FollowButton>
  )
}

const ElementView = (
  { element, picture, shown, onOpen }: {
    element: EndScreenElement
    picture: Picture
    shown: boolean
    onOpen?: (target: UpNext) => void
  },
) => {
  const { left, top, width, height, radius, opensLeft } = placeElement(element, picture)
  const box = { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, '--radius': `${radius}px` }
  const image = element.image ? <img src={element.image} alt='' /> : undefined

  if (element.kind === 'video' || element.kind === 'playlist') {
    const target: UpNext = {
      id: element.videoId,
      title: element.title,
      thumbnail: element.image,
      list: element.kind === 'playlist' ? element.playlistId : undefined,
    }
    return (
      <a
        className={`element tile${shown ? ' shown' : ''}`}
        style={{ ...box, borderRadius: `${radius}px` }}
        href={upNextHref(target)}
        aria-label={`${element.title}, ${element.kind}`}
        onClick={onOpen ? openOnClick(target, onOpen) : undefined}
      >
        {image}
        <span className='tile-title' dir='auto'>{element.title}</span>
        {element.kind === 'video' && element.badge ? <span className='duration'>{element.badge}</span> : undefined}
        {element.kind === 'playlist' ? <span className='count'><ListVideo size='1.3em' strokeWidth={1.5} />{element.badge}</span> : undefined}
      </a>
    )
  }

  const href = element.kind === 'channel' ? `/channel/${element.channelId}` : element.url
  return (
    <div className={`element round ${element.kind}${opensLeft ? ' opens-left' : ''}${shown ? ' shown' : ''}`} style={box}>
      <div className='card'>
        <div className='card-body'>
          {element.kind === 'channel'
            ? (
              <>
                <a className='card-title' href={href} target='_blank' rel='noopener' tabIndex={-1}>{element.title}</a>
                {/* nobody subscribes from a player that another app shows */}
                {!playsAsNobody() && (
                  <ChannelSubscribe
                    channel={{ id: element.channelId, name: element.title, avatar: element.image }}
                    subscribed={element.subscribed}
                  />
                )}
              </>
            )
            : <span className='card-title'>{element.title}</span>}
          {element.metadata ? <span className='card-metadata'>{element.metadata}</span> : undefined}
          {element.kind === 'website' && element.action
            ? <a className='card-action' href={href} target='_blank' rel='noopener noreferrer' tabIndex={-1}>{element.action}</a>
            : undefined}
        </div>
      </div>
      <a
        className='face'
        href={href}
        target='_blank'
        rel={element.kind === 'channel' ? 'noopener' : 'noopener noreferrer'}
        aria-label={`${element.title}, ${element.kind}`}
      >
        {image}
      </a>
      {element.kind === 'website' ? <span className='link-icon'><LinkIcon size='60%' strokeWidth={2} /></span> : undefined}
    </div>
  )
}

/**
 * The elements a creator placed over the last seconds of the video, each from its start until its end or the video's,
 * with youtube.com's Hide toggle while any is due, moved below the info cards' "i" when the video has cards
 * (`underCards`). In the miniplayer (`docked`) they show without the toggle and take no clicks, as on youtube.com.
 * Opening a video or playlist goes through `onOpen`, as the end screen's own suggestions do; a channel or website opens
 * in a new tab, as on youtube.com.
 */
export const EndScreenElements = (
  { elements, video, time, ended, docked, underCards = false, onOpen }: {
    elements: readonly EndScreenElement[]
    video: HTMLVideoElement
    time: number
    ended: boolean
    docked: boolean
    underCards?: boolean
    onOpen?: (target: UpNext) => void
  },
) => {
  const picture = usePicture(video)
  const [hidden, setHidden] = useState(false)
  const ms = time * 1_000
  const due = elements.map(element => showsAt(element, ms, ended))
  const near = elements.some(element => showsAt(element, ms, ended, PRELOAD_MS))
  const ids = elements.flatMap(element => element.kind === 'video' ? [element.videoId] : [])
  const [{ data }] = useQuery({ query: VIDEO_TITLES_QUERY, variables: { ids }, pause: !near || ids.length === 0 || !ownLanguage() })
  const titled = (element: EndScreenElement) =>
    element.kind === 'video' ? { ...element, title: data?.videoTitles[ids.indexOf(element.videoId)] ?? element.title } : element
  return (
    <div css={style} className={[docked && 'docked', underCards && 'under-cards'].filter(Boolean).join(' ') || undefined} data-end-screen='elements'>
      {near
        ? (
          <div
            className='picture'
            style={{ left: `${picture.x}px`, top: `${picture.y}px`, width: `${picture.width}px`, height: `${picture.height}px` }}
          >
            {elements.map((element, index) => (
              <ElementView key={index} element={titled(element)} picture={picture} shown={due[index]! && !hidden} onOpen={onOpen} />
            ))}
          </div>
        )
        : undefined}
      {due.some(Boolean) && !docked
        ? (
          <button
            type='button'
            className='hide'
            aria-label={hidden ? 'Show endscreen cards' : 'Hide endscreen cards'}
            title={hidden ? 'Show endscreen cards' : 'Hide endscreen cards'}
            aria-pressed={hidden}
            onClick={() => setHidden(value => !value)}
          >
            {hidden ? <Eye size={12} strokeWidth={2} /> : <EyeOff size={12} strokeWidth={2} />}
            {hidden ? 'Show' : 'Hide'}
          </button>
        )
        : undefined}
    </div>
  )
}
