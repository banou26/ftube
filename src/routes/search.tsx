import type { FilterableVideo } from '../feeds/filter'
import type { SearchResultsQuery, SearchVideoFragment } from '../generated/graphql'
import type { TargetedPointerEvent } from 'preact'

import { css } from '@emotion/react'
import { ChevronDown, ListVideo } from 'lucide-react'
import { useId, useRef, useState } from 'preact/hooks'
import { createRequest, useQuery } from 'urql'
import { Link, useSearch } from 'wouter'

import { useDocumentTitle } from '../app'
import { AvatarStack, BylineNames, CollaboratorsButton } from '../components/byline'
import { CardCover, covered } from '../components/card-cover'
import { ChapterStrip } from '../components/chapters'
import { CreatorLink } from '../components/creator-link'
import { DataFailure } from '../components/data-failure'
import { formatDuration, formatMeta, rowByline } from '../components/format'
import { GroupsButton } from '../components/groups-button'
import { playlistHrefFor } from '../components/playlist'
import { PreviewTriggerButton, usePreviewActivation } from '../components/preview-trigger'
import { Rail } from '../components/rail'
import { MusicNote, ShortsMark } from '../components/row-marks'
import { SearchCard } from '../components/search-card'
import { readSavedSearchFilters, searchCorrectionHref, searchFilters, searchParams, searchQueryHref } from '../components/search-filters'
import { SearchHelp } from '../components/search-help'
import { dateOperators, durationCheck } from '../components/search-ranges'
import { SearchTools } from '../components/search-tools'
import { ShortsShelf } from '../components/shorts-shelf'
import SubscribeButton from '../components/subscribe-button'
import { Thumbnail } from '../components/thumbnail'
import { TopicCard } from '../components/topic-card'
import { VerifiedBadge } from '../components/verified-badge'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { VideoCard, VideoCardMenu, watchHrefFor } from '../components/video-card'
import { EMPTY_PAGES_LIMIT, isWatchedVideo } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { cardState } from '../player/card-params'
import { useDeArrow } from '../player/dearrow'
import { HoverPreview } from '../player/hover-preview'
import { shortsHrefFor } from '../player/links'
import { usePrefetchOnIntent } from '../player/prefetch'
import { useSetting } from '../settings'
import { withPage } from './feed-pages'
import { hasWatchedResult, visibleSearchRows } from './search-results'

type ResultsPage = SearchResultsQuery['search']
type SearchRow = ResultsPage['results'][number]

const SEARCH_RESULTS_QUERY = gql(`
  query SearchResults($query: String!, $filters: SearchFilters, $cursor: String) {
    search(query: $query, filters: $filters, cursor: $cursor) {
      results {
        __typename
        ...SearchVideo
        ... on Channel {
          id
          name
          avatar
          handle
          subscriberCountText
          videoCountText
          description
          isSubscribed
          notificationLevel
          isVerified
          isVerifiedArtist
        }
        ... on Playlist {
          id
          title
          thumbnail
          videoCountText
          channel { id name avatar isVerified isVerifiedArtist }
          pageLabel
          mixVideoId
          mixNames
        }
        ... on SearchCard {
          # aliased: the same selection holds a Video's nullable channel, and one field name cannot be both
          cardChannel: channel {
            id
            name
            avatar
            handle
            subscriberCountText
            videoCountText
            description
            isSubscribed
            notificationLevel
            isVerified
            isVerifiedArtist
          }
          mix { id title thumbnail videoId }
          videos { ...SearchVideo }
        }
        ... on SearchShelf {
          title
          subtitle
          horizontal
          collapsedCount
          videos { ...SearchVideo }
          shorts { id title inlinePlayerParams thumbnail animatedThumbnail viewCount publishedText badges shortsSequence durationSeconds isLive isUpcoming progressPercent }
        }
      }
      help {
        title
        body
        links { kind label url }
        details
        notice
        showLabel
      }
      topic {
        title
        subtitle
        channelId
        playlistId
        cover
        playLabel
        avatar
        isChannel
        isVerified
        isVerifiedArtist
        hero { id title thumbnail subtitle }
        videos { id title thumbnail durationSeconds subtitle scheduledAt channel { id name } byline }
      }
      refinements
      correction {
        kind
        label
        correctedQuery
        originalLabel
        originalQuery
      }
      emptyNotice {
        title
        body
      }
      cursor
      unwatchedChip
    }
  }

  fragment SearchVideo on Video {
    id
    title
    inlinePlayerParams
    description
    descriptionSnippet
    snippetRuns { text bold }
    thumbnail
    thumbnailSrcset
    durationSeconds
    isMusic
    viewCount
    publishedText
    isLive
    isUpcoming
    isShort
    progressPercent
    badges
    verticalPoster
    channel { id name avatar isVerified isVerifiedArtist }
    chapters { title startSeconds thumbnail }
    chaptersTitle
    matchingChapter { title startSeconds thumbnail }
    byline { text isVerified isVerifiedArtist }
    collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
  }
`)

