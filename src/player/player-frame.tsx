import type { ComponentChildren } from 'preact'

import type { LikeStatus, TranscriptPanel as TranscriptArgs, WatchMetaQuery } from '../generated/graphql'
import type { PlayerChapter } from './chapters'
import type { Conversation } from '../components/watch-side-tabs'
import type { VideoPanel } from './session'
import type { UpNext } from './up-next'
import type { Description } from './watch-query'

import { css } from '@emotion/react'
import { createContext } from 'preact'
import { useContext, useEffect, useRef, useState } from 'preact/hooks'

import { clearOfCamera } from '../components/ui/clear-of-camera'
import { watchPanel } from '../components/watch-panel'
import { useSetting } from '../settings'
import { visibleActions, type FullscreenAction } from './action-layout'
import { getFullscreenElement, subscribeFullscreen } from './fullscreen'
import { playerBox } from './player-place'
import { setPanel } from './session'

type RelatedVideo = NonNullable<WatchMetaQuery['watch']>['related'][number]

/** What the full screen view shows of the video playing, from the persistent player's read of it. */
export type FrameDetails = {
  videoId: string
  list?: string
  title?: string
  likeStatus?: LikeStatus | null
  /** The like count as YouTube writes it, which the Shorts miniplayer's Like shows. */
  likeCountText?: string | null
  channelId?: string
  conversation?: Conversation
  commentsHidden: boolean
  commentCountText?: string | null
  /** The related list, the current video left out: the grid shows its first 12, as youtube.com's does. */
  videos: readonly RelatedVideo[]
  /** Continuations belonging to the currently playing video. An empty ID returns to its original suggestions. */
  topics?: NonNullable<WatchMetaQuery['watch']>['relatedChips']
  onOpen: (target: UpNext) => void
  chapters: readonly PlayerChapter[]
  /** The index of the chapter playing, as the player publishes it to the session. */
  chapter: number
  /** The session's open list, which the watch page draws beside the player and this frame draws in full screen. */
  panel?: VideoPanel
  transcript?: TranscriptArgs
  /** What the description panel shows, which the info cards' "i" opens in full screen. */
  description?: Description
}

/** What the slot beside the video holds in full screen when no list of the session's is open there. */
export type FrameAside = 'comments' | 'description' | 'suggestions'

type FullscreenModule = typeof import('./fullscreen-view')

export type Frame = {
  details: FrameDetails
  fullscreen: boolean
  actions: FullscreenAction[]
  fullscreenTheater?: boolean
  grid: boolean
  setGrid: (open: boolean) => void
  aside?: FrameAside
  setAside: (aside: FrameAside | undefined) => void
  view?: FullscreenModule
}

export const FrameContext = createContext<Frame | undefined>(undefined)

export const useFrame = () => useContext(FrameContext)

/** Resolve the profile once for both the floating buttons and the panels they open. */
export const useFullscreenActions = (details: FrameDetails, fullscreen: boolean) => {
  const enabled = useSetting('showFullscreenActions')
  const layout = useSetting('fullscreenActionLayout')
  if (!enabled) return []
  return visibleActions(layout).filter(id => {
    if (id === 'comments') return !details.commentsHidden
    if (id === 'suggestions') return fullscreen && (details.conversation || details.videos.length || details.topics?.length)
    return true
  })
}

// the view's code (comments, share and save) is fetched on the first full screen, so none of it weighs on the entry
let loading: Promise<FullscreenModule> | undefined

const frameStyle = css`
  ${playerBox}
  z-index: 1;

  &.vertical {
    aspect-ratio: 9 / 16;
  }

  /* Fullscreen has to beat BOTH the 16/9 aspect-ratio box and the max-height
     that theater mode puts on this element, or the video is letterboxed inside
     a correctly-fullscreened container. Sizing off the viewport rather than
     100%/100% also survives whatever the ancestor grid was doing. */
  &:fullscreen {
    ${clearOfCamera}
    /* Safari puts its own close and picture-in-picture buttons below the ordinary safe area. */
    --fullscreen-controls-bottom: env(fullscreen-inset-top, 0px);
    --fullscreen-title-top: max(2rem, var(--fullscreen-controls-bottom) + 0.8rem);
    width: 100vw;
    height: 100vh;
    max-width: none;
    max-height: none;
    aspect-ratio: auto;
    border-radius: 0;
  }

  /* above the view's like and share buttons, which take this corner in full screen and fullscreen theater */
  &[data-fullscreen-actions='true'] .segment-actions {
    bottom: calc(var(--player-controls-clearance, 8rem) + 5.2rem);
  }

  /* the controls' left groups stop 8 px short of the grid's arrow in the middle, the chapter title giving way first */
  &:fullscreen .bar:not(.extended) > .left {
    max-width: calc(50% - 2.8rem);
  }

  /* youtube.com draws the chapters, the transcript and the comments in one slot beside the video, one at a time: 320 px
     wide and 16 px in from the edges, with the video narrowed to the rest (measured 2026-11-10 at 1280 px) */
  &.panel-open > [data-player-surface] {
    right: 35.2rem;
  }

  @media (max-width: 680px) {
    &.panel-open > [data-player-surface] { right: 0; }
    &.panel-open > .side-panel { z-index: 4; }
  }

  & > .side-panel {
    position: absolute;
    top: 1.6rem;
    right: 1.6rem;
    bottom: 1.6rem;
    width: 32rem;
    max-width: calc(100% - 3.2rem);
  }
`

