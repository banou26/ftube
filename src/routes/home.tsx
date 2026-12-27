import type { TargetedMouseEvent } from 'preact'
import type { VideoCardData } from '../components/video-card'
import type { HomePreferences, HomeTag } from '../feeds/home-tags'
import type { HomeFeedPage } from './home-feed'

import { css } from '@emotion/react'
import { Suspense } from 'preact/compat'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { chipStyle, pillStyle } from '../components/ui/choice-styles'
import { LateDialog } from '../components/ui/late-dialog'
import { ChevronLeft, ChevronRight, Filter, Search } from '../components/symbols'
import { PlaylistCard } from '../components/playlist-card'
import { type PostCardData, PostCard } from '../components/post-card'
import { Rail } from '../components/rail'
import { keepsPostAttachment, postItem } from '../feeds/post-filter'
import { HomeTopicRow } from '../components/home-topic-row'
import { HomeNewsShelf } from '../components/news-shelf'
import { bindTopicScroll } from '../components/topic-scroll'
import { HomeMissedShelf } from '../components/missed-shelf'
import { PageLoading, useDocumentTitle } from '../app'
import { cameBack } from '../back-navigation'
import { requestHomeRefresh, subscribeHomeRefresh } from '../home-refresh'
import { DataFailure } from '../components/data-failure'
import { isDismissedVideo, useDismissed } from '../components/dismissed-videos'
import { FeedSettingsPanel } from '../components/feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from '../components/feed-view-controls'
import { ImportFollows } from '../components/import-follows'
import { lazyRoute } from '../components/lazy-route'
import { focusHeaderSearch } from '../components/mobile-search'
import { PAGE_BACKDROP_CHROME_BG, PAGE_BACKDROP_GUIDE_BG } from '../components/page-backdrop'
import { useHomeUploads } from '../components/use-home-uploads'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { ShortsShelf } from '../components/shorts-shelf'
import { FeedGrid, VideoGrid } from '../components/video-grid'
import { usesAccount } from '../engine/signed-in'
import { EMPTY_PAGES_LIMIT, matchesBlockedChannels, matchesBlockedKeywords } from '../feeds/filter'
import { recommendationOrder } from '../feeds/recommendations'
import { addTags, homeMatcher, labelForTag, suggestedHomeRow, tagKey } from '../feeds/home-tags'
import { groupChannelsWithDescendants, useGroups, useKeptFollows } from '../groups/store'
import { channelKey, useSession } from '../session'
import { getFeedViewSettings, updateFeedHide, updateFeedViewSettings, useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { markStartup, onStartupMilestone } from '../perf'
import { useSetting } from '../settings'
import { showUndoableToast } from '../undo'
import { homeFeedFilters, homeFeedPages } from './home-feed'

const shelfStackStyle = css`
  grid-column: 1 / -1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2.8rem;

  .community-posts {
    min-width: 0;
    --rail-gap: 1.6rem;
    --rail-arrow-top: 8.5rem;
    --rail-arrow-right: 0;
  }

  .community-posts h2 {
    margin: 0 0 1.6rem;
    font-size: 2rem;
    line-height: 2.8rem;
  }
`

type NewsShelfEntry = {
  title: string
  videos: HomeFeedPage['items']
  seen: Set<string>
}

const collectHomeNews = (pages: readonly HomeFeedPage[]) => {
  const allIds = new Set<string>()
  const byTitle = new Map<string, NewsShelfEntry>()
  for (const part of pages) {
    for (const shelf of part.newsShelves ?? []) {
      const title = shelf.title.trim()
      if (!title) continue
      const key = title.toLowerCase()
      let entry = byTitle.get(key)
      if (!entry) {
        entry = { title, videos: [], seen: new Set<string>() }
        byTitle.set(key, entry)
      }
      for (const video of shelf.videos) {
        allIds.add(video.id)
        if (!entry.seen.has(video.id)) {
          entry.seen.add(video.id)
          entry.videos.push(video)
        }
      }
    }
  }
  return {
    allNewsIds: allIds,
    newsShelves: [...byTitle.values()].map(({ title, videos }) => ({ title, videos })),
  }
}

const HomeEditor = lazyRoute(() => import('../components/home-editor'))
const Subscriptions = lazyRoute(() => import('./feed-subscriptions').then(module => ({ default: module.HomeSubscriptionsFeed })))
const ExploreRows = lazyRoute(() => import('./explore').then(module => ({ default: module.ExploreRows })))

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
      posts { ...PostRow }
      playlists { id title thumbnail videoCountText channel { id name } pageLabel mixVideoId mixNames }
      newsShelves {
        title
        videos {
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
      }
      shorts {
        id
        publishedText
        shortsSequence
        channel { id name }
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

  .edit-home {
    flex: none;
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    cursor: pointer;
  }

  .edit-home:hover { background: var(--bg-chip-hover); }
  .edit-home[aria-expanded='true'] { background: var(--bg-inverse); color: var(--text-inverse); }

  @media (max-width: 540px) {
    .rail, .chips > .track { gap: 0.6rem; }
    .rail .rail-arrow { width: 3.2rem; }
    .rail .rail-arrow .circle { height: 3.2rem; width: 3.2rem; }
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
    user-select: none;
    scrollbar-width: none;
  }

  .chips[data-overflow] { cursor: grab; }
  .chips[data-dragging], .chips[data-dragging] .chip { cursor: grabbing; }

  .chips::-webkit-scrollbar {
    display: none;
  }

  .chips > .track {
    display: flex;
    gap: 1.2rem;
  }

  .chip {
    ${chipStyle}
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

  .start {
    max-width: 160rem;
    margin-inline: auto;
  }

  .start-head, .start-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .start-head {
    justify-content: space-between;
    padding-block: 1.6rem;
  }

  .start-head a {
    display: flex;
    align-items: center;
    min-height: var(--action-height, 3.6rem);
    font-size: 2.4rem;
    font-weight: 700;
  }

  .start-head button {
    ${pillStyle}
    height: auto;
    min-height: var(--action-height, 3.6rem);
    white-space: normal;
  }

  .start-head :is(a, button):focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  /* a topic that YouTube does not have in this country */
  .start .explore-section:has(.explore-empty) { display: none; }

  @media (max-width: 792px) {
    .start-head { --action-height: 4.4rem; }
  }
`

const HomeContent = ({ signedIn, forceNetwork = false }: { signedIn: boolean, forceNetwork?: boolean }) => {
  const groups = useGroups()
  const kept = useKeptFollows()
  // `useFollows` waits for the session, and until then Home would drop what it kept of these channels
  const follows = usesAccount() ? undefined : kept
  const feedSettings = useFeedViewSettings()
  const { home } = feedSettings
  const [subscriptions, setSubscriptions] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState(false)
  const closeEditor = useCallback(() => setEditing(false), [])
  const active = useMemo(() => home.tags.filter(tag => selected.includes(tagKey(tag))), [selected, home.tags])
  const matches = useMemo(() => homeMatcher(active, home.excluded, groups), [active, home.excluded, groups])
  const format = active.find(tag => tag.kind === 'format')?.value
  const playlistsOnly = format === 'Playlists'
  const postsOnly = format === 'Posts' || selected.includes('format:posts')
  const showSubscriptions = signedIn && (subscriptions || postsOnly) && !playlistsOnly
  const [chip, setChip] = useState<string>()
  const groupPressed = active.some(tag => tag.kind === 'group')
  const groupsShown = useMemo(() => {
    // a channel's public feed has its videos alone: no Shorts, no streams
    if (chip !== undefined || showSubscriptions || (format && format !== 'Videos')) return []
    const shown = (groupPressed ? active : home.tags).filter(tag => tag.kind === 'group')
      .map(({ value }) => ({ id: value, channels: groupChannelsWithDescendants(groups, value) }))
    return follows?.length && !groupPressed ? [...shown, { id: 'follows', channels: follows }] : shown
  }, [chip, showSubscriptions, format, groupPressed, active, home.tags, groups, follows])
  const [loaded, setLoaded] = useState<{ chip?: string, pages: HomeFeedPage[] }>({ pages: [] })
  // continuations come back with an empty chips list, so the rail is kept in state rather than read off the current page
  const [rail, setRail] = useState<{ chips: RailChip[], allId?: string }>({ chips: [] })
  const [arrows, setArrows] = useState({ start: false, end: false })
  const scrollerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const pages = loaded.chip === chip ? loaded.pages : []
  // youtube.com reads Home anew when a logo or link click opens it, which is where a video watched since shows up, and
  // going back to it keeps the feed it showed
  const [fresh] = useState(() => forceNetwork || !cameBack())
  const [requestPolicy, setRequestPolicy] = useState<'cache-first' | 'network-only'>(fresh ? 'network-only' : 'cache-first')
  const [{ data, error, fetching, stale, operation }, reexecute] = useQuery({
    query: HOME_FEED_QUERY,
    variables: { chip, cursor: pages[pages.length - 1]?.cursor },
    requestPolicy,
    pause: showSubscriptions,
  })

  // urql holds the previous result while the next request is in flight, so a page is only usable once it is known to come from the selected chip
  const page = !showSubscriptions && operation?.variables.chip === chip ? data?.home : undefined
  const [order] = useState(() => recommendationOrder('home', fresh))
  const feed = homeFeedPages(pages, page, chip ? undefined : order)
  const shorts = useInfiniteFeed({ pages: feed.shorts, key: short => short.id }).items
  const { items, cursor } = useInfiniteFeed({ pages: feed.videos, key: video => video.id })
  const hideShorts = useSetting('hideShorts')
  const playlists = useInfiniteFeed({
    pages: feed.videos.map(part => ({ items: part.playlists ?? [], cursor: part.cursor })), key: list => list.id,
  }).items
  const posts = useInfiniteFeed({
    pages: feed.videos.map(part => ({ items: part.posts ?? [], cursor: part.cursor })), key: post => post.id,
  }).items
  const [panelOpen, setPanelOpen] = useState(false)
  const layout = feedSettings.layouts.home
  const cardStyle = feedSettings.cardStyles[layout]
  const dismissed = useDismissed()
  const { passesFilters, keepsVideo, keepsShort } = homeFeedFilters(feedSettings, hideShorts, dismissed)
  const keepShort = (short: HomeFeedPage['shorts'][number]) =>
    keepsShort(short) && matches({ ...short, isShort: true }) && !matchesBlockedChannels(short, feedSettings.blockedChannels)
  const keepCard = (video: VideoCardData) => keepsVideo(video) && matches(video)
  const keepList = (list: typeof playlists[number]) => matches(list, false, true)
    && !matchesBlockedChannels(list, feedSettings.blockedChannels) && !matchesBlockedKeywords(list, feedSettings.blockedKeywords)
  const keepPost = (post: PostCardData) => {
    const item = postItem(post)
    return matches(item, true) && passesFilters(item) && !(item.channel && dismissed.channels.has(item.channel.id))
      && keepsPostAttachment(post, feedSettings, hideShorts || feedSettings.hide.homeShorts, dismissed)
  }
  const visiblePosts = posts.filter(keepPost)
  const visibleShorts = shorts.filter(keepShort)
  const { allNewsIds, newsShelves } = useMemo(() => collectHomeNews(feed.videos), [feed.videos])
  const visibleItems = items.filter(video => !allNewsIds.has(video.id) && keepCard(video))
  const visibleNewsShelves = !feedSettings.hide.homeNews && !playlistsOnly
    ? newsShelves.map(shelf => ({ ...shelf, videos: shelf.videos.filter(keepCard) })).filter(shelf => shelf.videos.length > 0)
    : []
  const visibleLists = playlistsOnly ? playlists.filter(keepList) : []
  const stalled = feed.videos.length >= EMPTY_PAGES_LIMIT && feed.videos.slice(-EMPTY_PAGES_LIMIT).every(part =>
    playlistsOnly
      ? !part.playlists?.some(keepList)
      : !part.items.some(video => !allNewsIds.has(video.id) && keepCard(video))
        && !part.shorts.some(keepShort)
        && !part.posts?.some(keepPost)
        && (feedSettings.hide.homeNews || !(part.newsShelves?.some(shelf => shelf.videos.some(keepCard)) ?? false)))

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
  const hasFeedContent = items.some(video => !allNewsIds.has(video.id))
    || newsShelves.some(shelf => shelf.videos.length > 0) || shorts.length > 0 || playlists.length > 0 || posts.length > 0
  const all = chip === undefined && !showSubscriptions && !active.length
  const showDisplayControls = hasFeedContent || chips.length > 0 || signedIn || Boolean(follows?.length) || home.tags.length > 0
    || home.excluded.length > 0 || !all || editing || panelOpen
  const labels = new Set(home.tags.filter(tag => tag.kind === 'keyword').map(tag => tag.value.toLowerCase()))
  const topics = chips.filter(entry => !labels.has(entry.label.toLowerCase()) && !home.excluded.some(tag =>
    tag.kind === 'keyword' && tag.value.toLowerCase() === entry.label.toLowerCase()))
  const suggestion = all && !feedSettings.hide.homeTopics
    ? suggestedHomeRow(visibleItems, chips, home, feedSettings.blockedKeywords)
    : undefined
  const gridItems = suggestion ? visibleItems.filter(item => !suggestion.items.includes(item)) : visibleItems
  const uploads = useHomeUploads({
    groups: groupsShown,
    view: all ? '' : [chip, showSubscriptions, ...active.map(tagKey)].join(),
    pressed: groupPressed,
    recommended: gridItems,
    // urql says stale once, then fetching, and has the page from before the refresh all the while
    isEarly: pages.length === 0 && (stale || fetching),
    ended: !error && (stalled || (!fetching && !cursor)),
    settings: feedSettings,
    passes: (video, anyLength) => (feedSettings.hide.homeNews || !allNewsIds.has(video.id))
      && !suggestion?.items.some(({ id }) => id === video.id) && passesFilters(video, anyLength) && matches(video),
    removed: video => isDismissedVideo(dismissed, video),
    fresh,
    refreshed: forceNetwork,
  })
  const hasVisibleContent = uploads.videos.length > 0 || visibleItems.length > 0 || visibleNewsShelves.length > 0
    || visibleShorts.length > 0 || visibleLists.length > 0 || visiblePosts.length > 0
  const empty = !fetching && !error && !hasVisibleContent && !uploads.waiting && !uploads.more && (stalled || !cursor)
  const isStart = empty && all && !hasFeedContent && !uploads.hasUploads
  const selectTopic = (id?: string) => {
    if (id === undefined && all) {
      requestHomeRefresh()
      return
    }
    if (id === undefined) setRequestPolicy('network-only')
    setChip(id)
    setSubscriptions(false)
    setSelected([])
    setLoaded({ chip: id, pages: [] })
  }
  const showTag = (tag: HomeTag) => {
    const key = tagKey(tag)
    const topic = tag.kind === 'keyword' && !showSubscriptions
      ? chips.find(entry => entry.label.toLowerCase() === tag.value.toLowerCase())
      : undefined
    if (topic) return selectTopic(chip === topic.id ? undefined : topic.id)
    if (tag.kind === 'format' && tag.value === 'Playlists') setSubscriptions(false)
    if (tag.kind === 'format' && tag.value === 'Posts' && signedIn) setSubscriptions(true)
    setChip(undefined)
    setSelected(prev => prev.includes(key) ? prev.filter(id => id !== key)
      : [...prev.filter(id => tag.kind !== 'format' || !id.startsWith('format:')), key])
  }
  const save = (draft: HomePreferences) => {
    updateFeedViewSettings({ home: draft })
    const previous = chips.find(entry => entry.id === chip)
    if (previous && draft.excluded.some(tag => tag.kind === 'keyword' && tag.value.toLowerCase() === previous.label.toLowerCase())) selectTopic()
    setSelected(keys => keys.filter(key => draft.tags.some(tag => tagKey(tag) === key)))
    closeEditor()
  }
  const dismissNews = (title: string) => {
    updateFeedHide({ homeNews: true })
    showUndoableToast(`Hidden on Home · ${title}`, {
      label: 'Hide news shelves on Home',
      undo: () => { updateFeedHide({ homeNews: false }) },
      undoneMessage: 'Restored on Home',
    })
  }
  const decideTopic = (topic: Pick<RailChip, 'id' | 'label'>, accept: boolean) => {
    const tag: HomeTag = { kind: 'keyword', value: topic.label }
    updateFeedViewSettings({ home: addTags(getFeedViewSettings().home, accept ? 'tags' : 'excluded', [tag]) })
    if (accept) {
      selectTopic(topic.id)
      scrollerRef.current?.scrollTo({ left: 0 })
      return
    }
    showUndoableToast(`Hidden on Home · ${topic.label}`, {
      label: 'Hide topic on Home',
      undo: () => {
        const { home } = getFeedViewSettings()
        updateFeedViewSettings({ home: { ...home, excluded: home.excluded.filter(item => tagKey(item) !== tagKey(tag)) } })
      },
    })
  }
  const toggleSubscriptions = () => {
    setSubscriptions(!showSubscriptions)
    setChip(undefined)
    setLoaded({ pages: [] })
    setSelected(prev => prev.filter(key => key !== 'format:playlists' && key !== 'format:posts'))
  }

  useEffect(() => {
    if (fetching || (page === undefined && !error)) return
    // the rest of the app comes after this, and would take the line from Explore's rows
    if (isStart) return onStartupMilestone('answered', () => markStartup('feed-ready'))
    markStartup('feed-ready')
  }, [fetching, page, error, isStart])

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
    // The track resizes when topics arrive. Replacing its observer on every
    // update would interrupt pointer capture and remeasure inside a resize.
    const observer = new ResizeObserver(measure)
    const unbind = bindTopicScroll(scroller)
    observer.observe(scroller)
    observer.observe(track)
    scroller.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      unbind()
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [showDisplayControls])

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
            <button
              type='button'
              className='edit-home'
              aria-label='Personalized feed'
              title='Personalized feed'
              aria-haspopup='dialog'
              aria-expanded={editing}
              onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => {
                event.currentTarget.focus({ preventScroll: true })
                setEditing(true)
              }}
            >
              <Filter size={22} />
            </button>
            <div className='rail-chips'>
              {arrows.start
                ? (
                  <button type='button' className='rail-arrow start' aria-label='Scroll filters left' onClick={() => scrollRail(-1)}>
                    <span className='circle'>
                      <ChevronLeft size={24} />
                    </span>
                  </button>
                )
                : undefined}
              <div className='chips' ref={scrollerRef} data-overflow={arrows.start || arrows.end ? '' : undefined}>
                <div className='track' ref={trackRef}>
                  <button
                    type='button'
                    className={all ? 'chip active' : 'chip'}
                    aria-pressed={all}
                    onClick={() => selectTopic()}
                  >
                    All
                  </button>
                  {signedIn && (
                    <button type='button' className='chip' aria-pressed={showSubscriptions} onClick={toggleSubscriptions}>
                      Subscriptions
                    </button>
                  )}
                  {showSubscriptions && !home.tags.some(tag => tagKey(tag) === 'format:posts') && (
                    <button type='button' className='chip' aria-pressed={postsOnly} onClick={() => showTag({ kind: 'format', value: 'Posts' })}>
                      Posts
                    </button>
                  )}
                  {home.tags.map(tag => {
                    const key = tagKey(tag)
                    const isTopic = tag.kind === 'keyword' && chip !== undefined
                      && chips.some(entry => entry.id === chip && entry.label.toLowerCase() === tag.value.toLowerCase())
                    return (
                      <button key={key} type='button' className='chip' title={tag.kind}
                        aria-pressed={selected.includes(key) || isTopic}
                        disabled={tag.kind === 'format' && tag.value === 'Posts' && !signedIn && !posts.length}
                        onClick={() => showTag(tag)}>
                        {labelForTag(tag, groups)}
                      </button>
                    )
                  })}
                  {topics.map(entry => (
                    <button
                      key={entry.id}
                      type='button'
                      className={entry.id === chip ? 'chip active' : 'chip'}
                      aria-pressed={entry.id === chip}
                      onClick={() => selectTopic(entry.id)}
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
                      <ChevronRight size={24} />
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
      {editing && (
        <LateDialog title='Personalized feed' onClose={closeEditor}>
          <HomeEditor
            settings={feedSettings}
            groups={groups}
            topics={[...new Set(chips.map(entry => entry.label))]}
            channels={[...new Set(items.flatMap(item => item.channel?.name ? [item.channel.name] : []))]}
            onClose={closeEditor}
            onSave={save}
          />
        </LateDialog>
      )}
      {all && hasFeedContent && !feedSettings.hide.homeMissed && <HomeMissedShelf videos={[...visibleItems, ...uploads.videos.filter(video => video !== undefined), ...visibleShorts]} />}
      {showSubscriptions
        ? (
          <Suspense fallback={<p className='notice'>Loading subscriptions…</p>}>
            <Subscriptions postsOnly={postsOnly} matches={matches} />
          </Suspense>
          )
        : (
          <>
            {isStart
              ? (
                <section className='start'>
                  <div className='start-head'>
                    <h1><Link href='/feed/explore'>Explore<ChevronRight size={28} /></Link></h1>
                    <div className='start-actions'>
                      <button type='button' onClick={focusHeaderSearch}>
                        <Search size={18} />
                        Search videos
                      </button>
                      {follows && <ImportFollows />}
                    </div>
                  </div>
                  <Suspense fallback={<PageLoading />}>
                    <ExploreRows hideShorts={hideShorts || feedSettings.hide.homeShorts} homeRefresh={fresh} />
                  </Suspense>
                </section>
              )
              : empty
              ? (
                <p className='notice'>
                  {playlistsOnly ? 'No playlists under this filter.'
                    : hasFeedContent || uploads.hasUploads ? 'Filters hide everything on this page.' : 'No videos under this filter.'}
                </p>
              )
              : playlistsOnly
                ? (
                  <FeedGrid layout={layout} cardStyle={cardStyle}>
                    {visibleLists.map(list => <PlaylistCard key={list.id} {...list} channelName={list.channel?.name} />)}
                  </FeedGrid>
                )
              : (
                <VideoGrid
                  videos={uploads.videos}
                  shelf={(
                    <>
                      <ShortsShelf shorts={visibleShorts} />
                      {suggestion && (
                        <HomeTopicRow
                          label={suggestion.topic.label}
                          videos={suggestion.items}
                          showDuration={feedSettings.showDuration}
                          onAccept={() => decideTopic(suggestion.topic, true)}
                          onDismiss={() => decideTopic(suggestion.topic, false)}
                        />
                      )}
                      {(visiblePosts.length > 0 || visibleNewsShelves.length > 0) && (
                        <div
                          css={shelfStackStyle}
                          style={{ gridRow: suggestion ? 4 : (uploads.videos.length > 0 ? 2 : 1) + (visibleShorts.length > 0 ? 1 : 0) }}
                        >
                          {visiblePosts.length > 0 && (
                            <section className='community-posts' aria-label='Community posts'>
                              <h2>Community posts</h2>
                              <Rail label='community posts' count={visiblePosts.length} cardGutter>
                                {visiblePosts.map(post => (
                                  <PostCard key={post.id} post={post} variant='shelf' readMore={false} showCommentLink interactive />
                                ))}
                              </Rail>
                            </section>
                          )}
                          {visibleNewsShelves.map(shelf => (
                            <HomeNewsShelf
                              key={shelf.title}
                              title={shelf.title}
                              videos={shelf.videos}
                              showDuration={feedSettings.showDuration}
                              onDismiss={dismissNews}
                            />
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  fetching={uploads.waiting || (fetching && !hasVisibleContent)}
                  recommendable
                  layout={layout}
                  cardStyle={cardStyle}
                  showDuration={feedSettings.showDuration}
                  showDescription={cardStyle.descriptionLines > 0}
                  descriptionLines={cardStyle.descriptionLines}
                />
              )}
            {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
            {fetching && hasVisibleContent ? <p className='notice'>Loading more…</p> : undefined}
            {stalled && cursor && !fetching && !error && !uploads.alone
              ? <button type='button' className='load-more' onClick={onMore}>Load more</button>
              : undefined}
            {uploads.more ? <FeedSentinel key={uploads.shown} onVisible={uploads.more} /> : undefined}
            <FeedSentinel onVisible={onMore} disabled={fetching || !cursor || Boolean(error) || stalled || uploads.alone} />
          </>
        )}
      {showDisplayControls
        ? <FeedSettingsPanel surface='home' open={panelOpen} onClose={() => setPanelOpen(false)} />
        : undefined}
    </main>
  )
}

const HomePage = () => {
  useDocumentTitle()
  const session = useSession()
  const account = session.accounts.find(item => item.selected)
  const viewer = session.signedIn ? (account ? channelKey(account) : session.handle ?? 'viewer') : 'guest'
  const [refreshEpoch, setRefreshEpoch] = useState(0)
  useEffect(() => subscribeHomeRefresh(() => {
    scrollTo(0, 0)
    setRefreshEpoch(n => n + 1)
  }), [])
  // The first account check races the first Home page. Only a later change invalidates that page.
  const initialViewer = useRef<string>(undefined)
  if (session.ready) initialViewer.current ??= viewer
  const key = !session.ready || initialViewer.current === viewer ? 'initial' : viewer
  return <HomeContent key={`${key}:${refreshEpoch}`} signedIn={session.signedIn && session.ready} forceNetwork={refreshEpoch > 0} />
}

export default HomePage
