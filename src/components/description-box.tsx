import type { ComponentChildren, TargetedPointerEvent } from 'preact'

import type { WatchMetaQuery } from '../generated/graphql'
import type { PlayerChapter } from '../player/chapters'
import type { RichTextRun } from './rich-text'

import { css } from '@emotion/react'
import { ArrowUpRight, Music2, Sparkles, SquarePlay, SquareUser } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { registerCards } from '../player/cards'
import { seekTo } from '../player/seek'
import { cardHoverStyle, useCardHoverTint } from './card-hover-tint'
import { ChapterCards } from './chapters'
import { descriptionHoverDetails, descriptionMeta, videoDetailsOf } from './format'
import { OutLink } from './out-link'
import { PAGE_BACKDROP_CARD_BG } from './page-backdrop'
import { Rail } from './rail'
import { hashtagHrefFor, RichText } from './rich-text'
import { Calendar, Like } from './symbols'
import { Thumbnail } from './thumbnail'
import { watchHrefFor } from './video-card'

type Watch = NonNullable<WatchMetaQuery['watch']>
type InfoCard = NonNullable<Watch['channelCard']>['cards'][number]

const LINES = 3
// youtube.com's description panel in full screen cuts the text at 400 px, and puts Show less 20 px under it (measured 2026-11-10)
const PANEL_LINES = 20
const MORE_GAP = 4
const FADE = 24

