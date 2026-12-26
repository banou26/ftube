import type { TargetedPointerEvent } from 'preact'

import type { ChannelViewQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { useMediaQuery } from '../app'
import { formatDuration, formatMeta } from '../components/format'
import { linkifyRuns } from '../components/linkify'
import { MissedShelf, useMissedShelf } from '../components/missed-shelf'
import { PlaylistCard } from '../components/playlist-card'
import { PostCard } from '../components/post-card'
import { PreviewTriggerButton, usePreviewActivation } from '../components/preview-trigger'
import { Rail } from '../components/rail'
import { RichText } from '../components/rich-text'
import { MusicNote } from '../components/row-marks'
import { ShortsShelf } from '../components/shorts-shelf'
import { ShortsTile } from '../components/shorts-tile'
import { Play } from '../components/symbols'
import { Thumbnail } from '../components/thumbnail'
import { VideoCard, watchHrefFor } from '../components/video-card'
import { cardState } from '../player/card-params'
import { HoverPreview } from '../player/hover-preview'
import { usePrefetchOnIntent } from '../player/prefetch'
import { queueMode } from '../player/up-next'
import { useSetting } from '../settings'
import { ChannelTile } from './channel-featured'
import { isRichRow } from './channel-rows'

type Home = NonNullable<ChannelViewQuery['channel']['home']>
type Featured = NonNullable<Home['featured']>
type Shelf = Home['shelves'][number]

const style = css`
  > * {
    padding: 2.4rem 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  > :first-of-type {
    padding-top: 0;
  }

  > :last-child {
    border-bottom: none;
  }

  .featured {
    display: flex;
    gap: 2.4rem;
  }

  .featured-thumb-wrap {
    position: relative;
    flex: none;
    width: 42.4rem;
    max-width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    overflow: hidden;
    background: var(--bg-elevated);
  }

  .featured-thumb {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
  }

  .featured-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .featured-thumb .badge {
    position: absolute;
    right: 0.6rem;
    bottom: 0.6rem;
    display: flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.1rem 0.4rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .featured-thumb .badge.live {
    background: var(--live);
    text-transform: uppercase;
  }

  .featured-text {
    min-width: 0;
    max-width: 40rem;
  }

  .featured-title {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    color: var(--text-primary);
  }

  .featured-meta {
    margin-top: 0.8rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  /* Cut by height rather than -webkit-line-clamp so a blank paragraph line at
     the cut never draws an orphaned ellipsis on its own empty line. */
  .featured-description {
    margin: 1.6rem 0 0;
    max-height: 12rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-primary);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    overflow: hidden;
  }

  .featured-more {
    display: inline-block;
    margin-top: 1.2rem;
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
    text-transform: uppercase;
    color: var(--text-secondary);
    transition: color 0.15s ease;
  }

  .featured-more:hover {
    color: var(--text-primary);
  }

  /* youtube.com's: a 246px picture, and texts that end at 862px (measured 2026-12-25) */
  .lead {
    --feed-list-thumb-width: 24.6rem;
    --feed-list-max-width: 86.2rem;
    --feed-title-size: 1.6rem;
  }

  .shelf-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 2.4rem;
  }

  /* youtube.com's 40px button, whose margins keep the head as high as the title, and its icon under the title where the
     line is too short for both */
  .play-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    height: 4rem;
    margin: -0.6rem 0 -0.6rem -1.6rem;
    padding: 0 1.6rem;
    border-radius: 2rem;
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .play-row:hover {
    background: var(--bg-hover);
  }

  .shelf-title {
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .shelf-subtitle {
    margin: 0.4rem 0 0;
    max-width: 64rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* youtube.com's row cards are 214px with their gap, the same step the
     channel column widens by, so a row always ends on a whole card. The arrow
     sits on the middle of the thumbnail. */
  .shelf-rail {
    --rail-arrow-top: 3.8rem;
    margin-top: 1.6rem;
  }

  .shelf-card {
    width: 20.6rem;
  }

  /* Every picture of a row with videos and Shorts is 198px high on youtube.com, however wide the window is (measured
     2026-12-25). A wide one still fits the narrowest phone here. */
  .mixed {
    --picture-height: min(19.8rem, calc((100vw - 3.6rem) * 9 / 16));
    --rail-arrow-top: calc(var(--picture-height) / 2 - 2rem);
  }

  .mixed .shelf-card {
    width: calc(var(--picture-height) * 16 / 9);
  }

  .mixed .shelf-card.tall {
    width: calc(var(--picture-height) * 2 / 3);
  }

  /* A channel's own posts row on youtube.com: 436 by 210px elevated cards on a
     444px step. Card internals live on PostCard variant='shelf'. */
  .post-shelf {
    --rail-arrow-top: 8.5rem;
    margin-top: 1.6rem;
  }

  /* youtube.com's box art is 210 by 290px on a 214px step */
  .game-tile {
    display: flex;
    flex-direction: column;
    width: 20.6rem;
    color: var(--text-primary);
  }

  .game-tile .box-art {
    width: 100%;
    aspect-ratio: 210 / 290;
    border-radius: 0.8rem;
    object-fit: cover;
    background: var(--bg-elevated);
  }

  .game-tile .name {
    margin-top: 0.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
  }

  .game-tile .viewers {
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  /* A topic channel's rows on youtube.com: home-feed cards, three across at
     the 1070px column (four for playlists), one row until Show more. Measured
     on youtube.com's Live, News, Sports and Music, 2026-11-10. */
  .rich-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(31rem, 100%), 1fr));
    column-gap: 1.6rem;
    row-gap: 2.4rem;
    margin-top: 1.6rem;
  }

  .rich-grid.playlists {
    grid-template-columns: repeat(auto-fill, minmax(min(23rem, 100%), 1fr));
  }

  .rich-grid .post-text {
    display: -webkit-box;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .rich-grid .post-footer { flex-wrap: wrap; }

  .show-more {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.6rem;
    margin: 2.4rem auto 0;
    padding: 0 1.6rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .show-more:hover {
    background: var(--bg-hover);
  }

  @media (max-width: 768px) {
    .featured {
      flex-direction: column;
    }
  }
`

const ShelfHeading = ({ shelf }: { shelf: Shelf }) => (
  <>
    <div className='shelf-head'>
      <h2 className='shelf-title'>{shelf.url ? <Link href={shelf.url}>{shelf.title}</Link> : shelf.title}</h2>
      {shelf.playAllUrl
        ? (
          <Link
            className='play-row'
            href={shelf.playAllUrl}
            aria-label={`Play all in ${shelf.title}`}
            onClick={() => { queueMode.shuffle = false }}
          >
            <Play size={24} filled />
            Play all
          </Link>
        )
        : undefined}
    </div>
    {shelf.subtitle ? <p className='shelf-subtitle'>{shelf.subtitle}</p> : undefined}
  </>
)

/** A row, and the name of the channel whose page it is on: a playlist says whose it is where it is somebody else's. */
type RowProps = { shelf: Shelf, name?: string, interactive?: boolean }

const RichShelfRow = ({ shelf, name, interactive = false }: RowProps) => {
  const gridRef = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState<number>()
  const [expanded, setExpanded] = useState(false)
  // the grid's own track count, so the first row is whole at any width
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => setColumns(getComputedStyle(grid).gridTemplateColumns.split(' ').length)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [])
  const cards = [
    ...shelf.videos.map(video => <VideoCard key={video.id} video={video} variant={shelf.uploads ? 'channel' : undefined} wideShorts />),
    ...shelf.playlists.map(playlist => (
      <PlaylistCard
        key={playlist.id}
        id={playlist.id}
        title={playlist.title}
        channelName={playlist.maker === name ? undefined : playlist.maker}
        thumbnail={playlist.thumbnail}
        videoCountText={playlist.videoCountText}
        updatedText={playlist.updatedText}
        pageLabel={playlist.pageLabel}
        mixVideoId={playlist.mixVideoId}
        mixNames={playlist.mixNames}
      />
    )),
    ...shelf.posts.map(post => (
      <PostCard key={post.id} post={post} readMore={false} showCommentLink showShare interactive={interactive} />
    )),
  ]
  const more = columns !== undefined && cards.length > columns
  return (
    <section aria-label={shelf.title}>
      <ShelfHeading shelf={shelf} />
      <div ref={gridRef} className={shelf.videos.length + shelf.posts.length > 0 ? 'rich-grid' : 'rich-grid playlists'}>
        {more && !expanded ? cards.slice(0, columns) : cards}
      </div>
      {more
        ? (
          <button type='button' className='show-more' aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : 'Show more'}
            {expanded ? <ChevronUp size={20} strokeWidth={1.5} /> : <ChevronDown size={20} strokeWidth={1.5} />}
          </button>
        )
        : undefined}
    </section>
  )
}

