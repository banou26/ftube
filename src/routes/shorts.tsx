import type { ShortsFeedQuery } from '../generated/graphql'

import { exitFullscreen, requestFullscreen } from '@banou/ponyfill/fullscreen'
import { css } from '@emotion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useRoute } from 'wouter'

import { Check, Comments as MessageCircle, ExpandLess, ExpandMore, More, Music, Play, Share as Share2 } from '../components/symbols'
import { useDocumentTitle, useMediaQuery } from '../app'
import { AvatarStack, BylineNames, CollaboratorsButton } from '../components/byline'
import { Comments } from '../components/comments'
import { DataFailure } from '../components/data-failure'
import { dismissChannel, dismissVideo, undismissChannel, undismissVideo, useDismissed } from '../components/dismissed-videos'
import { formatCompact, parseWatchStartSeconds, safeDecode } from '../components/format'
import { LinkImageCover } from '../components/link-image-cover'
import { PHONE_SIDEWAYS } from '../components/phone-navigation'
import { RateGlyph, useRateVideo } from '../components/rate-video'
import { SaveDialog } from '../components/save-menu'
import ShareDialog from '../components/share-dialog'
import { shortsSequenceIn } from '../components/shorts-tile'
import SubscribeButton, { subscribeStyle } from '../components/subscribe-button'
import { useBackCloses } from '../components/ui/back-closes'
import useInfiniteFeed from '../components/use-infinite-feed'
import { useQuickShare } from '../components/use-quick-share'
import { VerifiedBadge } from '../components/verified-badge'
import { useDislikes } from '../dislikes'
import { recommendationOrder } from '../feeds/recommendations'
import { gql } from '../generated'
import { useRecordWatched } from '../history/record'
import { FTUBE_ORIGIN } from '../origins'
import { AmbientGlow } from '../player/ambient-glow'
import { isTypingTarget } from '../player/controls'
import { getFullscreenElement } from '../player/fullscreen'
import { shortsHrefFor, shortsLink } from '../player/links'
import { prefetchPlayback } from '../player/prefetch'
import { type ShortsFocusedRegion, resolveShortsFocusMove } from '../player/shorts-focus'
import { ShortsDescriptionPanel, type ShortsMediaState, type ShortsMenuActions, ShortsOptionsMenu } from '../player/shorts-menu'
import ShortsPlayer, { type ShortsPlaybackSnapshot, type ShortsResumeSignal } from '../player/shorts-player'
import { SHORTS_FEED_QUERY } from '../player/shorts-feed-query'
import { playheadAt } from '../player/seek'
import { isDocumentPipSupported } from '../player/document-pip'
import {
  canDockOnLeave, closePlayer, type DockedShortsFeed, exitDocumentPip, getPlayerSession, isExplicitMiniplayerDock, openPlayer, playerHost,
  registerShortsPipReturnHandler, requestDocumentPip, usePlayerSession,
} from '../player/session'
import { getSettings, useSetting } from '../settings'
import { useFollows } from '../subscriptions/follows'
import { showUndoableToast } from '../undo'

const SHORT_META_QUERY = gql(`
  query ShortMeta($id: ID!) {
    watch(id: $id) {
      id
      title
      viewCountText
      shortViewCountText
      publishedDateText
      relativeDateText
      hashtags
      likeCountText
      commentsHidden
      commentsOff
      commentCountText
      description
      descriptionRuns { text url videoId startSeconds browseId }
      likeStatus
      channel { id name avatar handle isSubscribed notificationLevel isVerified isVerifiedArtist }
      byline { text isVerified isVerifiedArtist }
      collaborators { id name avatar handle subscriberCountText isSubscribed notificationLevel isVerified isVerifiedArtist }
    }
  }
`)

// apart from the read above, so that the title and the channel never wait for it
const SHORT_OVERLAY_QUERY = gql(`
  query ShortOverlay($id: ID!) {
    shortOverlay(id: $id) {
      pills { text url isSound }
      howThisWasMade { title header bodyRuns { text url videoId startSeconds browseId } }
    }
  }
`)

type ShortsPage = ShortsFeedQuery['shorts']