/**
 * The player's box, and the element that goes full screen.
 *
 * It stays mounted while the video inside it changes, so a video picked in full screen plays without leaving it. In
 * full screen it carries the view's state: the grid of more videos, and the one slot beside the video that holds the
 * session's open list (the chapters or the transcript), the comments or the description. Opening one closes the
 * others, and all of them close when the video changes or full screen starts or ends. In fullscreen theater mode it
 * can also host the floating action pill and comments side panel when `showFullscreenActions` is enabled.
 */
export const PlayerFrame = (
  { details, aspect = 'landscape', fullscreenTheater = false, onFullscreenChange, children }: {
    details: FrameDetails
    aspect?: 'landscape' | 'vertical'
    fullscreenTheater?: boolean
    onFullscreenChange?: (fullscreen: boolean) => void
    children: ComponentChildren
  },
) => {
  const ref = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [grid, setGrid] = useState(false)
  // Discard the prior title's panel before the new title can start another chat subscription.
  const [choice, setAside] = useState<{ videoId: string, panel: FrameAside }>()
  const aside = choice?.videoId === details.videoId ? choice.panel : undefined
  const [view, setView] = useState<FullscreenModule | undefined>(undefined)
  const actions = useFullscreenActions(details, fullscreen)
  const showFullscreenActions = actions.length > 0
  const wantsView = fullscreen || (fullscreenTheater && showFullscreenActions)

  // youtube.com closes the open list on every switch in or out, including one open beside the player on the watch page
  useEffect(() => {
    const sync = () => {
      const element = getFullscreenElement()
      const next = element !== null && element === ref.current
      setFullscreen(next)
      onFullscreenChange?.(next)
      setGrid(false)
      setAside(undefined)
      setPanel(undefined)
    }
    const unsubscribe = subscribeFullscreen(sync)
    return () => {
      unsubscribe()
      onFullscreenChange?.(false)
    }
  }, [onFullscreenChange])

  useEffect(() => {
    setGrid(false)
    setAside(undefined)
  }, [details.videoId])

  useEffect(() => {
    if (details.panel) setAside(undefined)
  }, [details.panel])

  const panelHidden = (aside === 'comments' || aside === 'suggestions') && !actions.includes(aside)
  useEffect(() => {
    if (!wantsView || panelHidden) setAside(undefined)
  }, [wantsView, panelHidden])

  const showAside = (open: FrameAside | undefined) => {
    if (open) setPanel(undefined)
    setAside(open ? { videoId: details.videoId, panel: open } : undefined)
  }

  // @fkn/lib passes a wheel inside its frame's bounds on to the scroller under the pointer, which in full screen is the
  // hidden page (measured 2026-11-10), and leaving full screen then lands that far down plus the player's height
  useEffect(() => {
    if (!fullscreen) return
    const top = scrollY
    const hold = () => {
      if (getFullscreenElement() && scrollY !== top) scrollTo(scrollX, top)
    }
    addEventListener('scroll', hold)
    return () => removeEventListener('scroll', hold)
  }, [fullscreen])

  useEffect(() => {
    if (!wantsView || view) return
    let live = true
    loading ??= import('./fullscreen-view')
    loading.then(
      (module) => {
        if (live) setView(module)
      },
      () => {
        loading = undefined
      },
    )
    return () => {
      live = false
    }
  }, [wantsView, view])

  const list = fullscreen
    ? watchPanel({
      videoId: details.videoId,
      open: details.panel,
      chapters: details.chapters,
      chapter: details.chapter,
      transcript: details.transcript,
      overlay: true,
    })
    : undefined
  const close = () => {
    setAside(undefined)
    if (aside === 'suggestions') ref.current?.querySelector<HTMLButtonElement>('.fs-panels')?.focus({ preventScroll: true })
  }
  const panel = list ?? (!wantsView || !view || panelHidden
    ? undefined
    : fullscreen && aside === 'suggestions'
      ? <view.FullscreenSuggestions key={details.videoId} details={details} onClose={close} />
    : aside === 'comments' && !details.commentsHidden
      ? <view.CommentsPanel key={details.videoId} videoId={details.videoId} commentCountText={details.commentCountText} onClose={close} />
      : fullscreen && aside === 'description' && details.description
        ? <view.DescriptionPanel key={details.videoId} details={details} onClose={close} />
        : undefined)

  const classes = [aspect === 'vertical' ? 'vertical' : undefined, panel ? 'panel-open' : undefined].filter(Boolean).join(' ') || undefined

  return (
    <div
      css={frameStyle}
      data-player-root
      data-fullscreen-actions={(fullscreen || fullscreenTheater) && showFullscreenActions ? 'true' : undefined}
      ref={ref}
      className={classes}
    >
      <FrameContext.Provider value={{ details, fullscreen, fullscreenTheater, actions, grid, setGrid, aside, setAside: showAside, view }}>
        {children}
        {panel ? <div className='side-panel'>{panel}</div> : undefined}
      </FrameContext.Provider>
    </div>
  )
}
