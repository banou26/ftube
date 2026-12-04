import type { HomeFeedPage } from './home-feed'

import { css } from '@emotion/react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { useDocumentTitle } from '../app'
import { cameBack } from '../back-navigation'
import { DataFailure } from '../components/data-failure'
import { isDismissedVideo, useDismissed } from '../components/dismissed-videos'
import { FeedSettingsPanel } from '../components/feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from '../components/feed-view-controls'
import { focusHeaderSearch } from '../components/mobile-search'
import { PAGE_BACKDROP_CHROME_BG, PAGE_BACKDROP_GUIDE_BG } from '../components/page-backdrop'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { ShortsShelf } from '../components/shorts-shelf'
import { VideoGrid } from '../components/video-grid'
import { EMPTY_PAGES_LIMIT, matchesBlockedKeywords, matchesFeedViewFilter, trailingEmptyPages } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { markStartup } from '../perf'
import { useSetting } from '../settings'
import { homeFeedPages } from './home-feed'

const HOME_FEED_QUERY = gql(`
  query HomeFeed($chip: ID, $cursor: String) {
    home(chip: $chip, cursor: $cursor) {
      items {
        id
        title
        description
        descriptionSnippet
        inlinePlayerParams
        thumbnail
        thumbnailSrcset
        animatedThumbnail
        durationSeconds
        viewCount
        publishedText
        isLive
        isUpcoming
        isShort
        isMostRelevant
        progressPercent
        badges
        channel { id name avatar isVerified isVerifiedArtist }
        byline { text isVerified isVerifiedArtist }
        collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
        notInterestedToken
        dontRecommendToken
      }
      shorts {
        id
        title
        inlinePlayerParams
        thumbnail
        thumbnailSrcset
        animatedThumbnail
        viewCount
      }
      chips {
        id
        label
        selected
      }
      cursor
    }
  }
`)

type RailChip = HomeFeedPage['chips'][number]

const style = css`
  padding: 0 1.6rem 2.4rem;

  .rail {
    position: sticky;
    top: var(--header-bottom);
    z-index: 100;
    display: flex;
    align-items: center;
    gap: 1.2rem;
    min-height: 4.8rem;
    margin-bottom: 1.2rem;
    background: var(--bg-base);
  }

  .rail-chips {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .custom-rail-chips {
    margin-bottom: 1.2rem;
  }

  .chips {
    display: flex;
    padding: 1.2rem 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .chips::-webkit-scrollbar {
    display: none;
  }

  .chips > .track {
    display: flex;
    gap: 1.2rem;
  }

  .chip {
    flex: none;
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .chip:hover {
    background: var(--bg-chip-hover);
  }

  .chip.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .chip.active:hover {
    background: var(--bg-inverse-hover);
  }

  .rail-arrow {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    width: 8rem;
    padding: 0;
    border: none;
    color: var(--text-primary);
    cursor: pointer;
  }

  .rail-arrow.start {
    left: 0;
    justify-content: flex-start;
    background: linear-gradient(to right, var(--bg-base) 60%, transparent);
  }

  .rail-arrow.end {
    right: 0;
    justify-content: flex-end;
    background: linear-gradient(to left, var(--bg-base) 60%, transparent);
  }

  .rail-arrow .circle {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 4rem;
    height: 4rem;
    border-radius: 50%;
    transition: background 0.15s ease;
  }

  .rail-arrow:hover .circle {
    background: var(--bg-hover);
  }

  html[data-page-backdrop='true'] & .rail {
    background: ${PAGE_BACKDROP_GUIDE_BG};
    backdrop-filter: blur(10px);
    border-radius: 0.8rem;
    padding-inline: 0.8rem;
  }

  html[data-page-backdrop='true'] & .rail-arrow.start,
  html[data-page-backdrop='true'] & .rail-arrow.end {
    background: transparent;
  }

  html[data-page-backdrop='true'] & .rail-arrow .circle {
    background: ${PAGE_BACKDROP_CHROME_BG};
    backdrop-filter: blur(8px);
  }

  html[data-page-backdrop='true'] & .rail-arrow:hover .circle {
    background: var(--bg-hover);
  }

  .notice {
    padding: 2.4rem 0;
    color: var(--text-secondary);
  }

  .load-more {
    display: block;
    height: 3.6rem;
    margin: 2.4rem auto 0;
    padding: 0 1.6rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .load-more:hover {
    background: var(--accent-hover);
    border-color: transparent;
  }

  .empty {
    max-width: 60rem;
    margin: 4.8rem auto 0;
    padding: 2.4rem 3.2rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    background: var(--bg-subtle);
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
    text-align: center;
  }

  .empty h2 {
    margin: 0;
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 3.2rem;
    color: var(--text-primary);
  }

  .empty p {
    margin: 1.2rem 0 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .empty-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    min-height: 3.6rem;
    margin-top: 2rem;
    padding: 0.6rem 1.8rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .empty-action:hover {
    background: var(--bg-inverse-hover);
  }

  .empty-action:focus-visible {
    outline: 2px solid var(--accent-focus, var(--accent));
    outline-offset: 2px;
  }
`