const style = css`
  /* youtube.com caps the results, or them with the topic card's column, at 1280px in the middle of the page: measured signed out on
     2026-11-10 and 2026-12-26 */
  max-width: 131.2rem;
  margin: 0 auto;
  padding: 2.4rem 1.6rem;
  /* youtube.com's More arrow hangs 16px past a carousel, so it stays inside
     the 16px gutter: measured from 800 to 1600px on 2026-11-10. */
  --rail-arrow-right: -1.6rem;

  .columns {
    display: flex;
    align-items: flex-start;
    gap: 4rem;
  }

  .columns > .results {
    flex: 1;
    min-width: 0;
  }

  .topic {
    flex: none;
    width: 38.5rem;
    margin-top: 1.6rem;
  }

  /* youtube.com drops the right column below 1091px rather than moving it
     into the results: measured signed out on 2026-11-10. */
  @media (max-width: 1090px) {
    .topic {
      display: none;
    }
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .status {
    color: var(--text-secondary);
  }

  .search-correction {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.8rem 0 0.4rem;
    font-size: 1.5rem;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  .search-correction .correction-line {
    margin: 0;
  }

  .search-correction .correction-line.secondary {
    font-size: 1.3rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .search-correction a {
    color: var(--accent);
    text-decoration: none;
  }

  .search-correction a.correction-primary {
    font-weight: 500;
    font-style: italic;
  }

  .search-correction a:hover,
  .search-correction a:focus-visible {
    text-decoration: underline;
  }

  .empty-notice {
    padding: 4.8rem 1.6rem;
    text-align: center;
  }

  .empty-notice .empty-title {
    margin: 0;
    font-size: 1.8rem;
    font-weight: 500;
    line-height: 2.6rem;
    color: var(--text-primary);
  }

  .empty-notice .empty-body {
    margin: 0.8rem 0 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .refinements {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
    padding: 1.6rem 0;
  }

  .refinement {
    display: inline-flex;
    align-items: center;
    min-height: 3.2rem;
    max-width: 100%;
    padding: 0.4rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 1.6rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.3rem;
    text-align: left;
    text-decoration: none;
    overflow-wrap: anywhere;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .refinement:hover {
    background: var(--bg-hover);
  }

  .results {
    display: flex;
    flex-direction: column;
    gap: 1.6rem;
    padding-top: 1.6rem;
  }

  .results > * {
    min-width: 0;
    max-width: 100%;
  }

  /* youtube.com's row: the thumbnail takes half the row, up to 500px. */
  .result {
    display: grid;
    grid-template-columns: minmax(24rem, min(50rem, 50%)) minmax(0, 1fr);
    gap: 1.6rem;
  }

  .result > * {
    min-width: 0;
  }

  .result .thumb-wrap,
  .result-placeholder .thumb {
    position: relative;
    display: block;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .result .thumb-wrap > .thumb {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
  }

  .result .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* a film's poster, whole, in the middle of the place of a still */
  .result .thumb-wrap.poster {
    background: none;
  }

  .result .thumb-wrap.poster > .thumb {
    width: auto;
    aspect-ratio: 279 / 402;
    margin: 0 auto;
    border-radius: 1.2rem;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .result .badge {
    position: absolute;
    right: 0.8rem;
    bottom: 0.8rem;
    display: flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.2rem 0.4rem;
    border-radius: 0.4rem;
    background: rgba(0, 0, 0, 0.8);
    color: #fff;
    font-size: 1.2rem;
    font-weight: 500;
  }

  .result .badge.live {
    background: var(--theme-color, var(--live));
  }

  .result .info {
    ${covered}
  }

  .result .title-row {
    display: flex;
    align-items: flex-start;
    gap: 0.8rem;
  }

  .result .title {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 1.8rem;
    font-weight: 400;
    line-height: 2.6rem;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .result .title:dir(rtl) {
    flex: 0 1 auto;
    margin-right: auto;
  }

  .result [data-inline-actions] { margin-top: -0.7rem; }

  .result .more {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 4rem;
    height: 4rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .result .more:hover {
    background: var(--bg-hover);
  }

  .shelf-heading {
    margin: 0.8rem 0 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  /* youtube.com's carousel of video cards inside the results, measured signed
     out at 1280 and 412px on 2026-11-10: 44px from the row above to its title,
     cards 360px wide on a 364px step, 40px from them to the row below. */
  .carousel-shelf {
    min-width: 0;
    max-width: 100%;
    padding: 2.8rem 0 2.4rem;
  }

  .carousel-shelf .shelf-heading {
    margin: 0;
  }

  .shelf-subtitle {
    margin: 0.4rem 0 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .carousel-rail {
    --rail-gap: 0.4rem;
    --rail-arrow-top: 8.1rem;
    min-width: 0;
    max-width: 100%;
    margin-top: 2.4rem;
  }

  .carousel-card {
    width: min(36rem, 100%);
  }

  @media (max-width: 599px) {
    .carousel-shelf .shelf-heading {
      font-size: 1.8rem;
      line-height: 2.6rem;
    }
  }

  .shelf-more-row {
    display: flex;
    align-items: center;
    gap: 1.6rem;
    margin-top: 0.4rem;
  }

  .shelf-more-row::before,
  .shelf-more-row::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--border-subtle);
  }

  .shelf-more {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .shelf-more:hover {
    background: var(--bg-hover);
  }

  .result .meta {
    margin-top: 0.4rem;
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.8rem;
  }

  .chip {
    max-width: 100%;
    padding: 0.2rem 0.6rem;
    border-radius: 0.4rem;
    background: var(--bg-chip);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.6rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .channel {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    max-width: 100%;
    min-width: 0;
    margin-top: 1.2rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .channel > span:not(.avatar),
  .channel .names {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .result .avatar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
    font-size: 1.1rem;
  }

  .result .avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .description {
    margin: 1.2rem 0 0;
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .description b {
    font-weight: 500;
  }

  /* A channel row is centred on its own axis rather than sharing the video
     grid's top alignment, with Subscribe on the right, which is what youtube.com
     does and what keeps a row with almost no metadata from looking unbalanced. */
  .result.channel-row {
    align-items: center;
  }

  /* the buttons go under a text that would be too narrow beside them */
  .channel-body {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.2rem 1.6rem;
  }

  .channel-body > :first-child {
    flex: 1 1 24rem;
    min-width: 0;
  }

  .channel-avatar {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 13.6rem;
    height: 13.6rem;
    margin: 0 auto;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 4rem;
  }

  .channel-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .result .channel-name {
    margin: 0;
    font-size: 1.8rem;
    font-weight: 400;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .channel-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .playlist-stack {
    position: relative;
    padding-top: 0.6rem;
  }

  .playlist-stack::before {
    content: '';
    position: absolute;
    top: 0;
    left: 1.2rem;
    right: 1.2rem;
    height: 1.4rem;
    border-radius: 0.8rem 0.8rem 0 0;
    background: var(--bg-chip-hover);
    opacity: 0.55;
  }

  .playlist-thumb {
    position: relative;
    display: block;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .playlist-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .playlist-count {
    position: absolute;
    right: 0.8rem;
    bottom: 0.8rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.2rem 0.6rem;
    border-radius: 0.4rem;
    background: var(--bg-badge);
    color: var(--text-on-media);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .playlist-link {
    display: inline-block;
    margin-top: 1.2rem;
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .playlist-link:hover {
    color: var(--text-primary);
  }

  /* A row's own shape with nothing in it, drawn while the first page is on its way. */
  .result-placeholder {
    animation: search-placeholder-pulse 1.6s ease-in-out infinite;
  }

  .result-placeholder .bar {
    display: block;
    height: 1.6rem;
    border-radius: 0.4rem;
    background: var(--bg-chip);
  }

  .result-placeholder .bar-title {
    width: 90%;
    height: 2rem;
    margin-top: 0.3rem;
  }

  .result-placeholder .bar-meta {
    width: 40%;
    margin-top: 0.8rem;
  }

  .result-placeholder .bar-channel {
    width: 12rem;
  }

  .result-placeholder .bar-description {
    width: 70%;
    margin-top: 1.2rem;
  }

  @keyframes search-placeholder-pulse {
    0%,
    100% {
      opacity: 1;
    }

    50% {
      opacity: 0.55;
    }
  }

  @media (max-width: 900px) {
    .result {
      grid-template-columns: minmax(0, 1fr);
    }

    .result .thumb-wrap,
    .result-placeholder .thumb {
      max-width: none;
      min-width: 0;
    }
  }

  .search-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 29rem), 1fr));
    gap: 3.2rem 1.6rem;
  }

  .search-grid > :not(.result) { grid-column: 1 / -1; }

  .search-grid > .result {
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
  }

  .search-grid > .result .thumb-wrap,
  .search-grid > .result-placeholder .thumb {
    min-width: 0;
    max-width: none;
  }

  .search-grid > .result .title {
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2.2rem;
  }

  .more-results {
    display: block;
    margin: 2.4rem auto;
    padding: 0.8rem 1.6rem;
    border: 1px solid var(--border);
    border-radius: 2rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    cursor: pointer;
  }
`