const style = css`
  --slide-pad: 1.2rem;
  --slide-gap: 1.6rem;
  --pager-offset: 2.4rem;
  --pager-size: 5.6rem;
  --shorts-height: calc(100dvh - var(--header-bottom, 5.6rem) - var(--phone-bar-height, 0px));
  --stage-height: calc(var(--shorts-height) - var(--slide-pad) * 2);
  /* Owns the viewport below the header: the pager scrolls itself rather than
     the document, so snapping is not fighting the page's own scroll. */
  height: var(--shorts-height);
  overflow-y: auto;
  overflow-x: hidden;
  scroll-snap-type: y mandatory;
  overscroll-behavior-y: contain;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }

  .slide {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    box-sizing: border-box;
    height: 100%;
    scroll-snap-align: center;
    scroll-snap-stop: always;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--slide-gap);
    padding: var(--slide-pad) 0;
  }

  .slide:focus {
    outline: none;
  }

  /* A Short's video and its buttons, positioned so that below the breakpoint
     the buttons sit on that Short's video. Uses the full slide height below
     the header, matching youtube.com's Shorts stage (984px at 1440x1080). */
  .reel {
    position: relative;
    display: flex;
    align-items: stretch;
    gap: var(--slide-gap);
    height: 100%;
    max-width: 100%;
    flex: none;
  }

  /* The 9:16 box IS the player element, so the quality the player asks for is
     derived from the size the video is actually shown at. Sizing the element to
     the whole slide and letterboxing inside it would make it request a stream
     far larger than any pixel on screen.
     Explicit width is derived from the slide's inner height so WebKit does not
     fall back to max-width when computing the flex width of .reel. */
  .stage {
    container: stage / inline-size;
    position: relative;
    height: 100%;
    width: min(calc(var(--stage-height) * 9 / 16), calc(100vw - 10rem));
    aspect-ratio: 9 / 16;
    max-width: calc(100vw - 10rem);
    flex: none;
  }

  .rail {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    gap: 1.6rem;
    padding-bottom: 0.4rem;
  }

  /* keeps its place, or the player would move */
  .rail[hidden] {
    visibility: hidden;
  }

  .rail-button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1.8rem;
    cursor: pointer;
  }

  .rail-button .glyph {
    display: grid;
    place-items: center;
    width: 4.8rem;
    height: 4.8rem;
    border-radius: 50%;
    background: var(--bg-chip);
    transition: background 0.15s ease, color 0.15s ease;
  }

  .rail-button:hover .glyph {
    background: var(--bg-chip-hover);
  }

  .rail-button.on .glyph {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .rail-button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 1.2rem;
  }

  .rail-channel {
    display: block;
    width: 4rem;
    height: 4rem;
    border-radius: 0.8rem;
    overflow: hidden;
    background: var(--bg-chip);
    border: 1px solid var(--border-subtle);
  }

  .rail-channel img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .meta {
    position: absolute;
    inset: auto 0 0 0;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding: 5.6rem 1.6rem 2.4rem;
    /* The scrubber owns the bottom edge, so this overlay must not swallow the
       pointer before it gets there. */
    pointer-events: none;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.38) 40%, rgba(0, 0, 0, 0.78));
    color: #fff;
    color-scheme: dark;
  }

  .stage:has(.short-preview) .meta:not(:focus-within) { opacity: 0; }

  .meta a,
  .meta button,
  .pill {
    pointer-events: auto;
  }

  .byline {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .byline .avatar-link {
    flex: none;
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 50%;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.18);
  }

  .byline .avatar-link img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .byline .name {
    position: relative;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    color: #fff;
    font-size: 1.4rem;
    font-weight: 700;
    text-decoration: none;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }

  .byline .name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .byline .avatars { --avatar-size: 3.2rem; flex: none; }
  .byline .avatars + .name .name-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
  .byline .name svg, .byline > :last-child:not(.name) { flex: none; }

  .short-title {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 1.9rem;
    /* Two lines, the way the Shorts overlay clamps: a long title otherwise
       covers the video it belongs to. */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .views {
    margin: 0;
    font-size: 1.2rem;
    color: rgba(255, 255, 255, 0.8);
  }

  /* youtube.com's pills under a Short's title (measured 2026-12-25) */
  .pills {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .pill {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    height: 2.4rem;
    padding: 0 0.8rem;
    border-radius: 1.2rem;
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 2.4rem;
    white-space: nowrap;
  }

  /* a title or a song gives way, a disclosure never does */
  .pill:has(svg) { flex: 0 1 auto; min-width: 4.8rem; }
  .pill svg { flex: none; }
  .pill span { overflow: hidden; text-overflow: ellipsis; }
  a.pill:hover { background: rgba(255, 255, 255, 0.2); }
  a.pill:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
  .stage:has(.pills) { --caption-lift: 16.8rem; }
  /* the row lifts the texts above it to where the shade is thinner */
  .meta:has(.pills) { background: linear-gradient(transparent, rgba(0, 0, 0, 0.42) 35%, rgba(0, 0, 0, 0.7) 70%, rgba(0, 0, 0, 0.78)); }

  .comments-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    width: clamp(44rem, 31vw, 49rem);
    min-width: 0;
    max-width: 100%;
    height: 100%;
    border-radius: 1.2rem;
    background: var(--bg-elevated, var(--bg-subtle));
    overflow: hidden;
  }

  .comments-scrim {
    display: none;
  }

  .notice,
  .empty {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 2.4rem;
    color: var(--text-secondary);
    font-size: 1.4rem;
    text-align: center;
  }

  .empty h2 {
    margin: 0;
    color: var(--text-primary);
    font-size: 2rem;
  }

  /* Fixed to the viewport's right edge, where youtube.com keeps them, rather
     than to a slide: the pager scrolls under them. */
  .pager {
    position: fixed;
    right: calc(var(--pager-offset) + env(safe-area-inset-right, 0px));
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    flex-direction: column;
    gap: 1.6rem;
    z-index: 2;
  }

  .pager button {
    display: grid;
    place-items: center;
    width: var(--pager-size);
    height: var(--pager-size);
    border: none;
    border-radius: 50%;
    background: var(--bg-subtle);
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .pager button:hover:not(:disabled) {
    background: var(--bg-hover, var(--border-subtle));
  }

  .pager button:disabled {
    visibility: hidden;
  }

  @media (min-width: 901px) {
    container: shorts / inline-size;

    /* Keep the reel centered and leave the same gap beside the fixed buttons
       as between the reel and Comments, even when height drives the width. */
    .slide { padding-inline: calc(var(--pager-offset) + var(--pager-size) + var(--slide-gap)); }
    /* Reserve the comments column against the slide's content box. Flex lets
       the video take the remaining width as the pager appears or disappears. */
    &.comments-open .reel { max-width: calc(100% - 38rem - var(--slide-gap)); }
    .stage { min-width: 0; flex-shrink: 1; }
    .rail { flex: none; }

    @container shorts (width < 110rem) {
      &.comments-open .slide { padding-inline: var(--slide-gap); }
      &.comments-open .pager { display: none; }
    }
  }

  @media (min-width: 901px) and (max-height: 840px) {
    --pager-offset: 1.6rem;
    --pager-size: 4.6rem;
    .rail { gap: 1.1rem; }
    .rail-button .glyph { width: 4.2rem; height: 4.2rem; }
    .rail-channel { width: 3.6rem; height: 3.6rem; }
    .pager { gap: 1.2rem; }
  }

  @media (max-width: 900px) {
    /* a wheel over the comments sheet's backdrop would otherwise move to the next Short */
    &.comments-open {
      overflow-y: hidden;
    }

    .stage {
      --shorts-rail: 5.6rem;
      width: min(calc(var(--stage-height) * 9 / 16), 100vw);
      max-width: 100%;
    }

    .rail {
      /* Below the breakpoint the rail sits on top of the video, which is where
         it lives on a phone anyway. */
      position: absolute;
      right: 0.8rem;
      bottom: 2.0rem;
      gap: 1.0rem;
      padding: 0;
      z-index: 1;
    }

    .meta {
      padding: 4.8rem 6.4rem 2.0rem 1.2rem;
    }

    .rail-button {
      gap: 0.2rem;
      color: #fff;
      font-size: 1.2rem;
      line-height: 1.5rem;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
    }

    .rail-button .glyph {
      width: 4.2rem;
      height: 4.2rem;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(0, 0, 0, 0.5);
      color: #fff;
    }

    .rail-button.on .glyph {
      border-color: transparent;
      background: #fff;
      color: #0f0f0f;
    }

    .rail-channel {
      width: 3.4rem;
      height: 3.4rem;
    }

    .pager {
      display: none;
    }

    /* A sheet over the Short, as youtube.com opens it at this width (measured
       2026-11-10): about three quarters of the height below the header, at
       most 48rem wide, closed by a tap beside it. */
    .comments-scrim {
      display: block;
      position: fixed;
      inset: 0;
      z-index: var(--z-dialog);
      background: var(--bg-scrim);
    }

    .comments-panel {
      position: fixed;
      inset: calc(var(--header-bottom) + 11%) 0 10%;
      z-index: var(--z-dialog);
      width: auto;
      max-width: 48rem;
      height: auto;
      margin: 0 auto;
    }

    .slide:not([data-active='true']) .comments-panel {
      display: none;
    }
  }

  /* a phone on its side has no room to spare for the header and the bar */
  @media (max-width: 900px) and (max-height: 500px) {
    /* Safari cuts what is fixed in it to the slide as long as that is a layer of its own (iOS 26.5, 2026-12-26) */
    &.comments-open .slide[data-active='true'] {
      isolation: auto;
    }

    .comments-panel {
      inset: var(--fkn-inset-top, 0px) 0 0;
      max-width: 70rem;
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }
  }

  .slide:not([data-active='true']) .rail {
    pointer-events: none;
  }

  /* Compact rail sizing when viewport height is tight so every action fits below the header without overflowing into adjacent slides. */
  @media (max-height: 560px) {
    --slide-pad: 0.6rem;

    .rail {
      gap: 0.4rem;
      bottom: 0.8rem;
      max-height: calc(100% - 1.2rem);
    }

    .rail-button {
      font-size: 1rem;
      line-height: 1.2rem;
    }

    .rail-button .glyph {
      width: 3.4rem;
      height: 3.4rem;
    }

    .rail-channel {
      width: 2.8rem;
      height: 2.8rem;
    }
  }

  /* The Short has the whole height there, without the header (components/header.tsx) and the bar. */
  @media ${PHONE_SIDEWAYS} {
    html:has(& [data-short-id]) { --header-height: 0px; }
  }

  /* Landscape phone viewports have plenty of horizontal room beside the 9:16 stage: lay the rail out in two short columns beside it. */
  @media (max-height: 560px) and (min-width: 500px) {
    .reel {
      gap: 1.2rem;
    }

    .stage {
      --shorts-rail: 0px;
      width: min(calc(var(--stage-height) * 9 / 16), calc(100vw - 15rem));
      max-width: calc(100vw - 15rem);
    }

    .meta {
      padding: 4.8rem 1.2rem 1.6rem;
    }

    .rail {
      position: relative;
      right: auto;
      bottom: auto;
      display: grid;
      grid-template-columns: repeat(2, minmax(5.2rem, auto));
      align-content: end;
      justify-items: center;
      gap: 0.8rem 1rem;
      padding-bottom: 0.4rem;
      max-height: 100%;
    }

    .rail-button {
      gap: 0.2rem;
      color: var(--text-primary);
      font-size: 1.1rem;
      line-height: 1.4rem;
      text-shadow: none;
    }

    .rail-button .glyph {
      width: 4rem;
      height: 4rem;
      border: none;
      background: var(--bg-chip);
      color: inherit;
    }

    .rail-button:hover .glyph {
      background: var(--bg-chip-hover);
    }

    .rail-button.on .glyph {
      background: var(--bg-inverse);
      color: var(--text-inverse);
    }

    .rail-channel {
      width: 3.6rem;
      height: 3.6rem;
    }
  }

  @media (min-width: 901px), (max-height: 560px) and (min-width: 500px) {
    .rail[data-ambient='true'] .rail-button {
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
    }

    .rail[data-ambient='true'] .rail-button:not(.on) .glyph {
      background: transparent;
    }

    .rail[data-ambient='true'] .rail-button:not(.on):hover .glyph {
      background: var(--bg-hover);
    }

    .rail[data-ambient='true'] .rail-button:not(.on) .glyph svg {
      filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.7));
    }

    html[data-theme='light'] & .rail[data-ambient='true'] .rail-button {
      text-shadow: 0 1px 2px rgba(255, 255, 255, 0.65);
    }

    html[data-theme='light'] & .rail[data-ambient='true'] .rail-button:not(.on) .glyph svg {
      filter: drop-shadow(0 1px 2px rgba(255, 255, 255, 0.65));
    }
  }

  @container stage (max-width: 33rem) {
    .byline { gap: 0.5rem; }
    .byline .avatar-link { width: 3rem; height: 3rem; }
    .byline .avatars { display: none; }
    .byline .subscribe { padding-inline: 1.1rem; font-size: 1.3rem; }
    .meta { gap: 0.5rem; }
  }

  @container stage (max-width: 23rem) {
    .byline .avatar-link { display: none; }
    .byline .name { font-size: 1.2rem; }
    .byline .subscribe { height: 3rem; padding-inline: 0.8rem; font-size: 1.2rem; }
    .meta { padding: 2.4rem 0.8rem 1.8rem; }
    .short-title { font-size: 1.25rem; line-height: 1.6rem; }
    .views { font-size: 1.1rem; }
  }

  .stage .pip-placeholder {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 1.2rem;
    padding: 2.4rem;
    border-radius: 12px;
    background: rgba(15, 15, 15, 0.94);
    color: #f1f1f1;
    text-align: center;
  }

  .stage .pip-placeholder p {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 500;
  }

  .stage .pip-placeholder button {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 1.8rem;
    background: rgba(255, 255, 255, 0.12);
    color: #ffffff;
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .stage .pip-placeholder button:hover,
  .stage .pip-placeholder button:focus-visible {
    background: rgba(255, 255, 255, 0.22);
  }
`

