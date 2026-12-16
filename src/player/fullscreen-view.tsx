import { css } from '@emotion/react'
import { Check, ChevronDown, ChevronUp, Forward, ListPlus, MessageSquareText, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'

import type { Frame, FrameDetails } from './player-frame'

import { Comments as ChatIcon, Playlists } from '../components/symbols'
import Comments from '../components/comments'
import { DescriptionBox } from '../components/description-box'
import { formatDuration, formatMeta } from '../components/format'
import { RateGlyph, useRateVideo } from '../components/rate-video'
import SaveMenu from '../components/save-menu'
import ShareDialog from '../components/share-dialog'
import { Thumbnail } from '../components/thumbnail'
import { useQuickShare } from '../components/use-quick-share'
import { useSetting } from '../settings'
import { FTUBE_SHARE_ORIGIN } from '../origins'
import { isTypingTarget } from './controls'
import { openOnClick, upNextHref } from './end-screen'
import { ViewingTopics } from './viewing-topics'
import { getFullscreenElement } from './fullscreen'
import { watchLink } from './links'
import { useFrame } from './player-frame'
import { setPanel } from './session'

// youtube.com's grid holds the first 12 related videos at every width (measured 2026-11-10 at 1024, 1280 and 1920 px)
const GRID_SIZE = 12

export { FullscreenSuggestions } from './fullscreen-suggestions'
// the upward wheel travel that closes an open grid, so a trackpad's first few pixels do not
const WHEEL_PULL = 100

const round = css`
  display: grid;
  place-items: center;
  width: 4rem;
  height: 4rem;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.3);
  color: inherit;
  cursor: pointer;

  &:hover {
    background: rgba(40, 40, 40, 0.6);
  }
`

/* youtube.com's full screen view, measured at 1024 to 1920 px on 2026-11-10: the title 20 px bold on one line over
   the left 60%, the action pill 12 px from the right and 80 px up (just above the seek rail), the grid's arrow in the
   middle of the control row, and an open grid's first row 31.5% down the player with its arrow 60 px above it */
const style = css`
  display: contents;
  color: #ffffff;
  font-family: Roboto, Arial, sans-serif;

  .fs-top,
  .fs-actions,
  .fs-more {
    transition: opacity 0.2s ease;
  }

  &:not(.fs-shown) .fs-top,
  &:not(.fs-shown) .fs-actions,
  &:not(.fs-shown) .fs-more {
    opacity: 0;
    pointer-events: none;
  }

  /* youtube.com's settings menu opens where the action pill is, and the pill goes while it is open */
  &.fs-settings .fs-actions {
    display: none;
  }

  .fs-top {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 2;
    padding: 2rem 2.4rem 4.8rem;
    background: linear-gradient(rgba(0, 0, 0, 0.5), transparent);
    pointer-events: none;
  }

  .fs-heading {
    max-width: 60%;
    margin: 0;
    overflow: hidden;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fs-actions {
    position: absolute;
    right: 1.2rem;
    bottom: var(--player-controls-clearance, 8rem);
    z-index: 1;
    display: flex;
    align-items: center;
    padding: 0.4rem;
    border-radius: 2.8rem;
    background: rgba(0, 0, 0, 0.3);
  }

  .fs-action {
    display: grid;
    place-items: center;
    width: 4.8rem;
    height: 3.2rem;
    padding: 0;
    border: none;
    border-radius: 1.6rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .fs-action.fs-like {
    width: 3.2rem;
  }

  .fs-action:hover {
    background: rgba(255, 255, 255, 0.1);
  }

  .fs-action:disabled {
    cursor: default;
  }

  .fs-more {
    position: absolute;
    left: 50%;
    bottom: var(--player-controls-clearance, 0.8rem);
    z-index: 2;
    margin-left: -2rem;
  }

  .fs-sheet {
    position: absolute;
    inset: 0;
    z-index: 3;
    background: linear-gradient(rgba(0, 0, 0, 0.3), rgba(0, 0, 0, 0.75) 31.5%, rgba(0, 0, 0, 0.85));
    animation: grid-in 0.2s ease;
  }

  @keyframes grid-in {
    from {
      opacity: 0;
      transform: translateY(4rem);
    }
  }

  .fs-hide {
    position: absolute;
    top: calc(31.5% - 6rem);
    left: 50%;
    margin-left: -2rem;
  }

  .fs-scroll {
    position: absolute;
    top: 31.5%;
    left: 0;
    right: 0;
    bottom: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .fs-list {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.6rem;
    margin: 0;
    padding: 0 2.4rem 2.4rem;
    list-style: none;
  }

  .fs-card {
    display: flex;
    flex-direction: column;
    color: inherit;
    text-decoration: none;
  }

  .fs-thumb {
    position: relative;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: 0.8rem;
    background: rgba(255, 255, 255, 0.1);
  }

  .fs-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .fs-duration {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
    padding: 0 0.4rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .fs-title {
    display: -webkit-box;
    margin: 1.2rem 0 0.4rem;
    overflow: hidden;
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2rem;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .fs-byline {
    font-size: 1.4rem;
    line-height: 2rem;
    color: rgba(255, 255, 255, 0.7);
  }
`

const ActionPill = (
  { details, aside, setAside, onShare }: {
    details: FrameDetails
    aside: Frame['aside']
    setAside: Frame['setAside']
    onShare: () => void
  },
) => {
  const { rate, rating, presses, burst } = useRateVideo(details.videoId, details.likeStatus)
  const { fullscreen } = useFrame()!
  const liked = details.likeStatus === 'LIKE'
  const disliked = details.likeStatus === 'DISLIKE'
  const quickShare = useQuickShare(watchLink(FTUBE_SHARE_ORIGIN, details.videoId, { list: details.list }))

  return (
    <div className='fs-actions'>
      <button
        type='button'
        className='fs-action fs-like'
        aria-label='Like'
        title={liked ? 'Unlike' : 'I like this'}
        aria-pressed={liked}
        disabled={rating}
        onClick={() => rate('LIKE')}
      >
        <RateGlyph status='LIKE' size={20} on={liked} presses={presses('LIKE')} burst={burst('LIKE')} />
      </button>
      <button
        type='button'
        className='fs-action'
        aria-label='Dislike'
        title={disliked ? 'Remove dislike' : 'I dislike this'}
        aria-pressed={disliked}
        disabled={rating}
        onClick={() => rate('DISLIKE')}
      >
        <RateGlyph status='DISLIKE' size={20} on={disliked} presses={presses('DISLIKE')} burst={burst('DISLIKE')} />
      </button>
      {fullscreen && (details.conversation || details.videos.length > 0 || !!details.topics?.length) && (
        <button
          type='button'
          className='fs-action fs-panels'
          aria-label={details.conversation ? 'Chat and suggestions' : 'Suggestions'}
          title={details.conversation ? 'Chat and suggestions' : 'Suggestions'}
          aria-expanded={aside === 'suggestions'}
          onClick={() => setAside(aside === 'suggestions' ? undefined : 'suggestions')}
        >
          {details.conversation ? <ChatIcon size={20} filled={aside === 'suggestions'} /> : <Playlists size={20} />}
        </button>
      )}
      {details.commentsHidden
        ? undefined
        : (
          <button
            type='button'
            className='fs-action'
            aria-label='Comments'
            title='Comments'
            aria-pressed={aside === 'comments'}
            onClick={() => setAside(aside === 'comments' ? undefined : 'comments')}
          >
            <MessageSquareText size={20} strokeWidth={1.5} />
          </button>
        )}
      <button
        type='button'
        className='fs-action'
        data-quick-share={quickShare.quickShareButton ? 'true' : undefined}
        aria-label='Share'
        title={quickShare.title}
        onClick={(event: MouseEvent) => quickShare.onShareClick(event, onShare)}
      >
        {quickShare.copied ? <Check size={20} strokeWidth={1.5} /> : <Forward size={20} strokeWidth={1.5} />}
      </button>
      {/* youtube.com keeps Save in a More actions menu beside Report, which FTube does not have */}
      <SaveMenu
        videoId={details.videoId}
        trigger={
          <button type='button' className='fs-action' aria-label='Save' title='Save'>
            <ListPlus size={20} strokeWidth={1.5} />
          </button>
        }
      />
    </div>
  )
}

/**
 * Floating Like, Dislike, Comments, Share, and Save action pill for fullscreen theater mode when
 * `showFullscreenActions` is enabled. Kept free of native-fullscreen title, More videos grid, and wheel/shortcut traps.
 */
export const FullscreenActions = ({ shown, settings }: { shown: boolean, settings: boolean }) => {
  const frame = useFrame()!
  const { details, aside, setAside } = frame
  const [sharing, setSharing] = useState(false)
  const showFullscreenActions = useSetting('showFullscreenActions')
  if (!showFullscreenActions) return null
  return (
    <div css={style} className={[shown && 'fs-shown', settings && 'fs-settings'].filter(Boolean).join(' ') || undefined}>
      <ActionPill details={details} aside={aside} setAside={setAside} onShare={() => setSharing(true)} />
      {sharing
        ? createPortal(
          <ShareDialog videoId={details.videoId} title={details.title} list={details.list} onClose={() => setSharing(false)} />,
          getFullscreenElement() ?? document.body,
        )
        : undefined}
    </div>
  )
}

/**
 * youtube.com's full screen view, drawn over the player while its frame is full screen: the title, like, comments,
 * share and save, and the grid of more videos that the arrow, v, or an upward wheel pull closes. `shown` is the
 * controls' own visibility, which the title and the buttons share, and `settings` is whether a settings menu is open.
 */
export const FullscreenView = ({ shown, settings }: { shown: boolean, settings: boolean }) => {
  const frame = useFrame()!
  const { details, grid, setGrid, aside, setAside } = frame
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [sharing, setSharing] = useState(false)
  const latest = useRef({ grid, setGrid, sharing })
  latest.current = { grid, setGrid, sharing }
  const showFullscreenActions = useSetting('showFullscreenActions')

  // on the player rather than the sheet, so an upward wheel pull from the top closes an open grid
  useEffect(() => {
    const surface = rootRef.current?.parentElement
    if (!surface) return
    let pull = 0
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest('[role="dialog"], [role="menu"], .group.volume')) return
      const { grid: open, setGrid: toggle } = latest.current
      const down = event.deltaY > 0
      // an open grid scrolls its list, and closes on a pull up from the list's top
      if (open && (down || (scrollRef.current?.scrollTop ?? 0) > 0)) {
        pull = 0
        return
      }
      event.preventDefault()
      if (down === open) {
        pull = 0
        return
      }
      pull = Math.sign(pull) === Math.sign(event.deltaY) ? pull + event.deltaY : event.deltaY
      if (Math.abs(pull) < WHEEL_PULL) return
      pull = 0
      toggle(!open)
    }
    surface.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => surface.removeEventListener('wheel', onWheel, { capture: true })
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'v' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (isTypingTarget(event.target) || latest.current.sharing || getFullscreenElement()?.querySelector('[role="dialog"]')) return
      event.preventDefault()
      latest.current.setGrid(!latest.current.grid)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div css={style} ref={rootRef} className={[shown && !grid && 'fs-shown', settings && 'fs-settings'].filter(Boolean).join(' ') || undefined}>
      <div className='fs-top'>
        {details.title ? <h2 className='fs-heading'>{details.title}</h2> : undefined}
      </div>
      {showFullscreenActions
        ? <ActionPill details={details} aside={aside} setAside={setAside} onShare={() => setSharing(true)} />
        : undefined}
      <button type='button' css={round} className='fs-more' aria-label='More videos' title='More videos (v)' onClick={() => setGrid(true)}>
        <ChevronUp size={24} strokeWidth={2} />
      </button>
      {grid
        ? (
          <div className='fs-sheet'>
            <button type='button' css={round} className='fs-hide' aria-label='Hide videos' title='Hide videos (v)' onClick={() => setGrid(false)}>
              <ChevronDown size={24} strokeWidth={2} />
            </button>
            <div className='fs-scroll' ref={scrollRef}>
              <ViewingTopics details={details} key={details.videoId} overlay>
                {(videos: FrameDetails['videos']) => (
                  <ul className='fs-list' aria-label='More videos'>
                    {videos.slice(0, GRID_SIZE).map((video) => {
                      const duration = video.isLive ? 'LIVE' : formatDuration(video.durationSeconds)
                      const meta = formatMeta(video.viewCount, video.publishedText)
                      return (
                        <li key={video.id}>
                          <a className='fs-card' href={upNextHref(video)} onClick={openOnClick(video, details.onOpen)}>
                            <span className='fs-thumb'>
                              {video.thumbnail ? <Thumbnail src={video.thumbnail} srcSet={video.thumbnailSrcset} sizes='33vw' /> : undefined}
                              {duration ? <span className='fs-duration'>{duration}</span> : undefined}
                            </span>
                            <span className='fs-title'>{video.title}</span>
                            {video.channel ? <span className='fs-byline'>{video.channel.name}</span> : undefined}
                            {meta ? <span className='fs-byline'>{meta}</span> : undefined}
                          </a>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </ViewingTopics>
            </div>
          </div>
        )
        : undefined}
      {sharing
        ? createPortal(
          <ShareDialog videoId={details.videoId} title={details.title} list={details.list} onClose={() => setSharing(false)} />,
          getFullscreenElement() ?? document.body,
        )
        : undefined}
    </div>
  )
}

const panelStyle = css`
  position: relative;
  height: 100%;
  overflow: hidden;
  border-radius: 1.2rem;
  background: var(--bg-menu);
  color: var(--text-primary);

  .fs-close {
    position: absolute;
    top: 1.2rem;
    right: 0.8rem;
    z-index: 1;
    display: grid;
    place-items: center;
    width: 4rem;
    height: 4rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .fs-close:hover {
    background: var(--bg-hover);
  }

  .fs-body {
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1.2rem 1.6rem 1.6rem;
  }

  .fs-body > section {
    margin-top: 0;
  }

  /* youtube.com heads its description panel with the video's title, beside the close button */
  .fs-description-title {
    margin: 0;
    padding: 0.4rem 4rem 0 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
  }

  /* youtube.com's 320 px panel heads the list with the title, then a sort icon beside the close button */
  .heading-row {
    gap: 0.8rem;
    margin-bottom: 1.6rem;
    padding-right: 4rem;
  }

  .sort {
    justify-content: center;
    width: 4rem;
    height: 4rem;
    margin-left: auto;
    border-radius: 50%;
  }

  .sort:hover {
    background: var(--bg-hover);
  }

  .sort-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
`

/** The comments beside the video in full screen, as youtube.com's Comments button opens them. */
export const CommentsPanel = (
  { videoId, commentCountText, onClose }: { videoId: string, commentCountText?: string | null, onClose: () => void },
) => (
  <aside css={panelStyle} aria-label='Comments'>
    <button type='button' className='fs-close' aria-label='Close comments' title='Close comments' onClick={onClose}>
      <X size={24} strokeWidth={1.5} />
    </button>
    <div className='fs-body'>
      <Comments videoId={videoId} commentCountText={commentCountText} />
    </div>
  </aside>
)

/** The description beside the video in full screen, as youtube.com's info cards open it there, every section listed. */
export const DescriptionPanel = ({ details, onClose }: { details: FrameDetails, onClose: () => void }) => (
  <aside css={panelStyle} aria-label='Description'>
    <button type='button' className='fs-close' aria-label='Close description' title='Close description' onClick={onClose}>
      <X size={24} strokeWidth={1.5} />
    </button>
    <div className='fs-body'>
      {details.title ? <h2 className='fs-description-title'>{details.title}</h2> : undefined}
      <DescriptionBox
        {...details.description}
        videoId={details.videoId}
        chapters={details.chapters}
        currentChapter={details.chapter}
        onViewChapters={() => setPanel('chapters')}
        onShowTranscript={details.transcript ? () => setPanel('transcript') : undefined}
        open
      />
    </div>
  </aside>
)