// a video and a channel can hold the same id string, so the key carries the member as well or one evicts the other from the deduped feed
const rowKey = (row: SearchRow) => {
  if (row.__typename === 'SearchCard') return `card:${row.cardChannel.id}`
  // two shelves can share a title ("Shorts"), never a first item
  if (row.__typename === 'SearchShelf') return `shelf:${row.title}:${(row.videos[0] ?? row.shorts[0])?.id}`
  return row.__typename === 'Channel' ? `channel:${row.id}` : `${row.__typename}:${row.id}`
}

type ShelfResult = Extract<SearchRow, { __typename: 'SearchShelf' }>

const PLACEHOLDER_ROWS = 6

const ResultPlaceholder = () => (
  <div className='result result-placeholder' aria-hidden='true'>
    <div className='thumb' />
    <div>
      <div className='bar bar-title' />
      <div className='bar bar-meta' />
      <div className='channel'>
        <span className='avatar' />
        <span className='bar bar-channel' />
      </div>
      <div className='bar bar-description' />
    </div>
  </div>
)

const VideoRow = ({ row, showDuration = true }: { row: SearchVideoFragment, showDuration?: boolean }) => {
  const articleRef = useRef<HTMLElement>(null)
  const titleId = useId()
  const hoverPreview = useSetting('hoverPreview')
  // youtube.com previews no film either
  const canPreview = row.isUpcoming !== true && row.verticalPoster !== true
  const playerParams = canPreview ? row.inlinePlayerParams ?? undefined : undefined
  const willHoverPreview = canPreview && hoverPreview
  const prefetch = usePrefetchOnIntent(row.id, playerParams)
  const [hovered, setHovered] = useState(false)
  const preview = usePreviewActivation({ canPreview, hovered, hoverEnabled: hoverPreview })
  const deArrow = useDeArrow(row.id, {
    title: row.title,
    thumbnail: row.thumbnail,
    containerRef: articleRef,
    allowThumbnail: row.isLive !== true && row.isUpcoming !== true,
  })
  const isShort = row.isShort === true
  const watchHref = isShort ? shortsHrefFor(row.id) : watchHrefFor(row.id, { t: row.matchingChapter?.startSeconds })
  const duration = showDuration ? formatDuration(row.durationSeconds) : undefined
  const meta = formatMeta(row.viewCount, row.publishedText)
  const snippet = row.snippetRuns?.map((run, index) => run.bold ? <b key={index}>{run.text}</b> : run.text)
    ?? row.descriptionSnippet
    ?? row.description
  const state = isShort ? undefined : cardState(playerParams)
  return (
    <article
      ref={articleRef}
      className='result'
      data-kb-card='true'
      data-kb-card-key={`video:${row.id}`}
      aria-labelledby={titleId}
      onPointerEnter={(event: TargetedPointerEvent<HTMLElement>) => {
        if (!willHoverPreview) prefetch.onPointerEnter()
        if (event.pointerType === 'mouse') setHovered(true)
      }}
      onPointerLeave={() => {
        if (!willHoverPreview) prefetch.onPointerLeave()
        setHovered(false)
      }}
      onPointerDown={prefetch.onPointerDown}
    >
      <div className={row.verticalPoster ? 'thumb-wrap poster' : 'thumb-wrap'} {...preview.containerProps}>
        <Link href={watchHref} state={state} className='thumb' tabIndex={-1} aria-hidden='true'>
          {deArrow.thumbnail
            ? (
              <Thumbnail
                src={deArrow.thumbnail}
                srcSet={deArrow.isDeArrowThumbnail ? undefined : row.thumbnailSrcset}
                fallbackSrc={deArrow.isDeArrowThumbnail ? row.thumbnail : undefined}
                fallbackSrcSet={deArrow.isDeArrowThumbnail ? row.thumbnailSrcset : undefined}
                sizes='50rem'
              />
            )
            : undefined}
          {row.isLive
            ? <span className='badge live'>LIVE</span>
            : row.isUpcoming ? <span className='badge'>Upcoming</span>
            : isShort ? <span className='badge'><ShortsMark /></span>
            : duration ? <span className='badge'>{row.isMusic ? <MusicNote /> : undefined}{duration}</span> : undefined}
        </Link>
        {canPreview
          ? (
            <PreviewTriggerButton
              title={deArrow.title}
              active={preview.keyboardActive}
              onToggle={preview.toggleKeyboard}
              buttonRef={preview.triggerRef}
            />
          )
          : undefined}
        {preview.active
          ? <HoverPreview videoId={row.id} href={watchHref} thumbnail={row.thumbnail} playerParams={playerParams} carryTime={!isShort} immediate={preview.keyboardActive} />
          : undefined}
      </div>
      <div className='info'>
        <CardCover href={watchHref} state={state} />
        <div className='title-row'>
          <h2 className='title' dir='auto'>
            <Link id={titleId} href={watchHref} state={state} data-kb-card-primary='true'>{deArrow.title}</Link>
          </h2>
          <VideoCardMenu
            deArrow={deArrow}
            inlineActions
            videoId={row.id}
            title={row.title}
            thumbnail={row.thumbnail}
            durationSeconds={row.durationSeconds}
            channel={row.channel}
            live={Boolean(row.isLive || row.isUpcoming)}
            short={isShort}
            iconSize={24}
          />
        </div>
        {meta ? <div className='meta'>{meta}</div> : undefined}
        {/* youtube.com opens the choice of a collaboration's channels from its avatars, and the video from its names */}
        {rowByline(row) === 'names'
          ? (
            <div className='channel'>
              {row.collaborators?.length
                ? (
                  <>
                    <CollaboratorsButton channels={row.collaborators} className='avatars' label='Collaboration channels'>
                      <AvatarStack channels={row.collaborators} />
                    </CollaboratorsButton>
                    <Link href={watchHref} state={state} className='names' tabIndex={-1}><BylineNames parts={row.byline} badgeSize={12} /></Link>
                  </>
                )
                : <span className='names'><BylineNames parts={row.byline} badgeSize={12} /></span>}
            </div>
          )
          : row.channel
          ? (
            <CreatorLink channel={row.channel} className='channel'>
              <span className={row.channel.avatar ? 'avatar' : 'avatar fallback'}>
                {row.channel.avatar
                  ? <Thumbnail src={row.channel.avatar} />
                  : row.channel.name.slice(0, 1).toUpperCase()}
              </span>
              <span>{row.channel.name}<VerifiedBadge channel={row.channel} size={12} /></span>
            </CreatorLink>
          )
          : undefined}
        {snippet ? <p className='description' dir='auto'>{snippet}</p> : undefined}
        {row.badges.length > 0
          ? (
            <div className='chips'>
              {row.badges.map(badge => <span className='chip' key={badge}>{badge}</span>)}
            </div>
          )
          : undefined}
        {row.chapters?.length
          ? <ChapterStrip videoId={row.id} chapters={row.chapters} matching={row.matchingChapter} title={row.chaptersTitle} playerParams={playerParams} />
          : undefined}
      </div>
    </article>
  )
}