const style = css`
  margin-top: 1.2rem;
  padding: 1.2rem;
  border-radius: 1.2rem;
  border: 1px solid var(--border-subtle);
  font-size: 1.4rem;
  line-height: 2rem;
  color: var(--text-primary);
  transition: background 0.15s ease;

  html[data-page-backdrop='true'] & {
    background: ${PAGE_BACKDROP_CARD_BG};
    border: 1px solid var(--border-subtle);
    backdrop-filter: blur(8px);
  }

  &.collapsed {
    cursor: pointer;
  }

  &.collapsed:hover,
  &.collapsed:has(:focus-visible) {
    background: var(--card-hover-bg, var(--bg-hover-strong));
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    column-gap: 0.8rem;
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .counts-wrap {
    position: relative;
    display: inline-block;
  }

  .counts {
    white-space: pre-wrap;
  }

  .counts:focus-visible {
    outline: 2px solid var(--accent-focus, var(--accent));
    outline-offset: 2px;
    border-radius: 0.2rem;
  }

  .counts-tooltip {
    position: absolute;
    left: 0;
    bottom: calc(100% + 0.6rem);
    z-index: var(--z-popup);
    padding: 0.6rem 0.8rem;
    border-radius: 0.4rem;
    background: var(--bg-badge, rgba(33, 33, 33, 0.94));
    color: var(--text-on-media, #ffffff);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.6rem;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.12s ease;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  }

  &.collapsed .counts-wrap:hover .counts-tooltip,
  &.collapsed .counts-wrap:focus-within .counts-tooltip {
    opacity: 1;
    visibility: visible;
  }

  @media (prefers-reduced-motion: reduce) {
    &,
    .counts-tooltip {
      transition: none;
    }
  }

  .hashtag {
    color: var(--text-secondary);
  }

  .hype-meta {
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
  }

  a.hype-meta:hover,
  button.hype-meta:hover {
    color: var(--text-primary);
    text-decoration: underline;
  }

  span.hype-meta {
    cursor: default;
  }

  .snippet {
    position: relative;
    width: auto;
    min-height: 2rem;
  }

  .text {
    display: block;
    white-space: pre-wrap;
    word-break: break-word;
  }

  /* Cut by height rather than a line clamp: a clamp draws its own
     ellipsis on the last kept line, which is a lone one when that line is blank.
     The mask hides the last line from where the inline button starts, fading
     the text it cuts, so it reads on the translucent box in either theme. */
  .clamped .text {
    max-height: ${LINES * 2}rem;
    overflow: hidden;
    mask-image:
      linear-gradient(to top, transparent 2rem, #000 2rem),
      linear-gradient(var(--fade-to, to right), #000 var(--fade-from, 0), transparent var(--more-start, 0));
  }

  .more {
    position: absolute;
    inset-inline-start: var(--more-start, auto);
    bottom: 0;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }

  /* youtube.com pads each section 16px above and below */
  .chapters,
  .video-summary,
  .how-this-was-made,
  .covers,
  .transcript,
  .channel-card,
  .video-details {
    padding: 1.6rem 0;
  }

  .summary-subtitle {
    margin: 0.4rem 0 0;
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .summary-paragraph {
    margin: 0.8rem 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .how-made-header {
    margin-top: 0.8rem;
    font-weight: 500;
  }

  .how-made-body {
    display: block;
    margin-top: 0.2rem;
    color: var(--text-secondary);
    font-size: 1.3rem;
    line-height: 1.9rem;
  }

  .chapters-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-bottom: 0.4rem;
  }

  .chapters-heading {
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
  }

  .view-all {
    flex: none;
    height: 4rem;
    padding: 0 1.5rem;
    border: 1px solid var(--border-subtle);
    border-radius: 2rem;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }

  .view-all:hover {
    background: var(--bg-hover);
  }

  .show-transcript {
    display: block;
    margin-top: 1.6rem;
    color: var(--accent);
  }

  .show-transcript:hover {
    background: var(--accent-hover);
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
  }

  .music-count,
  .song-line,
  .channel-subs {
    display: block;
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .songs {
    margin-top: 0.4rem;
    --rail-gap: 1.2rem;
    --rail-arrow-top: 6.2rem;
  }

  .chapters-heading + .songs {
    margin-top: 1.2rem;
  }

  .song {
    display: block;
    width: 16.4rem;
    color: var(--text-primary);
  }

  .song-thumb,
  .channel-avatar {
    display: block;
    flex: none;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .song-thumb {
    position: relative;
    width: 16.4rem;
    height: 16.4rem;
    border-radius: 0.8rem;
  }

  /* a course has the picture of a video */
  .song-thumb.wide {
    height: 9.2rem;
  }

  /* a game's cover is taller than wide, with its name at the top */
  .song-thumb img {
    object-position: top;
  }

  .song-thumb img,
  .channel-avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .song-details {
    display: block;
    min-width: 0;
    padding-top: 0.4rem;
  }

  .song-title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .song-line {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* youtube.com lays a lone song beside its cover, and several under theirs in a row */
  .songs.single .song {
    display: flex;
    gap: 1.6rem;
    width: auto;
  }

  .songs.single .song-details {
    padding-top: 0;
  }

  .songs.single .song-line {
    white-space: normal;
  }

  .music-channel {
    justify-content: center;
    width: 32.8rem;
    max-width: 100%;
    margin-top: 2rem;
  }

  .channel-head {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    margin-bottom: 1.6rem;
  }

  .channel-avatar {
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 50%;
  }

  .channel-name {
    display: block;
    font-size: 2rem;
    font-weight: 600;
    line-height: 2.6rem;
  }

  .channel-links {
    --rail-gap: 0.8rem;
    --rail-arrow-top: 0;
  }

  /* youtube.com glides the cards up until they end 24 px above the bottom (measured 2026-11-10); cards above the
     page's top land under the masthead */
  .channel-card {
    scroll-margin: var(--header-bottom) 0 2.4rem;
  }

  /* youtube.com's info cards, measured 2026-11-10: rows 64 px tall and 12 px apart, a 112 px wide picture with a
     channel's 64 px avatar in its middle, and the text 16 px after it, the title on one line */
  .info-cards {
    display: grid;
    gap: 1.2rem;
    margin-top: 1.6rem;
  }

  .info-card {
    display: flex;
    align-items: center;
    gap: 1.6rem;
    height: 6.4rem;
    color: var(--text-primary);
  }

  .card-thumb {
    position: relative;
    flex: none;
    width: 11.2rem;
    height: 6.4rem;
    overflow: hidden;
    border-radius: 0.8rem;
    background: var(--bg-chip);
  }

  .card-thumb.round {
    width: 6.4rem;
    margin: 0 2.4rem;
    border-radius: 50%;
  }

  .card-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .card-duration {
    position: absolute;
    right: 0.4rem;
    bottom: 0.4rem;
    padding: 0 0.4rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    color: #ffffff;
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .card-text {
    min-width: 0;
  }

  .card-title {
    display: -webkit-box;
    overflow: hidden;
    font-weight: 500;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
  }

  .card-subtitle {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .less {
    display: block;
    margin-top: 1.6rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }

  .details-list {
    display: grid;
    gap: 1.4rem;
    max-width: 46rem;
    margin: 1.6rem 0 0;
  }

  .detail-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1.6rem;
    line-height: 2rem;
  }

  .detail-label {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 1.4rem;
    color: var(--text-secondary);
  }

  .detail-label svg {
    flex: none;
  }

  .detail-label:not(:has(svg)) {
    padding-left: 3.4rem;
  }

  .detail-value {
    margin: 0;
    color: var(--text-primary);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
`