const LeadRow = ({ shelf }: { shelf: Shelf }) => {
  // m.youtube.com has the picture as wide as the phone, with the text under it
  const compact = useMediaQuery('(max-width: 600px)')
  return (
    <section className='lead' aria-label={shelf.title}>
      {shelf.videos.map(video => (
        <VideoCard key={video.id} video={video} variant='shelf' layout={compact ? 'grid' : 'list'} showDescription />
      ))}
    </section>
  )
}

const ShelfRow = ({ shelf, name, interactive = false }: RowProps) => {
  if (shelf.lead) return <LeadRow shelf={shelf} />
  if (shelf.shorts.length > 0 && shelf.videos.length + shelf.playlists.length + shelf.channels.length + shelf.games.length + shelf.posts.length === 0) {
    return <ShortsShelf shorts={shelf.shorts} title={shelf.title} />
  }
  if (isRichRow(shelf)) return <RichShelfRow shelf={shelf} name={name} interactive={interactive} />
  const count = shelf.videos.length + shelf.playlists.length + shelf.channels.length + shelf.games.length + shelf.posts.length
  const shorts = new Map(shelf.shorts.map(short => [short.id, short]))
  return (
    <section aria-label={shelf.title}>
      <ShelfHeading shelf={shelf} />
      <div className={shelf.posts.length > 0 ? 'shelf-rail post-shelf' : shorts.size > 0 ? 'shelf-rail mixed' : 'shelf-rail'}>
        <Rail label={shelf.title} count={count}>
          {shelf.videos.map(video => {
            const short = shorts.get(video.id)
            return (
              <div className={short ? 'shelf-card tall' : 'shelf-card'} key={video.id}>
                {short ? <ShortsTile short={short} /> : <VideoCard video={video} variant={shelf.uploads ? 'channel' : 'shelf'} wideShorts />}
              </div>
            )
          })}
          {shelf.playlists.map(playlist => (
            <div className='shelf-card' key={playlist.id}>
              <PlaylistCard
                id={playlist.id}
                title={playlist.title}
                channelName={playlist.maker === name ? undefined : playlist.maker}
                thumbnail={playlist.thumbnail}
                videoCountText={playlist.videoCountText}
                updatedText={playlist.updatedText}
                pageLabel={playlist.pageLabel}
                mixVideoId={playlist.mixVideoId}
                mixNames={playlist.mixNames}
              />
            </div>
          ))}
          {shelf.channels.map(channel => <ChannelTile channel={channel} key={channel.id} />)}
          {shelf.games.map(game => (
            <Link className='game-tile' href={`/channel/${game.id}`} key={game.id}>
              {game.boxArt
                ? <img className='box-art' loading='lazy' src={game.boxArt} alt='' />
                : <span className='box-art' aria-hidden='true' />}
              <span className='name'>{game.title}</span>
              {game.viewersText ? <span className='viewers'>{game.viewersText}</span> : undefined}
            </Link>
          ))}
          {shelf.posts.map(post => (
            <PostCard key={post.id} post={post} variant='shelf' readMore={false} showCommentLink interactive={interactive} />
          ))}
        </Rail>
      </div>
    </section>
  )
}