/**
 * One slide.
 *
 * Split out so the metadata query is scoped to the slide and unmounts with it:
 * a hook on the parent would have to key on the active id and would keep every
 * visited slide's data alive for the life of the route.
 */
type ActiveShortMeta = {
  id: string
  title?: string
  channelName?: string
  poster?: string
  video?: HTMLVideoElement | null
}

const Slide = (
  {
    id,
    poster,
    fallbackTitle,
    active,
    preload,
    initialTime,
    commentsOpen,
    shortcutsDisabled,
    descriptionOpen,
    onReady,
    onComments,
    onCloseComments,
    onShare,
    onDescription,
    onCloseDescription,
    onSave,
    onNotInterested,
    onDontRecommend,
    onMenuOpenChange,
    onActiveMeta,
    onPlaybackChange,
    onRefused,
    canDocumentPip = false,
    inDocumentPip = false,
    onRequestDocumentPip,
    onExitDocumentPip,
    onNext,
    onPrevious,
    resumeSignal,
  }: {
    id: string
    poster?: string | null
    fallbackTitle?: string | null
    active: boolean
    preload: boolean
    initialTime?: number
    commentsOpen: boolean
    shortcutsDisabled?: boolean
    descriptionOpen: boolean
    onReady?: (ready: boolean) => void
    onComments: () => void
    onCloseComments: () => void
    onShare: () => void
    onDescription: () => void
    onCloseDescription: () => void
    onSave: () => void
    onNotInterested: () => void
    onDontRecommend: (channelId?: string, channelName?: string) => void
    onMenuOpenChange?: (open: boolean) => void
    onActiveMeta?: (meta: ActiveShortMeta) => void
    onPlaybackChange?: (snapshot: ShortsPlaybackSnapshot) => void
    onRefused?: () => void
    canDocumentPip?: boolean
    inDocumentPip?: boolean
    onRequestDocumentPip?: (info: { videoId: string, currentTime: number }) => void
    onExitDocumentPip?: () => void
    onNext?: () => void
    onPrevious?: () => void
    resumeSignal?: ShortsResumeSignal
  },
) => {
  const ambientMode = useSetting('ambientMode')
  const [ambientVideo, setAmbientVideo] = useState<HTMLVideoElement | null>(null)
  const [mediaState, setMediaState] = useState<ShortsMediaState | undefined>(undefined)
  const commentsPanelRef = useRef<HTMLElement>(null)
  const [{ data }] = useQuery({
    query: SHORT_META_QUERY,
    variables: { id },
    pause: !active && !preload && !commentsOpen,
  })
  const [{ data: overlayData }] = useQuery({
    query: SHORT_OVERLAY_QUERY,
    variables: { id },
    pause: !active && !preload,
  })
  const meta = data?.watch
  const overlay = overlayData?.shortOverlay
  // YouTube names no video that is gone, and does name one that only does not play here
  const gone = Boolean(meta && !meta.title)
  const title = meta?.title || fallbackTitle || undefined
  const channelName = meta?.channel?.name?.trim() || undefined
  useRecordWatched(ambientVideo, { id, title, channel: meta?.channel ?? undefined, isShort: true, isLive: false, wasLive: false, clip: false })
  const { rate, rating, presses, burst } = useRateVideo(id, meta?.likeStatus)
  const follows = useFollows()
  const quickShare = useQuickShare(shortsLink(FTUBE_ORIGIN, id))
  const dislikes = useDislikes(active || preload ? id : '')
  const liked = meta?.likeStatus === 'LIKE'
  const disliked = meta?.likeStatus === 'DISLIKE'
  const rawHandle = meta?.channel?.handle
  const handle = rawHandle
    ? rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`
    : undefined
  const inactiveTabIndex = active ? undefined : -1
  const collaboration = meta?.collaborators?.length
    ? { channels: meta.collaborators, subscribe: true, tabIndex: inactiveTabIndex, onOpenChange: onMenuOpenChange }
    : undefined

  useLayoutEffect(() => {
    if (commentsPanelRef.current) commentsPanelRef.current.inert = !active
  }, [active, commentsOpen])

  useEffect(() => {
    if (!active) return
    onActiveMeta?.({ id, title, channelName, poster: poster ?? undefined, video: ambientVideo })
  }, [active, id, title, channelName, poster, ambientVideo, onActiveMeta])

  const menuActions = useMemo<ShortsMenuActions>(() => ({
    onDescription,
    onSave,
    onNotInterested,
    onDontRecommend: () => onDontRecommend(meta?.channel?.id, meta?.channel?.name),
    canDontRecommend: Boolean(meta?.channel?.id),
    fullPlayerHref: `/watch?v=${encodeURIComponent(id)}`,
  }), [id, meta?.channel?.id, meta?.channel?.name, onDescription, onDontRecommend, onNotInterested, onSave])

  return (
    <>
    <div className='reel'>
      <div className='stage'>
        <AmbientGlow
          video={ambientVideo}
          enabled={ambientMode && active}
          fullscreen={mediaState?.fullscreen ?? false}
          docked={false}
          placement='shorts'
        />
        <ShortsPlayer
          videoId={id}
          poster={poster ?? undefined}
          title={title}
          channelName={channelName}
          channelId={meta?.channel?.id ?? undefined}
          channelAvatar={meta?.channel?.avatar ?? undefined}
          active={active}
          preload={preload}
          initialTime={initialTime}
          commentsOpen={commentsOpen}
          shortcutsDisabled={shortcutsDisabled}
          menuActions={menuActions}
          canDocumentPip={canDocumentPip}
          inDocumentPip={active && inDocumentPip}
          onRequestDocumentPip={onRequestDocumentPip}
          onExitDocumentPip={onExitDocumentPip}
          onNext={onNext}
          onPrevious={onPrevious}
          resumeSignal={resumeSignal}
          onMediaState={setMediaState}
          onVideoElement={setAmbientVideo}
          onPlaybackChange={onPlaybackChange}
          onMenuOpenChange={onMenuOpenChange}
          onReady={onReady}
          onRefused={onRefused}
        />
        {active && inDocumentPip
          ? (
            <div
              className='pip-placeholder'
              data-pip-placeholder='true'
              onClick={(event: MouseEvent) => event.stopPropagation()}
            >
              <p>Playing in Picture-in-Picture</p>
              <button type='button' onClick={() => exitDocumentPip()}>Return to Short</button>
            </div>
          )
          : undefined}
        {descriptionOpen && active
          ? (
            <ShortsDescriptionPanel
              videoId={id}
              title={title}
              channel={meta?.channel}
              likeCountText={meta?.likeCountText}
              viewCountText={meta?.viewCountText}
              shortViewCountText={meta?.shortViewCountText}
              publishedDateText={meta?.publishedDateText}
              relativeDateText={meta?.relativeDateText}
              description={meta?.description}
              descriptionRuns={meta?.descriptionRuns}
              hashtags={meta?.hashtags}
              howThisWasMade={overlay?.howThisWasMade}
              hasAutoDubbed={Boolean(mediaState?.audioTracks.some(track => track.autoDubbed))}
              onClose={onCloseDescription}
            />
          )
          : undefined}
        <div className='meta'>
          <div className='byline'>
            {meta?.byline?.length && collaboration
              ? (
                <>
                  <CollaboratorsButton {...collaboration} className='avatars' label='Collaboration channels'>
                    <AvatarStack channels={collaboration.channels} />
                  </CollaboratorsButton>
                  <CollaboratorsButton {...collaboration} className='name'>
                    <span className='name-text'><BylineNames parts={meta.byline} badgeSize={14} /></span>
                  </CollaboratorsButton>
                  <div css={subscribeStyle}>
                    <CollaboratorsButton {...collaboration} className='subscribe'>{follows ? 'Follow' : 'Subscribe'}</CollaboratorsButton>
                  </div>
                </>
              )
              : (
                <>
                  {meta?.channel?.avatar
                    ? (
                      <Link className='avatar-link' href={`/channel/${meta.channel.id}`} aria-label={meta.channel.name} tabIndex={inactiveTabIndex}>
                        <img loading='lazy' src={meta.channel.avatar} alt='' />
                      </Link>
                    )
                    : undefined}
                  {meta?.channel
                    ? (
                      <Link className='name' href={`/channel/${meta.channel.id}`} tabIndex={inactiveTabIndex}>
                        <span className='name-text'>{meta.channel.name.trim() || handle}</span>
                        <VerifiedBadge channel={meta.channel} size={14} />
                        <LinkImageCover />
                      </Link>
                    )
                    : undefined}
                  {gone
                    ? undefined
                    : (
                      <SubscribeButton
                        channel={meta?.channel}
                        subscribed={meta?.channel?.isSubscribed}
                        notificationLevel={meta?.channel?.notificationLevel}
                        compact
                        tabIndex={inactiveTabIndex}
                        active={active}
                        onOpenChange={onMenuOpenChange}
                      />
                    )}
                </>
              )}
          </div>
          <p className='short-title' dir='auto'>{title ?? ''}</p>
          {meta?.viewCountText ? <p className='views'>{meta.viewCountText}</p> : undefined}
          {overlay?.pills.length
            ? (
              <div className='pills'>
                {overlay.pills.map(({ text, url, isSound }, index) => url
                  ? (
                    <Link key={index} className='pill' href={url} tabIndex={inactiveTabIndex}>
                      <Play size={16} filled />
                      <span>{text}</span>
                      <LinkImageCover />
                    </Link>
                  )
                  : (
                    <span key={index} className='pill'>
                      {isSound ? <Music size={14} /> : undefined}
                      <span>{text}</span>
                    </span>
                  ))}
              </div>
            )
            : undefined}
        </div>
      </div>
      <div className='rail' data-ambient={ambientMode ? 'true' : undefined} hidden={gone}>
        <button
          type='button'
          className={liked ? 'rail-button on' : 'rail-button'}
          aria-pressed={liked}
          aria-label='Like'
          tabIndex={inactiveTabIndex}
          disabled={rating}
          onClick={() => rate('LIKE')}
        >
          <span className='glyph'>
            <RateGlyph status='LIKE' size={24} on={liked} presses={presses('LIKE')} burst={burst('LIKE')} />
          </span>
          {meta?.likeCountText ?? 'Like'}
        </button>
        <button
          type='button'
          className={disliked ? 'rail-button on' : 'rail-button'}
          aria-pressed={disliked}
          aria-label='Dislike'
          tabIndex={inactiveTabIndex}
          disabled={rating}
          onClick={() => rate('DISLIKE')}
        >
          <span className='glyph'>
            <RateGlyph status='DISLIKE' size={24} on={disliked} presses={presses('DISLIKE')} burst={burst('DISLIKE')} />
          </span>
          {dislikes !== undefined ? formatCompact(dislikes) : 'Dislike'}
        </button>
        {meta?.commentsHidden || meta?.commentsOff
          ? undefined
          : (
            <button type='button' className='rail-button' aria-label='Comments' tabIndex={inactiveTabIndex} onClick={onComments}>
              <span className='glyph'><MessageCircle size={24} /></span>
              {meta ? meta.commentCountText ?? '0' : 'Comments'}
            </button>
          )}
        <button
          type='button'
          className='rail-button'
          data-quick-share={quickShare.quickShareButton ? 'true' : undefined}
          aria-label='Share'
          title={quickShare.title}
          tabIndex={inactiveTabIndex}
          onClick={(event: MouseEvent) => quickShare.onShareClick(event, onShare)}
        >
          <span className='glyph'>
            {quickShare.copied ? <Check size={24} /> : <Share2 size={24} />}
          </span>
          {quickShare.copied ? 'Copied' : 'Share'}
        </button>
        <ShortsOptionsMenu
          label='More actions'
          align='start'
          // the rail ends at the bottom of the video, so its menu opens upwards
          side='above'
          active={active}
          media={mediaState}
          actions={menuActions}
          onOpenChange={onMenuOpenChange}
          trigger={
            <button type='button' className='rail-button' aria-label='More actions' tabIndex={inactiveTabIndex}>
              <span className='glyph'><More size={24} /></span>
            </button>
          }
        />
        {meta?.channel?.avatar
          ? (
            <Link className='rail-channel' href={`/channel/${meta.channel.id}`} aria-label={meta.channel.name} tabIndex={inactiveTabIndex}>
              <img loading='lazy' src={meta.channel.avatar} alt='' />
            </Link>
          )
          : undefined}
      </div>
    </div>
    {commentsOpen && active
      ? <div className='comments-scrim' onClick={onCloseComments} />
      : undefined}
    {commentsOpen
      ? (
        <aside
          className='comments-panel'
          aria-label='Comments'
          aria-hidden={active ? undefined : true}
          ref={commentsPanelRef}
        >
          <Comments
            videoId={id}
            variant='compact'
            commentCountText={meta?.commentCountText}
            onClose={onCloseComments}
          />
        </aside>
      )
      : undefined}
    </>
  )
}

/** Starts over for each Short that is opened: by a link, Back or a party's host. The pager writes those it scrolls to into the address itself. */
export const ShortsPage = () => {
  const [, params] = useRoute('/shorts/:videoId')
  const named = params?.videoId ? safeDecode(params.videoId) : undefined
  const shown = useRef(named)
  const opened = useRef(0)
  if (named && named !== shown.current) {
    shown.current = named
    opened.current++
  }
  return <ShortsPager key={opened.current} named={named} shown={shown} />
}

const ShortsPager = ({ named, shown }: { named: string | undefined, shown: { current: string | undefined } }) => {
  const [, navigate] = useLocation()
  // frozen at mount: re-reading it would refetch the whole sequence on every path rewrite the pager makes
  const [seed] = useState(named)
  const [sequence] = useState(() => shortsSequenceIn(history.state))
  if (seed) prefetchPlayback(seed)
  const scrollerRef = useRef<HTMLDivElement>(null)
  // Capture the docked Short's resume position and feed order before closing the persistent player below.
  const [restoredSession] = useState<{ resumeTime?: number, feed?: DockedShortsFeed }>(() => {
    const current = getPlayerSession()
    if (current.kind !== 'short' || !current.videoId) return {}
    if (current.videoId !== seed) return {}
    const playhead = playheadAt(current.videoId)
    const dockedVideo = playerHost().querySelector('video')
    const resumeTime = playhead !== undefined && playhead > 0
      ? playhead
      : dockedVideo && Number.isFinite(dockedVideo.currentTime) && dockedVideo.currentTime > 0
        ? dockedVideo.currentTime
        : current.startAt
    const feed = current.shortsFeed && current.shortsFeed.items.length > 0
      && current.shortsFeed.items.some(item => item.id === current.videoId)
      ? current.shortsFeed
      : undefined
    return { resumeTime, feed }
  })
  const [initialStartAt] = useState(() => parseWatchStartSeconds(new URLSearchParams(window.location.search)))
  const resumeTime = restoredSession.resumeTime ?? initialStartAt
  const [feedSeed] = useState(() => restoredSession.feed?.seed ?? seed)
  const [feedSequence] = useState(() => restoredSession.feed?.sequence ?? sequence)
  const [loaded, setLoaded] = useState<ShortsPage[]>(() => (
    restoredSession.feed
      ? [{
          items: restoredSession.feed.items.map(item => ({
            id: item.id,
            poster: item.poster ?? null,
            title: item.title ?? null,
          })),
          cursor: restoredSession.feed.cursor ?? null,
        }]
      : []
  ))
  const [needsFetch, setNeedsFetch] = useState(() => !restoredSession.feed || Boolean(restoredSession.feed.needsInitialFeed))
  const [activeId, setActiveId] = useState<string | undefined>(seed)
  const [readyIds, setReadyIds] = useState<ReadonlySet<string>>(() => new Set())
  const [showComments, setShowComments] = useState(false)
  const narrowViewport = useMediaQuery('(max-width: 900px)')
  const closeComments = useCallback(() => setShowComments(false), [])
  useBackCloses(showComments && narrowViewport, closeComments)
  const [activeTitle, setActiveTitle] = useState<Pick<ActiveShortMeta, 'id' | 'title'>>()
  const [sharing, setSharing] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState<string | undefined>(undefined)
  const [descriptionFor, setDescriptionFor] = useState<string | undefined>(undefined)
  const [openMenuCount, setOpenMenuCount] = useState(0)
  const openMenuCountRef = useRef(openMenuCount)
  openMenuCountRef.current = openMenuCount
  const onMenuOpenChange = useCallback((open: boolean) => {
    setOpenMenuCount(count => Math.max(0, count + (open ? 1 : -1)))
  }, [])
  const [refused, setRefused] = useState<ReadonlySet<string>>(() => new Set())
  const [dismissedInSession, setDismissedInSession] = useState<ReadonlySet<string>>(() => new Set())
  const restoredIdRef = useRef<string | undefined>(restoredSession.feed && seed ? seed : undefined)
  const dismissed = useDismissed()
  const playerSession = usePlayerSession()
  const canDocumentPip = isDocumentPipSupported()
  const inDocumentPip = playerSession.inDocumentPip
  const inShortsPip = inDocumentPip && playerSession.kind === 'short'
  const [resumeSignal, setResumeSignal] = useState<ShortsResumeSignal | undefined>(undefined)

  const setSlideReady = useCallback((id: string, isReady: boolean) => {
    setReadyIds(previous => {
      if (previous.has(id) === isReady) return previous
      const next = new Set(previous)
      if (isReady) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const [{ data, error, fetching }, reexecute] = useQuery({
    query: SHORTS_FEED_QUERY,
    requestPolicy: !feedSeed ? 'network-only' : 'cache-first',
    variables: { seed: feedSeed, sequence: feedSequence, cursor: loaded[loaded.length - 1]?.cursor },
    pause: !needsFetch,
  })
  const [order] = useState(() => recommendationOrder())
  const page = useMemo(() => {
    const result = data?.shorts
    if (!result || restoredSession.feed) return result
    const items = order(result.items.filter(item => item.id !== seed), item => item)
    const named = result.items.find(item => item.id === seed)
    return { ...result, items: named ? [named, ...items] : items }
  }, [data?.shorts, restoredSession.feed, order, seed])
  const { items: feed } = useInfiniteFeed({
    pages: page ? [...loaded, page] : loaded,
    key: short => short.id,
  })
  // When the URL already names a seed Short, mount its slide immediately instead of waiting on the sequence query;
  // once the feed arrives it keeps the same key so ShortsPlayer and SHORT_META_QUERY never remount.
  const seeded = useMemo(() => {
    if (!seed || feed.some(short => short.id === seed)) return feed
    return [{ id: seed, poster: null, title: null }, ...feed]
  }, [seed, feed])
  // a Short the address named stays to say why it does not play unless dismissed in this session
  const items = seeded.filter(short =>
    !refused.has(short.id)
    && !dismissedInSession.has(short.id)
    && (short.id === seed || !dismissed.videos.has(short.id)),
  )
  const active = useMemo(() => items.find(short => short.id === activeId), [items, activeId])

  const hideSlide = useCallback((id: string) => {
    setDismissedInSession(previous => new Set(previous).add(id))
    setDescriptionFor(current => (current === id ? undefined : current))
  }, [])

  const restoreSlide = useCallback((id: string) => {
    restoredIdRef.current = id
    setDismissedInSession(previous => {
      if (!previous.has(id)) return previous
      const next = new Set(previous)
      next.delete(id)
      return next
    })
    setActiveId(id)
  }, [])

  const handleNotInterested = useCallback((id: string, shortTitle?: string | null) => {
    dismissVideo(id)
    hideSlide(id)
    showUndoableToast('Video removed', {
      label: shortTitle ? `Remove ${shortTitle}` : 'Remove video',
      undo: () => {
        undismissVideo(id)
        restoreSlide(id)
      },
      undoneMessage: 'Video restored',
    })
  }, [hideSlide, restoreSlide])

  const handleDontRecommend = useCallback((id: string, channelId?: string, channelName?: string) => {
    if (!channelId) return
    // The Shorts sequence feed only returns { id, poster, title } without channel ids, so dismissChannel applies across other feeds while hideSlide removes this slide immediately.
    dismissChannel(channelId)
    hideSlide(id)
    const message = channelName ? `We won't recommend ${channelName}` : "We won't recommend this channel"
    showUndoableToast(message, {
      label: message,
      undo: () => {
        undismissChannel(channelId)
        restoreSlide(id)
      },
      undoneMessage: channelName ? `Restored ${channelName}` : 'Channel restored',
    })
  }, [hideSlide, restoreSlide])

  // A direct link can open Share before the reel has a title. Use the same metadata as the visible slide,
  // scoped by ID so a delayed response or a fast swipe cannot lend the next Short its previous title.
  const titleFor = (id: string) =>
    (activeTitle?.id === id && activeTitle.title) || items.find(item => item.id === id)?.title || undefined
  useDocumentTitle((active && titleFor(active.id)) || 'Shorts')

  const activePlaybackRef = useRef<{
    id: string
    title?: string
    channelName?: string
    poster?: string
    video?: HTMLVideoElement | null
    currentTime: number
    playing: boolean
  } | undefined>(undefined)

  useEffect(() => {
    if (!activeId) return
    if (activePlaybackRef.current?.id !== activeId) {
      activePlaybackRef.current = {
        id: activeId,
        title: active?.title ?? undefined,
        poster: active?.poster ?? undefined,
        currentTime: 0,
        playing: false,
      }
    }
  }, [activeId, active?.title, active?.poster])

  const onActiveMeta = useCallback((meta: ActiveShortMeta) => {
    setActiveTitle(before => before?.id === meta.id && before.title === meta.title
      ? before : { id: meta.id, title: meta.title })
    const prev = activePlaybackRef.current
    activePlaybackRef.current = {
      id: meta.id,
      title: meta.title ?? (prev?.id === meta.id ? prev.title : undefined),
      channelName: meta.channelName ?? (prev?.id === meta.id ? prev.channelName : undefined),
      poster: meta.poster ?? (prev?.id === meta.id ? prev.poster : undefined),
      video: meta.video ?? (prev?.id === meta.id ? prev.video : undefined),
      currentTime: prev?.id === meta.id ? prev.currentTime : 0,
      playing: prev?.id === meta.id ? prev.playing : false,
    }
  }, [])

  const onPlaybackSnapshot = useCallback((snapshot: ShortsPlaybackSnapshot) => {
    if (snapshot.videoId !== activeIdRef.current) return
    const prev = activePlaybackRef.current
    activePlaybackRef.current = {
      id: snapshot.videoId,
      title: prev?.id === snapshot.videoId ? prev.title : undefined,
      channelName: prev?.id === snapshot.videoId ? prev.channelName : undefined,
      poster: prev?.id === snapshot.videoId ? prev.poster : undefined,
      video: prev?.id === snapshot.videoId ? prev.video : undefined,
      currentTime: snapshot.currentTime,
      playing: snapshot.playing,
    }
  }, [])

  const feedSnapshotRef = useRef<DockedShortsFeed>({ items: [] })
  feedSnapshotRef.current = {
    items: items.map(short => ({
      id: short.id,
      title: short.title,
      poster: short.poster,
    })),
    cursor: page?.cursor ?? loaded[loaded.length - 1]?.cursor ?? null,
    seed: feedSeed,
    sequence: feedSequence,
    needsInitialFeed: fetching && loaded.length === 0 && !page,
  }

  // the persistent player survives route changes, so leaving it alive would play two videos at once unless the same Short is already in Document PiP
  useLayoutEffect(() => {
    const current = getPlayerSession()
    const keepSameShortPip = current.inDocumentPip && current.kind === 'short' && Boolean(seed) && current.videoId === seed
    if (!keepSameShortPip) {
      const hadDocumentPip = current.inDocumentPip
      closePlayer()
      if (hadDocumentPip) exitDocumentPip()
    }
  }, [seed])

  useEffect(() => {
    const live = getPlayerSession()
    const pipVideoId = live.videoId
    if (!live.inDocumentPip || live.kind !== 'short' || !pipVideoId || pipVideoId === activeId) return
    const feedItems = live.shortsFeed?.items
    if (feedItems && feedItems.length > 0 && !items.some(item => item.id === pipVideoId)) {
      setLoaded([{
        items: feedItems.map(item => ({
          id: item.id,
          poster: item.poster ?? null,
          title: item.title ?? null,
        })),
        cursor: live.shortsFeed?.cursor ?? null,
      }])
    }
    if (feedItems?.some(item => item.id === pipVideoId) || items.some(item => item.id === pipVideoId)) {
      restoredIdRef.current = pipVideoId
      setActiveId(pipVideoId)
    }
  }, [inShortsPip, playerSession.videoId, playerSession.shortsFeed, activeId, items])

  useEffect(() => {
    registerShortsPipReturnHandler((payload) => {
      if (payload.feed && payload.feed.items.length > 0) {
        setLoaded([{
          items: payload.feed.items.map(item => ({
            id: item.id,
            poster: item.poster ?? null,
            title: item.title ?? null,
          })),
          cursor: payload.feed.cursor ?? null,
        }])
      }
      restoredIdRef.current = payload.videoId
      setActiveId(payload.videoId)
      setResumeSignal(prev => ({
        videoId: payload.videoId,
        startAt: payload.startAt,
        playing: payload.playing,
        seq: (prev?.seq ?? 0) + 1,
      }))
      queueMicrotask(() => {
        const root = scrollerRef.current
        const slide = root?.querySelector<HTMLElement>(`[data-short-id="${CSS.escape(payload.videoId)}"]`)
        if (!root || !slide) return
        const delta = slide.getBoundingClientRect().top - root.getBoundingClientRect().top
        if (Math.abs(delta) > 1) root.scrollTo({ top: root.scrollTop + delta, behavior: 'instant' })
      })
    })
    return () => registerShortsPipReturnHandler(null)
  }, [])

  const buildShortFeedForSession = useCallback((videoId: string) => {
    const snap = activePlaybackRef.current
    const snapFeed = feedSnapshotRef.current
    const enrichedItems = snapFeed.items.some(item => item.id === videoId)
      ? snapFeed.items.map(item => (item.id === videoId && snap?.id === videoId
          ? {
              ...item,
              title: snap.title ?? item.title,
              poster: snap.poster ?? item.poster,
              channelName: snap.channelName ?? item.channelName,
            }
          : item))
      : [{
          id: videoId,
          title: snap?.id === videoId ? (snap.title ?? null) : null,
          poster: snap?.id === videoId ? (snap.poster ?? null) : null,
          channelName: snap?.id === videoId ? (snap.channelName ?? null) : null,
        }, ...snapFeed.items]
    return {
      feed: { ...snapFeed, items: enrichedItems },
      meta: snap?.id === videoId ? snap : undefined,
    }
  }, [])

  const requestShortPip = useCallback(({ videoId, currentTime }: { videoId: string, currentTime: number }) => {
    const { feed, meta } = buildShortFeedForSession(videoId)
    openPlayer({
      videoId,
      startAt: currentTime > 0 ? currentTime : undefined,
      title: meta?.title,
      channelName: meta?.channelName,
      poster: meta?.poster,
      kind: 'short',
      shortsFeed: feed,
    })
    void requestDocumentPip()
  }, [buildShortFeedForSession])

  // Hand off an actively playing Short into a vertical miniplayer when navigating away from /shorts (except to /watch,
  // or when close-on-navigation is enabled without an explicit miniplayer dock).
  useLayoutEffect(() => () => {
    const dest = window.location.pathname
    if (
      dest.startsWith('/watch')
      || dest.startsWith('/shorts')
      || getPlayerSession().inDocumentPip
      || !canDockOnLeave()
      || (getSettings().logoClosesMiniplayer && !isExplicitMiniplayerDock())
    ) return
    const snap = activePlaybackRef.current
    if (!snap) return
    const livePlaying = snap.video ? (!snap.video.paused && !snap.video.ended) : snap.playing
    if (!livePlaying) return
    const liveTime = snap.video && Number.isFinite(snap.video.currentTime) && snap.video.currentTime > 0
      ? snap.video.currentTime
      : snap.currentTime
    const { feed } = buildShortFeedForSession(snap.id)
    openPlayer({
      videoId: snap.id,
      startAt: liveTime > 0 ? liveTime : undefined,
      title: snap.title,
      channelName: snap.channelName,
      poster: snap.poster,
      kind: 'short',
      shortsFeed: feed,
    })
  }, [buildShortFeedForSession])

  const onMore = useCallback(() => {
    if (fetching || error) return
    if (!needsFetch) {
      if (loaded[loaded.length - 1]?.cursor) setNeedsFetch(true)
      return
    }
    if (!page?.cursor) return
    setLoaded(previous => previous[previous.length - 1] === page ? previous : [...previous, page])
  }, [fetching, error, needsFetch, loaded, page])

  useEffect(() => {
    if ((!activeId || !items.some(short => short.id === activeId)) && items[0]) {
      setActiveId(items[0].id)
    }
  }, [items, activeId])

  // the threshold MUST stay over half, so exactly one slide can qualify as active
  useEffect(() => {
    const root = scrollerRef.current
    if (!root) return
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(entry => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        const id = (visible?.target as HTMLElement | undefined)?.dataset.shortId
        if (id) setActiveId(id)
      },
      { root, threshold: 0.6 },
    )
    for (const node of root.querySelectorAll('[data-short-id]')) observer.observe(node)
    return () => observer.disconnect()
  }, [items.length])

  useEffect(() => {
    const index = items.findIndex(short => short.id === activeId)
    if (index >= 0 && index >= items.length - 3) onMore()
  }, [activeId, items, onMore])

  useEffect(() => {
    setDescriptionFor(undefined)
  }, [activeId])

  useEffect(() => {
    if (!activeId) return
    const next = shortsHrefFor(activeId)
    shown.current = activeId
    if (location.pathname.replace(/\/+$/, '') !== next) navigate(next, { replace: true })
  }, [activeId])

  const activeIndex = items.findIndex(short => short.id === activeId)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const prevBtnRef = useRef<HTMLButtonElement>(null)
  const nextBtnRef = useRef<HTMLButtonElement>(null)
  const focusedRegionRef = useRef<ShortsFocusedRegion | null>(null)
  const prevActiveIdRef = useRef<string | undefined>(activeId)

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null
      const root = scrollerRef.current
      if (!target || !root) {
        focusedRegionRef.current = null
        return
      }
      if (!root.contains(target) && openMenuCountRef.current > 0 && target.closest('[role="menu"]')) {
        focusedRegionRef.current = 'slide'
        return
      }
      if (!root.contains(target) || target.closest('[role="dialog"]')) {
        focusedRegionRef.current = null
        return
      }
      if (target === prevBtnRef.current) {
        focusedRegionRef.current = 'prev-button'
        return
      }
      if (target === nextBtnRef.current) {
        focusedRegionRef.current = 'next-button'
        return
      }
      const slide = target.closest<HTMLElement>('[data-short-id]')
      focusedRegionRef.current = slide?.dataset.shortId === activeIdRef.current ? 'slide' : null
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      const root = scrollerRef.current
      if (openMenuCountRef.current > 0 && target instanceof Element && target.closest('[role="menu"]')) {
        return
      }
      if (!target || !root || !root.contains(target)) focusedRegionRef.current = null
    }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [])

  useLayoutEffect(() => {
    const root = scrollerRef.current
    const restoredId = restoredIdRef.current
    if (!restoredId) return
    restoredIdRef.current = undefined
    if (!root) return
    const slide = root.querySelector<HTMLElement>(`[data-short-id="${CSS.escape(restoredId)}"]`)
    if (!slide) return
    const delta = slide.getBoundingClientRect().top - root.getBoundingClientRect().top
    if (Math.abs(delta) > 1) root.scrollTo({ top: root.scrollTop + delta, behavior: 'instant' })
  }, [dismissedInSession, items.length, activeId])

  useLayoutEffect(() => {
    const root = scrollerRef.current
    if (!root) return
    for (const slide of root.querySelectorAll<HTMLElement>('[data-short-id]')) {
      slide.inert = slide.dataset.shortId !== activeId
    }
    const slideChanged = prevActiveIdRef.current !== undefined && prevActiveIdRef.current !== activeId
    prevActiveIdRef.current = activeId

    const activeEl = document.activeElement as HTMLElement | null
    const focusLostToDocument = !activeEl || activeEl === document.body || activeEl === document.documentElement
    const activeSlide = activeId
      ? root.querySelector<HTMLElement>(`[data-short-id="${CSS.escape(activeId)}"]`)
      : null
    const focusInsideActiveSlide = Boolean(activeSlide && activeEl && activeSlide.contains(activeEl))

    const decision = resolveShortsFocusMove({
      trackedRegion: focusedRegionRef.current,
      slideChanged,
      focusLostToDocument,
      focusInsideActiveSlide,
      activeIndex,
      itemCount: items.length,
    })

    if (decision === 'prev-button') {
      focusedRegionRef.current = 'prev-button'
      prevBtnRef.current?.focus({ preventScroll: true })
    } else if (decision === 'next-button') {
      focusedRegionRef.current = 'next-button'
      nextBtnRef.current?.focus({ preventScroll: true })
    } else if (decision === 'active-slide' && activeSlide) {
      focusedRegionRef.current = 'slide'
      activeSlide.focus({ preventScroll: true })
    }
  }, [activeId, activeIndex, items.length])

  useEffect(() => {
    const root = scrollerRef.current
    if (!root || typeof ResizeObserver === 'undefined') return
    let lastHeight = root.clientHeight
    const observer = new ResizeObserver(() => {
      const nextHeight = root.clientHeight
      if (nextHeight <= 0 || nextHeight === lastHeight) return
      lastHeight = nextHeight
      const id = activeIdRef.current
      if (!id) return
      const slide = root.querySelector<HTMLElement>(`[data-short-id="${CSS.escape(id)}"]`)
      if (!slide) return
      const delta = slide.getBoundingClientRect().top - root.getBoundingClientRect().top
      if (Math.abs(delta) > 1) root.scrollTo({ top: root.scrollTop + delta, behavior: 'instant' })
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [items.length])
  const step = (by: 1 | -1) => {
    const target = items[activeIndex + by]
    if (!target) return
    const targetSlide = scrollerRef.current?.querySelector<HTMLElement>(`[data-short-id="${CSS.escape(target.id)}"]`)
    if (!targetSlide) return
    const fs = getFullscreenElement()
    const inShortsFullscreen = fs instanceof Element && Boolean(fs.closest('[data-short-id]'))
    const targetPlayer = targetSlide.querySelector<HTMLElement>('[data-shorts-player-root]')
    if (inShortsFullscreen && targetPlayer) {
      targetSlide.inert = false
      setActiveId(target.id)
      targetSlide.scrollIntoView({ behavior: 'instant' })
      if (targetPlayer !== fs) {
        void Promise.resolve(exitFullscreen(document))
          .catch(() => {})
          .then(() => requestFullscreen(targetPlayer))
          .catch(() => {})
      }
      return
    }
    targetSlide.scrollIntoView({ behavior: 'smooth' })
  }

  const descriptionOpen = Boolean(activeId && descriptionFor === activeId)
  useBackCloses(descriptionOpen, () => setDescriptionFor(undefined))
  const overlayOpen = Boolean(sharing || saving || descriptionOpen || openMenuCount > 0 || inDocumentPip)
  const latest = useRef({ step, overlayOpen })
  latest.current = { step, overlayOpen }

  // on the document, so the keys work before anything on the page has been clicked
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (isTypingTarget(event.target) || latest.current.overlayOpen) return
      event.preventDefault()
      latest.current.step(event.key === 'ArrowDown' ? 1 : -1)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  if (fetching && items.length === 0) {
    return <main css={style}><p className='notice'>Loading Shorts…</p></main>
  }

  if (error && items.length === 0) {
    return <main css={style}><DataFailure error={error} reexecute={reexecute} /></main>
  }

  if (items.length === 0) {
    return (
      <main css={style}>
        <div className='empty'>
          <h2>No Shorts right now</h2>
        </div>
      </main>
    )
  }

  const activeReady = Boolean(activeId && readyIds.has(activeId))

  return (
    <main css={style} className={showComments ? 'comments-open' : undefined} ref={scrollerRef}>
      {items.map((short, index) => {
        const isActive = short.id === activeId
        const isNext = activeIndex >= 0 && index === activeIndex + 1
        const isAdjacent = activeIndex >= 0 && Math.abs(index - activeIndex) === 1
        // gate starting a preload on active readiness so the current Short never competes for bandwidth, while keeping an already-loaded next slide warm after scrolling up
        const shouldPreload = isNext && (activeReady || readyIds.has(short.id))
        // An outgoing video's PiP can still be open on the first render. Only its own slide should pause.
        const showingInPip = inShortsPip && playerSession.videoId === short.id
        const commentsOpen = showComments && (isActive || (!narrowViewport && isAdjacent))
        return (
          <section
            className='slide'
            key={short.id}
            data-short-id={short.id}
            data-active={isActive ? 'true' : undefined}
            aria-hidden={isActive ? undefined : true}
            tabIndex={isActive ? -1 : undefined}
          >
            <Slide
              id={short.id}
              poster={short.poster}
              fallbackTitle={short.title}
              active={isActive}
              preload={shouldPreload}
              initialTime={short.id === seed ? resumeTime : undefined}
              commentsOpen={commentsOpen}
              shortcutsDisabled={overlayOpen}
              descriptionOpen={isActive && descriptionOpen}
              onReady={(isReady: boolean) => setSlideReady(short.id, isReady)}
              onComments={() => setShowComments(value => !value)}
              onCloseComments={closeComments}
              onShare={() => setSharing(short.id)}
              onDescription={() => setDescriptionFor(current => (current === short.id ? undefined : short.id))}
              onCloseDescription={() => setDescriptionFor(undefined)}
              onSave={() => setSaving(short.id)}
              onNotInterested={() => handleNotInterested(short.id, short.title)}
              onDontRecommend={(channelId?: string, channelName?: string) =>
                handleDontRecommend(short.id, channelId, channelName)}
              onMenuOpenChange={onMenuOpenChange}
              onActiveMeta={onActiveMeta}
              onPlaybackChange={onPlaybackSnapshot}
              onRefused={short.id === seed ? undefined : () => setRefused(previous => new Set(previous).add(short.id))}
              canDocumentPip={canDocumentPip}
              inDocumentPip={showingInPip}
              onRequestDocumentPip={requestShortPip}
              onExitDocumentPip={exitDocumentPip}
              onNext={activeIndex >= 0 && activeIndex < items.length - 1 ? () => step(1) : undefined}
              onPrevious={activeIndex > 0 ? () => step(-1) : undefined}
              resumeSignal={resumeSignal}
            />
          </section>
        )
      })}
      {sharing ? <ShareDialog videoId={sharing} title={titleFor(sharing)} short onClose={() => setSharing(undefined)} /> : undefined}
      {saving ? <SaveDialog videoId={saving} onClose={() => setSaving(undefined)} /> : undefined}
      {active === undefined && fetching ? <p className='notice'>Loading more…</p> : undefined}
      <div className='pager'>
        <button ref={prevBtnRef} type='button' aria-label='Previous short' disabled={activeIndex <= 0} onClick={() => step(-1)}>
          <ExpandLess size={24} />
        </button>
        <button ref={nextBtnRef} type='button' aria-label='Next short' disabled={activeIndex >= items.length - 1} onClick={() => step(1)}>
          <ExpandMore size={24} />
        </button>
      </div>
    </main>
  )
}

export default ShortsPage