const panelStyle = css`
  .clamped .text {
    max-height: ${PANEL_LINES * 2}rem;
  }

  .less {
    margin-top: 2rem;
  }
`

/* youtube.com's inline ...more: right after the text of the last line shown, or at the end of that line, over its
   faded text, when the line is full. Returns whether the text runs past `limit` lines. */
const placeMore = (snippet: HTMLElement, limit: number) => {
  const text = snippet.querySelector<HTMLElement>('.text')
  if (!text) return false
  const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight)
  const total = Math.round(text.scrollHeight / lineHeight)
  const more = snippet.querySelector<HTMLElement>('.more')
  if (!more) return total > limit
  const box = text.getBoundingClientRect()
  const lines = Math.max(1, Math.min(limit, total))
  const lineTop = box.top + (lines - 1) * lineHeight
  const rightToLeft = getComputedStyle(text).direction === 'rtl'
  const range = document.createRange()
  range.selectNodeContents(text)
  const end = Math.max(0, ...[...range.getClientRects()]
    .filter(rect => rect.width > 0 && rect.top + rect.height / 2 >= lineTop && rect.top + rect.height / 2 < lineTop + lineHeight)
    .map(rect => rightToLeft ? box.right - rect.left : rect.right - box.left))
  const last = box.width - more.offsetWidth
  const after = end && end + MORE_GAP
  const start = Math.min(after, last)
  snippet.style.setProperty('--more-start', `${start}px`)
  snippet.style.setProperty('--fade-from', `${start < after ? start - FADE : start}px`)
  snippet.style.setProperty('--fade-to', rightToLeft ? 'to left' : 'to right')
  return total > limit
}

const DETAIL_ICON = {
  date: Calendar,
  views: SquarePlay,
  likes: Like,
  hype: Sparkles,
} as const