const FeaturedVideo = ({ featured }: { featured: Featured }) => {
  const watchHref = watchHrefFor(featured.id)
  const meta = formatMeta(featured.viewCount, featured.publishedText)
  const duration = formatDuration(featured.durationSeconds)
  const hoverPreview = useSetting('hoverPreview')
  const [hovered, setHovered] = useState(false)
  const canPreview = featured.isUpcoming !== true
  const playerParams = canPreview ? featured.inlinePlayerParams ?? undefined : undefined
  const prefetch = usePrefetchOnIntent(featured.id, playerParams)
  const willHoverPreview = canPreview && hoverPreview
  const preview = usePreviewActivation({ canPreview, hovered, hoverEnabled: hoverPreview })
  const state = cardState(playerParams)
  // its runs and not its `description`: a row below that has the same video asks for that, gets none, and the cache keeps one
  // copy of a video
  const descriptionRuns = linkifyRuns('', featured.descriptionRuns)
  return (
    <section className='featured' aria-label='Featured video'>
      <div
        className='featured-thumb-wrap'
        {...preview.containerProps}
        onPointerEnter={(event: TargetedPointerEvent<HTMLDivElement>) => {
          if (!willHoverPreview) prefetch.onPointerEnter()
          if (event.pointerType === 'mouse') setHovered(true)
        }}
        onPointerLeave={() => {
          if (!willHoverPreview) prefetch.onPointerLeave()
          setHovered(false)
        }}
        onPointerDown={prefetch.onPointerDown}
      >
        <Link href={watchHref} state={state} className='featured-thumb' tabIndex={-1} aria-hidden='true'>
          {featured.thumbnail
            ? <Thumbnail src={featured.thumbnail} srcSet={featured.thumbnailSrcset} sizes='(max-width: 768px) 100vw, 42.4rem' />
            : undefined}
          {featured.isLive
            ? <span className='badge live'>LIVE</span>
            : duration
            ? <span className='badge'>{featured.isMusic ? <MusicNote /> : undefined}{duration}</span>
            : undefined}
        </Link>
        {canPreview
          ? (
            <PreviewTriggerButton
              title={featured.title}
              active={preview.keyboardActive}
              onToggle={preview.toggleKeyboard}
              buttonRef={preview.triggerRef}
            />
          )
          : undefined}
        {preview.active
          ? <HoverPreview videoId={featured.id} href={watchHref} thumbnail={featured.thumbnail} playerParams={playerParams} immediate={preview.keyboardActive} />
          : undefined}
      </div>
      <div className='featured-text'>
        <h2 className='featured-title' dir='auto'>
          <Link
            href={watchHref}
            state={state}
            onPointerEnter={willHoverPreview ? undefined : prefetch.onPointerEnter}
            onPointerLeave={willHoverPreview ? undefined : prefetch.onPointerLeave}
            onPointerDown={prefetch.onPointerDown}
          >
            {featured.title}
          </Link>
        </h2>
        {meta ? <div className='featured-meta'>{meta}</div> : undefined}
        {descriptionRuns.length > 0
          ? (
            <>
              <p className='featured-description' dir='auto'>
                <RichText runs={descriptionRuns} />
              </p>
              <Link
                href={watchHref}
                state={state}
                className='featured-more'
                onPointerEnter={willHoverPreview ? undefined : prefetch.onPointerEnter}
                onPointerLeave={willHoverPreview ? undefined : prefetch.onPointerLeave}
                onPointerDown={prefetch.onPointerDown}
              >
                READ MORE
              </Link>
            </>
          )
          : undefined}
      </div>
    </section>
  )
}