const ResultShelf = ({ shelf, showDuration }: { shelf: ShelfResult, showDuration: boolean }) => {
  const [expanded, setExpanded] = useState(false)
  if (shelf.shorts.length > 0) return <ShortsShelf shorts={shelf.shorts} title={shelf.title} />
  if (shelf.horizontal) {
    return (
      <section className='carousel-shelf' aria-label={shelf.title}>
        <h2 className='shelf-heading'>{shelf.title}</h2>
        {shelf.subtitle ? <p className='shelf-subtitle'>{shelf.subtitle}</p> : undefined}
        <div className='carousel-rail'>
          <Rail label={shelf.title} count={shelf.videos.length} wholeCards>
            {shelf.videos.map(video => (
              <div className='carousel-card' key={video.id}>
                <VideoCard video={video} variant='carousel' showDuration={showDuration} />
              </div>
            ))}
          </Rail>
        </div>
      </section>
    )
  }
  const shown = expanded || !shelf.collapsedCount ? shelf.videos : shelf.videos.slice(0, shelf.collapsedCount)
  const hidden = shelf.videos.length - shown.length
  return (
    <section className='results' aria-label={shelf.title}>
      <h2 className='shelf-heading'>{shelf.title}</h2>
      {shown.map(video => <VideoRow key={video.id} row={video} showDuration={showDuration} />)}
      {hidden > 0
        ? (
          <div className='shelf-more-row'>
            <button type='button' className='shelf-more' onClick={() => setExpanded(true)}>
              +{hidden} More
              <ChevronDown size={18} strokeWidth={1.5} aria-hidden='true' />
            </button>
          </div>
        )
        : undefined}
    </section>
  )
}