const HomePage = () => {
  useDocumentTitle()
  const [chip, setChip] = useState<string>()
  const [loaded, setLoaded] = useState<{ chip?: string, pages: HomeFeedPage[] }>({ pages: [] })
  // continuations come back with an empty chips list, so the rail is kept in state rather than read off the current page
  const [rail, setRail] = useState<{ chips: RailChip[], allId?: string }>({ chips: [] })
  const [arrows, setArrows] = useState({ start: false, end: false })
  const scrollerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const pages = loaded.chip === chip ? loaded.pages : []
  // youtube.com reads Home anew when a logo or link click opens it, which is where a video watched since shows up, and
  // going back to it keeps the feed it showed
  const [requestPolicy] = useState(() => cameBack() ? 'cache-first' as const : 'network-only' as const)
  const [{ data, error, fetching, operation }, reexecute] = useQuery({
    query: HOME_FEED_QUERY,
    variables: { chip, cursor: pages[pages.length - 1]?.cursor },
    requestPolicy
  })

  // urql holds the previous result while the next request is in flight, so a page is only usable once it is known to come from the selected chip
  const page = operation?.variables.chip === chip ? data?.home : undefined
  const feed = homeFeedPages(pages, page)
  const shorts = useInfiniteFeed({ pages: feed.shorts, key: short => short.id }).items
  const { items, cursor } = useInfiniteFeed({ pages: feed.videos, key: video => video.id })
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  const [panelOpen, setPanelOpen] = useState(false)
  const layout = feedSettings.layouts.home
  const cardStyle = feedSettings.cardStyles[layout]
  const dismissed = useDismissed()
  const visibleShorts = shorts.filter(short =>
    !isDismissedVideo(dismissed, short)
    && !matchesBlockedKeywords(short, feedSettings.blockedKeywords))
  const keeps = (video: HomeFeedPage['items'][number]) =>
    matchesFeedViewFilter(video, feedSettings, hideShorts) && !isDismissedVideo(dismissed, video)
  const visibleItems = items.filter(keeps)
  const stalled = trailingEmptyPages(feed.videos, keeps) >= EMPTY_PAGES_LIMIT
  const filteredOut = items.length > 0 && visibleItems.length === 0

  useEffect(() => {
    const chips = page?.chips
    if (!chips || chips.length === 0) return
    setRail(previous => (
      previous.chips === chips
        ? previous
        : {
          chips,
          // the rail's All entry is spotted as the selected one on the unfiltered feed, not by its localized label, and must refresh whenever Home reloads unfiltered
          allId: chip === undefined
            ? chips.find(entry => entry.selected)?.id
            : previous.allId
        }
    ))
  }, [page, chip])

  const chips = rail.chips.filter(entry => entry.id !== rail.allId)
  const hasFeedContent = items.length > 0 || visibleShorts.length > 0
  const showDisplayControls = hasFeedContent || chips.length > 0
  const empty = !fetching && !error && visibleItems.length === 0 && (stalled || !cursor)

  useEffect(() => {
    if (!fetching && (page !== undefined || Boolean(error))) markStartup('feed-ready')
  }, [fetching, page, error])

  useEffect(() => {
    if (!showDisplayControls && panelOpen) setPanelOpen(false)
  }, [showDisplayControls, panelOpen])

  useEffect(() => {
    const scroller = scrollerRef.current
    const track = trackRef.current
    if (!showDisplayControls || !scroller || !track) {
      setArrows({ start: false, end: false })
      return
    }
    const measure = () => {
      const start = scroller.scrollLeft > 1
      const end = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1
      setArrows(previous => previous.start === start && previous.end === end ? previous : { start, end })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    observer.observe(track)
    scroller.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [showDisplayControls, chips.length])

  const scrollRail = (direction: -1 | 1) => {
    const scroller = scrollerRef.current
    if (!scroller) return
    scroller.scrollBy({ left: direction * scroller.clientWidth * 0.8, behavior: 'smooth' })
  }

  const onMore = () => {
    if (!page?.cursor || fetching || error) return
    setLoaded({ chip, pages: pages[pages.length - 1] === page ? pages : [...pages, page] })
  }

  return (
    <main css={style}>
      {showDisplayControls
        ? (
          <div className='rail'>
            <div className='rail-chips' hidden={chips.length === 0}>
              {arrows.start
                ? (
                  <button type='button' className='rail-arrow start' aria-label='Scroll filters left' onClick={() => scrollRail(-1)}>
                    <span className='circle'>
                      <ChevronLeft size={24} strokeWidth={1.5} />
                    </span>
                  </button>
                )
                : undefined}
              <div className='chips' ref={scrollerRef}>
                <div className='track' ref={trackRef}>
                  <button
                    type='button'
                    className={chip === undefined ? 'chip active' : 'chip'}
                    aria-pressed={chip === undefined}
                    onClick={() => setChip(undefined)}
                  >
                    All
                  </button>
                  {chips.map(entry => (
                    <button
                      key={entry.id}
                      type='button'
                      className={entry.id === chip ? 'chip active' : 'chip'}
                      aria-pressed={entry.id === chip}
                      onClick={() => setChip(entry.id)}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
              </div>
              {arrows.end
                ? (
                  <button type='button' className='rail-arrow end' aria-label='Scroll filters right' onClick={() => scrollRail(1)}>
                    <span className='circle'>
                      <ChevronRight size={24} strokeWidth={1.5} />
                    </span>
                  </button>
                )
                : undefined}
            </div>
            <FeedViewButtons
              surface='home'
              panelOpen={panelOpen}
              onTogglePanel={() => setPanelOpen(open => !open)}
            />
          </div>
        )
        : undefined}
      {showDisplayControls && feedSettings.customFilters.length > 0
        ? (
          <div className='custom-rail-chips'>
            <FeedFilterChips />
          </div>
        )
        : undefined}
      {empty
        ? filteredOut
          ? <p className='notice'>Filters hide everything on this page.</p>
          : chip === undefined
          ? (
            <div className='empty'>
              <h2>Try searching to get started</h2>
              <p>Start watching videos to help us build a feed of videos you'll love.</p>
              <button type='button' className='empty-action' onClick={focusHeaderSearch}>
                <Search size={18} strokeWidth={1.75} aria-hidden='true' />
                Search videos
              </button>
            </div>
          )
          : <p className='notice'>No videos under this filter.</p>
        : (
          <VideoGrid
            videos={visibleItems}
            shelf={hideShorts ? undefined : <ShortsShelf shorts={visibleShorts} />}
            fetching={fetching && visibleItems.length === 0}
            recommendable
            inlinePreview
            layout={layout}
            cardStyle={cardStyle}
            showDuration={feedSettings.showDuration}
            showDescription={cardStyle.descriptionLines > 0}
            descriptionLines={cardStyle.descriptionLines}
          />
        )}
      {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
      {fetching && visibleItems.length > 0 ? <p className='notice'>Loading more…</p> : undefined}
      {stalled && cursor && !fetching && !error
        ? <button type='button' className='load-more' onClick={onMore}>Load more</button>
        : undefined}
      <FeedSentinel onVisible={onMore} disabled={fetching || !cursor || Boolean(error) || stalled} />
      {showDisplayControls
        ? <FeedSettingsPanel surface='home' open={panelOpen} onClose={() => setPanelOpen(false)} />
        : undefined}
    </main>
  )
}

export default HomePage