export const DescriptionBox = (
  {
    viewCountText, publishedDateText, shortViewCountText, relativeDateText, likeCount, likeCountText, hashtags = [], superTitle,
    hypePointsText, hypeExactPointsText, hypeRankText, hypeLeaderboardUrl, onOpenHype,
    description, runs, videoId, thumbnail, chapters = [], currentChapter = -1, onViewChapters, onShowTranscript, summary, howThisWasMade, music, shelves, moreDetails, channelCard, open = false, onWatch = false, ownerId,
  }: {
    viewCountText?: string | null
    publishedDateText?: string | null
    shortViewCountText?: string | null
    relativeDateText?: string | null
    likeCount?: number | null
    likeCountText?: string | null
    hashtags?: readonly string[]
    superTitle?: Watch['superTitle']
    hypePointsText?: string | null
    hypeExactPointsText?: string | null
    hypeRankText?: string | null
    hypeLeaderboardUrl?: string | null
    onOpenHype?: () => void
    description?: string | null
    runs?: readonly RichTextRun[]
    videoId?: string
    thumbnail?: string | null
    chapters?: readonly PlayerChapter[]
    currentChapter?: number
    onViewChapters?: () => void
    // set for a video with a transcript, which youtube.com's expanded description offers under the chapters
    onShowTranscript?: () => void
    summary?: Watch['summary']
    howThisWasMade?: Watch['howThisWasMade']
    music?: Watch['music']
    shelves?: Watch['shelves']
    moreDetails?: Watch['details']
    channelCard?: Watch['channelCard']
    onWatch?: boolean
    ownerId?: string
    /* youtube.com's description panel in full screen: every section listed, and the text cut at 20 lines, with ...more
       only when it runs longer and Show less right under it */
    open?: boolean
  },
) => {
  const [expanded, setExpanded] = useState(false)
  // the panel's text fits its 20 lines, so it offers no ...more
  const [fits, setFits] = useState(false)
  const [tintRequested, setTintRequested] = useState(false)
  const countsTooltipId = useId()
  const full = expanded || open
  const clamped = !expanded && !(open && fits)
  const snippetRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const [revealed, setRevealed] = useState(0)
  useEffect(() => setTintRequested(false), [thumbnail, full])
  const hoverTint = useCardHoverTint(full ? undefined : thumbnail, !full && tintRequested)
  useEffect(() => {
    if (!channelCard || open) return
    return registerCards(() => {
      setExpanded(true)
      setRevealed(count => count + 1)
    })
  }, [channelCard, open])
  useEffect(() => {
    if (revealed > 0) cardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [revealed])
  useLayoutEffect(() => {
    const snippet = snippetRef.current
    if (expanded || !snippet) return
    const place = () => {
      const long = placeMore(snippet, open ? PANEL_LINES : LINES)
      if (open) setFits(!long)
    }
    place()
    // a box of fixed height and width does not resize when the web font swaps in and the lines rewrap
    void document.fonts.ready.then(place)
    const observer = new ResizeObserver(place)
    observer.observe(snippet)
    return () => observer.disconnect()
  }, [expanded, description, runs, open])
  const expand = () => setExpanded(true)
  const less = <button type='button' className='less' onClick={() => setExpanded(false)}>Show less</button>
  const counts = !onWatch && descriptionMeta({ expanded: full, viewCountText, shortViewCountText, publishedDateText, relativeDateText })
  const hoverDetails = !onWatch && descriptionHoverDetails({ expanded: full, viewCountText, shortViewCountText, publishedDateText, relativeDateText })
  const repeatOwner = ownerId && channelCard?.id === ownerId
  const showChannel = channelCard && (!repeatOwner || channelCard.videosUrl || channelCard.aboutUrl || channelCard.links.length || channelCard.cards.length)
  const hypeSummary = (hypePointsText ?? hypeRankText)?.trim()
  const details = videoDetailsOf({ publishedDateText, viewCountText, shortViewCountText, likeCount, likeCountText, hypePointsText, hypeExactPointsText })
  return (
    <div
      css={open ? [style, panelStyle] : style}
      className={full ? undefined : 'collapsed'}
      style={full ? undefined : cardHoverStyle(hoverTint)}
      onPointerEnter={full
        ? undefined
        : (event: TargetedPointerEvent<HTMLDivElement>) => {
            if (event.pointerType === 'mouse' || event.pointerType === 'pen') setTintRequested(true)
          }}
      onFocusCapture={full ? undefined : () => setTintRequested(true)}
      onClick={full ? undefined : expand}
    >
      {counts || hypeSummary || hashtags.length > 0 || superTitle?.length
        ? (
          <div className='meta'>
            {counts
              ? hoverDetails
                ? (
                  <span className='counts-wrap'>
                    <span className='counts' tabIndex={0} aria-describedby={countsTooltipId}>{counts}</span>
                    <span id={countsTooltipId} className='counts-tooltip' role='tooltip'>{hoverDetails}</span>
                  </span>
                )
                : <span className='counts'>{counts}</span>
              : undefined}
            {hypeSummary
              ? onOpenHype
                ? (
                  <button
                    type='button'
                    className='hype-meta'
                    onClick={(event: Event) => {
                      event.stopPropagation()
                      onOpenHype()
                    }}
                  >
                    {hypeSummary}
                  </button>
                )
                : hypeLeaderboardUrl
                ? hypeLeaderboardUrl.startsWith('/')
                  ? (
                    <Link
                      className='hype-meta'
                      href={hypeLeaderboardUrl}
                      onClick={(event: Event) => event.stopPropagation()}
                    >
                      {hypeSummary}
                    </Link>
                  )
                  : (
                    <a
                      className='hype-meta'
                      href={hypeLeaderboardUrl}
                      target='_blank'
                      rel='noopener noreferrer'
                      onClick={(event: Event) => event.stopPropagation()}
                    >
                      {hypeSummary}
                    </a>
                  )
                : <span className='hype-meta'>{hypeSummary}</span>
              : undefined}
            {hashtags.map(tag => {
              const href = hashtagHrefFor(tag)
              return href
                ? <Link key={tag} className='hashtag' href={href}>{tag}</Link>
                : <span key={tag} className='hashtag'>{tag}</span>
            })}
            {superTitle?.map(({ text, url }) => url && <OutLink key={text} className='hashtag' href={url}>{text}</OutLink>)}
          </div>
        )
        : undefined}
      {description || (onWatch && !expanded)
        ? (
          <div className={clamped ? 'snippet clamped' : 'snippet'} dir='auto' ref={snippetRef} onClick={open && clamped ? expand : undefined}>
            {runs && runs.length > 0
              ? <RichText className='text' runs={runs} videoId={videoId} />
              : <div className='text'>{description}</div>}
            {clamped ? <button type='button' className='more'>{onWatch ? 'Show more' : '...more'}</button> : undefined}
          </div>
        )
        : undefined}
      {description && expanded && open ? less : undefined}
      {full && videoId && chapters.length > 0
        ? (
          <section className='chapters' aria-label='Chapters'>
            <div className='chapters-head'>
              <h2 className='chapters-heading'>Chapters</h2>
              {onViewChapters
                ? (
                  <button
                    type='button'
                    className='view-all'
                    onClick={() => {
                      onViewChapters()
                      scrollTo({ top: 0 })
                    }}
                  >
                    View all
                  </button>
                )
                : undefined}
            </div>
            <ChapterCards
              videoId={videoId}
              chapters={chapters}
              current={currentChapter}
              onSeek={(seconds: number) => {
                seekTo(videoId, seconds)
                scrollTo({ top: 0 })
              }}
            />
          </section>
        )
        : undefined}
      {full && summary && summary.paragraphs.length > 0
        ? (
          <section className='video-summary' aria-label={summary.title}>
            <h2 className='chapters-heading'>{summary.title}</h2>
            {summary.subtitle ? <p className='summary-subtitle'>{summary.subtitle}</p> : undefined}
            {summary.paragraphs.map((paragraph, index) => (
              <p key={index} className='summary-paragraph'>{paragraph}</p>
            ))}
          </section>
        )
        : undefined}
      {full && howThisWasMade
        ? (
          <section className='how-this-was-made' aria-label={howThisWasMade.title}>
            <h2 className='chapters-heading'>{howThisWasMade.title}</h2>
            {howThisWasMade.header ? <div className='how-made-header'>{howThisWasMade.header}</div> : undefined}
            {howThisWasMade.bodyRuns.length > 0
              ? <RichText className='how-made-body' runs={howThisWasMade.bodyRuns} videoId={videoId} />
              : howThisWasMade.body ? <p className='how-made-body'>{howThisWasMade.body}</p> : undefined}
          </section>
        )
        : undefined}
      {full && music
        ? (
          <CoverShelf
            title='Music'
            label='songs'
            countText={music.countText}
            covers={music.songs.map(({ title, artist, album, thumbnail: cover, videoId: song }) => ({
              title, lines: [artist, album], thumbnail: cover, href: song && watchHrefFor(song),
            }))}
          >
            {music.channelId
              ? (
                <Link className='view-all pill music-channel' href={`/channel/${music.channelId}`}>
                  <Music2 size={24} strokeWidth={1.5} />
                  Music
                </Link>
              )
              : undefined}
          </CoverShelf>
        )
        : undefined}
      {full && shelves?.map(shelf => (
        <CoverShelf
          key={shelf.title}
          title={shelf.title}
          countText={shelf.subtitle}
          covers={shelf.cards.map(card => ({ title: card.title, lines: [card.subtitle], thumbnail: card.thumbnail, badge: card.duration, href: card.url }))}
        />
      ))}
      {full && onShowTranscript
        ? (
          <section className='transcript' aria-label='Transcript'>
            <h2 className='chapters-heading'>Transcript</h2>
            <button
              type='button'
              className='view-all show-transcript'
              onClick={() => {
                onShowTranscript()
                scrollTo({ top: 0 })
              }}
            >
              Show transcript
            </button>
          </section>
        )
        : undefined}
      {full && showChannel && channelCard
        ? (
          <section className='channel-card' aria-label='Channel' ref={cardRef}>
            {!repeatOwner && (
              <Link className='channel-head' href={`/channel/${channelCard.id}`}>
                <span className='channel-avatar'>{channelCard.avatar ? <Thumbnail src={channelCard.avatar} /> : undefined}</span>
                <span>
                  <span className='channel-name'>{channelCard.name}</span>
                  {channelCard.subscriberCountText ? <span className='channel-subs'>{channelCard.subscriberCountText}</span> : undefined}
                </span>
              </Link>
            )}
            <div className='channel-links'>
              <Rail label='links' count={channelCard.links.length}>
                {channelCard.videosUrl
                  ? <Link className='view-all pill' href={channelCard.videosUrl}><SquarePlay size={24} strokeWidth={1.5} />Videos</Link>
                  : undefined}
                {channelCard.aboutUrl
                  ? <Link className='view-all pill' href={channelCard.aboutUrl}><SquareUser size={24} strokeWidth={1.5} />About</Link>
                  : undefined}
                {channelCard.links.map(link => (
                  <OutLink key={link.url} className='view-all pill' href={link.url}>{link.title}</OutLink>
                ))}
              </Rail>
            </div>
            {channelCard.cards.length > 0
              ? <div className='info-cards'>{channelCard.cards.map((card, index) => <InfoCardRow key={index} card={card} />)}</div>
              : undefined}
          </section>
        )
        : undefined}
      {full && (details.length > 0 || moreDetails?.length)
        ? (
          <section className='video-details' aria-label='Video details'>
            <h2 className='chapters-heading'>Video details</h2>
            <dl className='details-list'>
              {details.map(detail => {
                const Icon = DETAIL_ICON[detail.key]
                return (
                  <div key={detail.key} className='detail-row'>
                    <dt className='detail-label'>
                      <Icon size={20} aria-hidden='true' />
                      <span>{detail.label}</span>
                    </dt>
                    <dd className='detail-value'>{detail.value}</dd>
                  </div>
                )
              })}
              {moreDetails?.map(({ label, runs: value }, index) => (
                <div key={index} className='detail-row'>
                  <dt className='detail-label'>{label}</dt>
                  <dd className='detail-value'><RichText runs={value} /></dd>
                </div>
              ))}
            </dl>
          </section>
        )
        : undefined}
      {expanded && !open ? less : undefined}
    </div>
  )
}

const InfoCardRow = ({ card }: { card: InfoCard }) => {
  const body = (
    <>
      <span className={card.channelId ? 'card-thumb round' : 'card-thumb'}>
        {card.thumbnail ? <Thumbnail src={card.thumbnail} /> : undefined}
        {card.duration ? <span className='card-duration'>{card.duration}</span> : undefined}
      </span>
      <span className='card-text'>
        <span className='card-title' dir='auto'>{card.title}</span>
        {card.subtitle
          ? <span className='card-subtitle'>{card.subtitle}{card.url ? <ArrowUpRight size={12} strokeWidth={2} aria-hidden='true' /> : undefined}</span>
          : undefined}
      </span>
    </>
  )
  if (card.url) return <OutLink className='info-card' href={card.url}>{body}</OutLink>
  return <Link className='info-card' href={card.videoId ? watchHrefFor(card.videoId) : `/channel/${card.channelId}`}>{body}</Link>
}

type Cover = {
  title: string
  lines: readonly (string | null | undefined)[]
  thumbnail?: string | null
  badge?: string | null
  href?: string | null
}

const CoverCard = ({ title, lines, thumbnail, badge, href }: Cover) => {
  const body = (
    <>
      <span className={badge ? 'song-thumb wide' : 'song-thumb'}>
        {thumbnail ? <Thumbnail src={thumbnail} /> : undefined}
        {badge ? <span className='card-duration'>{badge}</span> : undefined}
      </span>
      <span className='song-details'>
        <span className='song-title'>{title}</span>
        {lines.map((line, index) => line ? <span key={index} className='song-line'>{line}</span> : undefined)}
      </span>
    </>
  )
  return href
    ? <OutLink className='song' href={href}>{body}</OutLink>
    : <div className='song'>{body}</div>
}

const CoverShelf = ({ title, label = title, countText, covers, children }: {
  title: string
  label?: string
  countText?: string | null
  covers: readonly Cover[]
  children?: ComponentChildren
}) => (
  <section className='covers' aria-label={title}>
    <h2 className='chapters-heading'>{title}</h2>
    {countText ? <span className='music-count'>{countText}</span> : undefined}
    {covers.length === 1
      ? <div className='songs single'><CoverCard {...covers[0]!} /></div>
      : (
        <div className='songs'>
          <Rail label={label} count={covers.length}>
            {covers.map((cover, index) => <CoverCard key={`${index}:${cover.title}`} {...cover} />)}
          </Rail>
        </div>
      )}
    {children}
  </section>
)

export default DescriptionBox