const SearchPage = () => {
  const pageId = useId()
  const params = searchParams(useSearch())
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  if (hideShorts && params.get('type') === 'SHORTS') params.delete('type')
  const query = params.get('search_query') ?? ''
  useDocumentTitle(query.length > 0 ? query : 'Search')

  const filters = searchFilters(params)
  const operators = dateOperators(params)
  const requestQuery = query + operators
  const feedKey = `${requestQuery}|${JSON.stringify(filters)}`
  const [loaded, setLoaded] = useState<{ key: string, pages: ResultsPage[] }>({ key: feedKey, pages: [] })
  const pages = loaded.key === feedKey ? loaded.pages : []

  const variables = { query: requestQuery, filters, cursor: pages.at(-1)?.cursor }
  const [{ data, error: queryError, fetching, operation }, reexecute] = useQuery({
    query: SEARCH_RESULTS_QUERY,
    variables,
    pause: query.length === 0,
  })
  // urql retains the previous answer while a new query or continuation is pending.
  const current = query.length > 0 && operation?.key === createRequest(SEARCH_RESULTS_QUERY, variables).key
  const page = current ? data?.search : undefined
  const error = current ? queryError : undefined
  const loadedPages = withPage(pages, page)
  const { items, cursor } = useInfiniteFeed({
    pages: loadedPages.map(entry => ({ items: entry.results, cursor: entry.cursor })),
    key: rowKey
  })
  const watched = params.has('watched')
  const duration = durationCheck(params.get('duration'))
  const videoFilter = watched
    ? (video: FilterableVideo) => isWatchedVideo(video) && (!duration || duration(video))
    : duration
  const visible = (rows: SearchRow[]) => visibleSearchRows(rows, hideShorts, feedSettings, videoFilter)
  const visibleItems = visible(items)
  const stalled = Boolean(cursor && loadedPages.length >= EMPTY_PAGES_LIMIT
    && loadedPages.slice(-EMPTY_PAGES_LIMIT).every(entry => visible(entry.results).length === 0))
  const first = loadedPages[0]
  const help = first?.help
  const topic = videoFilter ? undefined : first?.topic
  // Correction text can echo the operators we appended. Keep viewer-entered operators intact.
  const withoutDates = (text: string) => operators && text.endsWith(operators) ? text.slice(0, -operators.length) : text
  const corrected = first?.correction
  const correction = corrected && {
    ...corrected,
    correctedQuery: withoutDates(corrected.correctedQuery),
    originalQuery: corrected.originalQuery && withoutDates(corrected.originalQuery),
  }
  const emptyNotice = first?.emptyNotice
  const topicChannel = topic
    ? items.find((row): row is Extract<SearchRow, { __typename: 'Channel' }> =>
        row.__typename === 'Channel' && row.id === topic.channelId)
    : undefined

  const onMore = () => {
    if (!page?.cursor || fetching || error) return
    setLoaded({ key: feedKey, pages: pages[pages.length - 1] === page ? pages : [...pages, page] })
  }

  return (
    <main css={style}>
      <h1 className='sr-only'>
        {correction?.kind === 'SHOWING_RESULTS_FOR'
          ? `Showing results for ${correction.correctedQuery} instead of ${query}`
          : `Results for ${query}`}
      </h1>
      {help ? <SearchHelp help={help} showHref={`/results?${new URLSearchParams([...params, ['anyway', '1']])}`} /> : undefined}
      {help?.showLabel
        ? undefined
        : (
          <SearchTools
            params={params}
            hideShorts={hideShorts}
            unwatched={Boolean(first?.unwatchedChip)}
            watched={watched || hasWatchedResult(visibleItems)}
          />
        )}
      {first?.refinements && first.refinements.length > 0
        ? (
          <div className='refinements'>
            {first.refinements.map(refinement => (
              <Link
                key={refinement}
                href={searchQueryHref(refinement, readSavedSearchFilters(), { hideShorts })}
                className='refinement'
              >
                {refinement}
              </Link>
            ))}
          </div>
        )
        : undefined}
      {correction
        ? (
          <div className='search-correction' role='status' aria-live='polite'>
            <p className='correction-line'>
              {correction.label}{' '}
              <Link
                href={searchCorrectionHref(correction.correctedQuery, params, false)}
                className='correction-primary'
              >
                {correction.correctedQuery}
              </Link>
            </p>
            {correction.kind === 'SHOWING_RESULTS_FOR' && correction.originalQuery
              ? (
                <p className='correction-line secondary'>
                  {correction.originalLabel ?? 'Search instead for'}{' '}
                  <Link
                    href={searchCorrectionHref(correction.originalQuery, params, true)}
                    className='correction-secondary'
                  >
                    {correction.originalQuery}
                  </Link>
                </p>
              )
              : undefined}
          </div>
        )
        : undefined}
      <div className='columns'>
        <div className={feedSettings.layouts.search === 'grid' ? 'results search-grid' : 'results'}>
          {visibleItems.map(row => {
            if (row.__typename === 'SearchCard') return <SearchCard key={rowKey(row)} card={row} />
            if (row.__typename === 'SearchShelf') return <ResultShelf key={rowKey(row)} shelf={row} showDuration={feedSettings.showDuration} />
            if (row.__typename === 'Channel') {
              const titleId = `${pageId}-ch-${row.id}`
              return (
                <article
                  className='result channel-row'
                  key={rowKey(row)}
                  data-kb-card='true'
                  data-kb-card-key={`channel:${row.id}`}
                  aria-labelledby={titleId}
                >
                  <Link href={`/channel/${row.id}`} className='channel-avatar' tabIndex={-1} aria-hidden='true'>
                    {/* the small one of a video's row by the same channel stands in the same place of the cache */}
                    {row.avatar
                      ? <Thumbnail src={row.avatar.replace(/=s\d+/, '=s176')} />
                      : row.name.slice(0, 1).toUpperCase()}
                  </Link>
                  <div className='channel-body'>
                    <div>
                      <h2 className='channel-name'>
                        <CreatorLink id={titleId} channel={row} data-kb-card-primary='true'>{row.name}<VerifiedBadge channel={row} /></CreatorLink>
                      </h2>
                      <div className='meta'>
                        {[row.handle, row.subscriberCountText, row.videoCountText].filter(Boolean).join(' • ')}
                      </div>
                      {row.description ? <p className='description'>{row.description}</p> : undefined}
                    </div>
                    <div className='channel-actions'>
                      <SubscribeButton
                        channel={row}
                        subscribed={row.isSubscribed}
                        notificationLevel={row.notificationLevel}
                      />
                      <GroupsButton
                        channel={{ id: row.id, name: row.name, avatar: row.avatar ?? undefined }}
                        hints={{ handle: row.handle, description: row.description, isVerifiedArtist: row.isVerifiedArtist }}
                      />
                    </div>
                  </div>
                </article>
              )
            }

            if (row.__typename === 'Playlist') {
              const href = playlistHrefFor(row.id, row.mixVideoId)
              const titleId = `${pageId}-pl-${row.id}`
              return (
                <article
                  className='result'
                  key={rowKey(row)}
                  data-kb-card='true'
                  data-kb-card-key={`playlist:${row.id}`}
                  aria-labelledby={titleId}
                >
                  <div className='playlist-stack'>
                    <Link href={href} className='playlist-thumb' tabIndex={-1} aria-hidden='true'>
                      {row.thumbnail ? <Thumbnail src={row.thumbnail} /> : undefined}
                      {row.videoCountText
                        ? (
                          <span className='playlist-count'>
                            <ListVideo size={14} strokeWidth={1.5} />
                            {row.videoCountText}
                          </span>
                        )
                        : undefined}
                    </Link>
                  </div>
                  <div className='info'>
                    <CardCover href={href} />
                    <h2 className='title'>
                      <Link id={titleId} href={href} data-kb-card-primary='true'>{row.title}</Link>
                    </h2>
                    {row.channel
                      ? (
                        <CreatorLink channel={row.channel} className='channel'>
                          {row.channel.avatar
                            ? (
                              <span className='avatar'>
                                <Thumbnail src={row.channel.avatar} />
                              </span>
                            )
                            : undefined}
                          <span>{row.channel.name}<VerifiedBadge channel={row.channel} size={12} /></span>
                        </CreatorLink>
                      )
                      : row.mixNames ? <span className='channel'>{row.mixNames}</span> : undefined}
                    {row.mixVideoId
                      ? undefined
                      : (
                        <div>
                          <Link href={href} className='playlist-link'>{row.pageLabel ?? 'View full playlist'}</Link>
                        </div>
                      )}
                  </div>
                </article>
              )
            }

            return <VideoRow key={rowKey(row)} row={row} showDuration={feedSettings.showDuration} />
          })}
          {fetching && visibleItems.length === 0
            ? Array.from({ length: PLACEHOLDER_ROWS }, (_, index) => <ResultPlaceholder key={index} />)
            : undefined}
        </div>
        {topic
          ? (
            <div className='topic'>
              <TopicCard
                topic={topic}
                subscribed={topicChannel?.isSubscribed}
                notificationLevel={topicChannel?.notificationLevel}
              />
            </div>
          )
          : undefined}
      </div>
      {query.length > 0 && !fetching && !error && !cursor && !help?.showLabel && visibleItems.length === 0
        ? emptyNotice
          ? (
            <div className='status empty-notice' role='status'>
              <p className='empty-title'>{emptyNotice.title}</p>
              {emptyNotice.body ? <p className='empty-body'>{emptyNotice.body}</p> : undefined}
            </div>
          )
          : <p className='status'>No results found.</p>
        : undefined}
      {fetching && visibleItems.length > 0 ? <p className='status'>Loading more…</p> : undefined}
      {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
      {stalled && !fetching && !error && <button className='more-results' type='button' onClick={onMore}>Load more results</button>}
      <FeedSentinel key={cursor} onVisible={onMore} disabled={fetching || Boolean(error) || !cursor || stalled} />
    </main>
  )
}

export default SearchPage