type ChannelVisit = {
  channel: ChannelViewQuery['channel']['channel']
  viewer: string
  previousVisit?: number
}

const ChannelRows = ({ home, name, interactive, visit }: { home: Home, name?: string, interactive: boolean, visit: ChannelVisit }) => {
  const row = useMissedShelf({
    kind: 'channel',
    channel: visit.channel,
    previousVisit: visit.previousVisit,
    featuredId: home.featured?.id,
    shelves: home.shelves,
  })
  const videos = new Set<string>()
  const posts = new Set<string>()
  for (const item of row.items) {
    if (item.kind === 'video') videos.add(item.video.id)
    else posts.add(item.post.id)
  }
  return (
    <>
      <MissedShelf surface='channel' interactive={interactive} {...row} />
      {home.shelves.map((shelf, index) => {
        const remaining = {
          ...shelf,
          videos: shelf.videos.filter(video => !videos.has(video.id)),
          posts: shelf.posts.filter(post => !posts.has(post.id)),
        }
        if (!remaining.videos.length && !remaining.posts.length && !shelf.shorts.length && !shelf.channels.length
          && !shelf.games.length && !shelf.playlists.length) return null
        return <ShelfRow key={`${index}:${shelf.title}`} shelf={remaining} name={name} interactive={interactive} />
      })}
    </>
  )
}

export const ChannelHome = (
  { home, name, interactive = false, visit }: { home: Home, name?: string, interactive?: boolean, visit?: ChannelVisit },
) => (
  <div css={style}>
    {home.featured ? <FeaturedVideo featured={home.featured} /> : undefined}
    {visit
      ? <ChannelRows key={`${visit.viewer}/${visit.channel.id}`} home={home} name={name} interactive={interactive} visit={visit} />
      : home.shelves.map((shelf, index) => <ShelfRow key={`${index}:${shelf.title}`} shelf={shelf} name={name} interactive={interactive} />)}
  </div>
)

export default ChannelHome
