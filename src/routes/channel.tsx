import type { TargetedKeyboardEvent, TargetedSubmitEvent } from 'preact'

import type { ChannelTab, ChannelViewQuery, CommunityPostsQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { ChevronDown, Users } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { tabStyle } from '../components/ui/choice-styles'
import { useDocumentTitle } from '../app'
import { DataFailure } from '../components/data-failure'
import { OpenOriginalOnceButton } from '../components/open-original-once'
import { FeedSettingsPanel } from '../components/feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from '../components/feed-view-controls'
import { GroupsButton } from '../components/groups-button'
import { PlaylistCard } from '../components/playlist-card'
import { PostCard } from '../components/post-card'
import { ShortsGrid } from '../components/shorts-grid'
import { SubscribeButton } from '../components/subscribe-button'
import { Menu, MenuItem } from '../components/ui/menu'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { VideoGrid } from '../components/video-grid'
import { EMPTY_PAGES_LIMIT, matchesBlockedKeywords, matchesFeedViewFilter, trailingEmptyPages } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { channelKey, useSession } from '../session'
import { useSetting } from '../settings'
import { CHANNEL_NOT_FOUND, CHANNEL_UNAVAILABLE } from '../sources/types'
import { getPreviousSubscriptionSeenAt, markSubscriptionSeen } from '../subscriptions/seen'
import { CHANNEL_ABOUT_QUERY, ChannelAbout } from './channel-about'
import { FeaturedChannels } from './channel-featured'
import { ChannelHeader, ChannelHeaderSkeleton } from './channel-header'
import { ChannelHome } from './channel-home'
import { ChannelSearchResults } from './channel-search'
import { Close, Search } from '../components/symbols'
import { orderChannelPosts, POST_ORDERS, type PostOrder } from './channel-posts'
import { visibleChannelShelves } from './channel-rows'
import { ChannelStore } from './channel-store'
import { CHANNEL_TAB_PATHS, focusChannelTab, revealChannelTab } from './channel-tabs'

type VideosPage = ChannelViewQuery['channel']['videos']
type PostsPage = CommunityPostsQuery['communityPosts'] | NonNullable<ChannelViewQuery['channel']['posts']>

const COMMUNITY_POSTS_QUERY = gql(`
  query CommunityPosts($channelId: ID!, $cursor: String) {
    communityPosts(channelId: $channelId, cursor: $cursor) {
      items {
        id
        text
        runs { text url videoId startSeconds browseId emojiUrl emojiLabel }
        publishedText
        voteCountText
        likeStatus
        actionsToken
        isCreator
        isMembersOnly
        membersOnlyLabel
        commentCountText
        commentCountLabel
        attachedImage
        attachedImages
        author { id name avatar isVerified isVerifiedArtist }
        attachedVideo {
          id
          title
          isShort
          descriptionSnippet
          thumbnail
          thumbnailSrcset
          durationSeconds
          viewCount
          publishedText
          channel { id name isVerified isVerifiedArtist }
        }
        poll {
          totalVotesText
          choices { text votePercentage image }
        }
      }
      cursor
    }
  }
`)

const CHANNEL_VIEW_QUERY = gql(`
  query ChannelView($id: ID!, $tab: ChannelTab, $sort: String, $filter: String, $query: String, $cursor: String) {
    channel(id: $id, tab: $tab, sort: $sort, filter: $filter, query: $query, cursor: $cursor) {
      channel {
        id
        name
        avatar
        handle
        subscriberCountText
        videoCountText
        banner
        description
        tags
        isSubscribed
        isOwnChannel
        notificationLevel
        isVerified
        isVerifiedArtist
        hasCommunityPage
        isLive
        liveVideoId
      }
      videos {
        items {
          id
          title
          description
          descriptionSnippet
          thumbnail
          thumbnailSrcset
          animatedThumbnail
          thumbnailBadge
          durationSeconds
          isMusic
          viewCount
          viewCountIcon
          publishedText
          metaDelimiter
          isLive
          isShort
          shortsSequence
          isUpcoming
          isMostRelevant
          progressPercent
          isMembersOnly
          badges
          byline { text isVerified isVerifiedArtist }
        }
        playlists {
          id
          title
          thumbnail
          videoCountText
          updatedText
          channel { id name }
        }
        cursor
      }
      availableTabs
      tab
      featuredChannels {
        id
        name
        avatar
        subscriberCountText
        handle
        isVerified
        isVerifiedArtist
      }
      sortOptions
      appliedSort
      sortMenu
      filterOptions
      appliedFilter
      home {
        featured {
          id
          title
          description
          descriptionRuns { text url videoId startSeconds browseId }
          thumbnail
          thumbnailSrcset
          durationSeconds
          isLive
          isMusic
          isUpcoming
          inlinePlayerParams
          viewCount
          publishedText
        }
        shelves {
          title
          subtitle
          url
          expandable
          uploads
          videos {
            id
            title
            description
            descriptionSnippet
            thumbnail
            thumbnailSrcset
            animatedThumbnail
            durationSeconds
            isMusic
            viewCount
            viewCountIcon
            publishedText
            metaDelimiter
            isLive
            isShort
            isUpcoming
            isMostRelevant
            progressPercent
            isMembersOnly
            badges
            channel { id name avatar isVerified isVerifiedArtist }
            byline { text isVerified isVerifiedArtist }
            collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
          }
          shorts {
            id
            title
            inlinePlayerParams
            thumbnail
            animatedThumbnail
            viewCount
            shortsSequence
          }
          playlists {
            id
            title
            thumbnail
            videoCountText
            updatedText
          }
          channels {
            id
            name
            avatar
            subscriberCountText
          }
          games {
            id
            title
            boxArt
            viewersText
          }
          posts {
            id
            text
            runs { text url videoId startSeconds browseId emojiUrl emojiLabel }
            publishedText
            voteCountText
            likeStatus
            actionsToken
            isCreator
            isMembersOnly
            membersOnlyLabel
            commentCountText
            commentCountLabel
            attachedImage
            attachedImages
            author { id name avatar isVerified isVerifiedArtist }
            attachedVideo {
              id
              title
              isShort
              descriptionSnippet
              thumbnail
              thumbnailSrcset
              durationSeconds
              viewCount
              publishedText
              channel { id name isVerified isVerifiedArtist }
            }
            poll {
              totalVotesText
              choices { text votePercentage image }
            }
          }
        }
        message
      }
      store {
        title
        scrolls
        products { title url thumbnail price priceNote merchant }
      }
      posts {
        items {
          id
          text
          runs { text url videoId startSeconds browseId emojiUrl emojiLabel }
          publishedText
          voteCountText
          likeStatus
          actionsToken
          isCreator
          isMembersOnly
          membersOnlyLabel
          commentCountText
          commentCountLabel
          attachedImage
          attachedImages
          author { id name avatar isVerified isVerifiedArtist }
          attachedVideo {
            id
            title
            isShort
            descriptionSnippet
            thumbnail
            thumbnailSrcset
            durationSeconds
            viewCount
            publishedText
            channel { id name isVerified isVerifiedArtist }
          }
          poll {
            totalVotesText
            choices { text votePercentage image }
          }
        }
        cursor
      }
    }
  }
`)

const TAB_LABELS: Record<ChannelTab, string> = {
  HOME: 'Home',
  VIDEOS: 'Videos',
  SHORTS: 'Shorts',
  LIVE: 'Live',
  RELEASES: 'Releases',
  PODCASTS: 'Podcasts',
  COURSES: 'Courses',
  SHOWS: 'Shows',
  PLAYLISTS: 'Playlists',
  COMMUNITY: 'Posts',
  STORE: 'Store',
  CHANNELS: 'Channels',
  ABOUT: 'About',
  SEARCH: 'Search',
}

const emptyMessageFor = (tab?: ChannelTab) => {
  if (tab === undefined || tab === 'VIDEOS' || tab === 'HOME') return 'This channel has no videos.'
  if (tab === 'SHORTS') return 'This channel has no shorts.'
  if (tab === 'LIVE') return 'This channel has no live streams.'
  return `This channel has nothing under ${TAB_LABELS[tab]}.`
}

const style = css`
  /* youtube.com widens the channel column in steps of one 214px row card, up
     to six of them, and centres it. Measured on youtube.com/@RickAstleyYT at
     1000 to 2560px wide, 2026-11-05. */
  width: max(min(100% - 3.2rem, 64.2rem), min(128.4rem, round(down, 100% - 4.8rem, 21.4rem)));
  margin: 0 auto;
  padding: 2.4rem 0;

  /* The rule is an inset shadow rather than a border so the active tab's
     underline can cover it inside the strip, which scrolls on a phone. */
  .tabs {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    min-width: 0;
    min-height: 4.8rem;
    margin-top: 1.2rem;
    box-shadow: inset 0 -1px var(--border-subtle);
  }

  .section-links {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    overflow-x: auto;
    gap: 2.4rem;
    scrollbar-width: none;
  }

  .section-links a:focus-visible { outline-offset: -2px; }

  .tab-skeleton {
    flex: none;
    width: 5.6rem;
    height: 1.6rem;
    border-radius: 0.4rem;
    background: var(--bg-elevated);
    animation: channel-skeleton-pulse 1.6s ease-in-out infinite;
  }

  .section-links::-webkit-scrollbar {
    display: none;
  }

  .tab {
    ${tabStyle}
    height: 4.8rem;
    font-size: 1.5rem;
  }

  .tab-icon, .tab-search button {
    flex: none;
    display: grid;
    place-items: center;
    width: 4rem;
    height: 4rem;
    background: transparent;
    border: none;
    border-radius: 50%;
    color: var(--text-primary);
    cursor: pointer;
  }

  .tab-icon:hover, .tab-search button:hover { background: var(--bg-hover); }
  .tab-search {
    flex: none;
    display: flex;
    align-items: center;
    width: min(30rem, 48%);
    border-bottom: 2px solid var(--brand);
    gap: 0.4rem;
    color: var(--text-secondary);
  }

  .tab-search input {
    flex: 1;
    min-width: 0;
    padding: 0.4rem 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.6rem;
  }

  @media (max-width: 720px) {
    .tabs:has(.tab-search) { flex-wrap: wrap; gap: 0; }
    .tabs:has(.tab-search) .section-links { flex: 1 0 100%; }
    .tab-search { width: 100%; padding-block: 0.4rem; }
  }

  /* Only rendered when the tab offers more than one ordering, so it never shows
     a single dead option next to itself. The labels are upstream's own and are
     already localized. */
  .feed-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.2rem 1.6rem;
    padding: 1.6rem 0 0;
  }

  .sorts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .sort {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .sort:hover {
    background: var(--bg-chip-hover);
  }

  .sort.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .sort.menu {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
  }

  .sort-skeleton {
    width: 7.2rem;
    background: var(--bg-elevated);
    pointer-events: none;
    animation: channel-skeleton-pulse 1.6s ease-in-out infinite;
  }

  .videos {
    margin-top: 2.4rem;
  }

  /* Five cards across a 1284px channel column (four at 1070px), matching
     youtube.com's Playlists grid density while collapsing cleanly on phones. */
  .playlist-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(21rem, 100%), 1fr));
    column-gap: 1.6rem;
    row-gap: 2.4rem;
  }

  .posts {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 1.6rem;
    max-width: 68rem;
  }

  .posts.grid {
    grid-template-columns: repeat(auto-fill, minmax(min(38rem, 100%), 1fr));
    max-width: none;
  }

  .posts .post {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .posts .post-footer { flex-wrap: wrap; }
  .posts .post-video { --compact-thumb-width: min(44%, 21rem); }
  .posts .post-images { grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); }

  .post-order-scope {
    color: var(--text-secondary);
    font-size: 1.3rem;
  }

  .post-skeleton {
    padding: 1.6rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    animation: channel-skeleton-pulse 1.6s ease-in-out infinite;
  }

  .post-skeleton-head {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .post-skeleton-avatar {
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    background: var(--bg-elevated);
  }

  .post-skeleton-bar {
    height: 1.4rem;
    border-radius: 0.4rem;
    background: var(--bg-elevated);
  }

  .post-skeleton-body {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .post-skeleton-footer {
    width: 12rem;
    height: 2rem;
    margin-top: 1.4rem;
    border-radius: 0.4rem;
    background: var(--bg-elevated);
  }

  .playlist-skeleton {
    min-width: 0;
    animation: channel-skeleton-pulse 1.6s ease-in-out infinite;
  }

  .playlist-skeleton-cover {
    margin-top: 0.6rem;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    background: var(--bg-elevated);
  }

  .playlist-skeleton-bar {
    height: 1.6rem;
    margin-top: 1.2rem;
    border-radius: 0.4rem;
    background: var(--bg-elevated);
  }

  .playlist-skeleton-bar.short {
    width: 60%;
    margin-top: 0.8rem;
  }

  @keyframes channel-skeleton-pulse {
    0%,
    100% {
      opacity: 1;
    }

    50% {
      opacity: 0.55;
    }
  }

  .status {
    margin-top: 2.4rem;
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

  /* youtube.com's 404 page, measured at 1280 px on 2026-11-10 */
  .not-found {
    margin-top: 16rem;
    text-align: center;
    font-size: 1.6rem;
    line-height: 1.8rem;
    color: var(--text-primary);
  }
`

const PostCardSkeleton = () => (
  <div className='post-skeleton' aria-hidden='true'>
    <div className='post-skeleton-head'>
      <div className='post-skeleton-avatar' />
      <div className='post-skeleton-bar' style={{ width: '16rem' }} />
    </div>
    <div className='post-skeleton-body'>
      <div className='post-skeleton-bar' style={{ width: '92%' }} />
      <div className='post-skeleton-bar' style={{ width: '78%' }} />
      <div className='post-skeleton-bar' style={{ width: '54%' }} />
    </div>
    <div className='post-skeleton-footer' />
  </div>
)

const PlaylistCardSkeleton = () => (
  <div className='playlist-skeleton' aria-hidden='true'>
    <div className='playlist-skeleton-cover' />
    <div className='playlist-skeleton-bar' />
    <div className='playlist-skeleton-bar short' />
  </div>
)

const SORTABLE_TABS = new Set<ChannelTab>(['VIDEOS', 'SHORTS', 'LIVE', 'PLAYLISTS'])
const PLAYLIST_TABS = new Set<ChannelTab>(['PLAYLISTS', 'SHOWS', 'RELEASES', 'PODCASTS', 'COURSES'])

const normalizeHandle = (value: string | null | undefined) =>
  value ? value.replace(/^@/, '').trim().toLowerCase() : undefined

/**
 * A channel at one of youtube.com's addresses for it. `id` is what the source resolves (a UC id, `@handle`, `c/<name>` or
 * `user/<name>`), `base` the address without a tab, and `tab` the one the address names.
 */
export const ChannelPage = ({ id, base, tab }: { id: string, base: string, tab?: ChannelTab }) => {
  const { signedIn, handle: sessionHandle, accounts } = useSession()
  const viewer = signedIn ? channelKey(accounts.find(account => account.selected) ?? {}) : undefined
  const enteredWith = useMemo(() => getPreviousSubscriptionSeenAt(id), [id, viewer])
  const search = useSearch()
  const urlParams = new URLSearchParams(search)
  const [location, navigate] = useLocation()
  const sort = urlParams.get('sort') ?? undefined
  const filter = urlParams.get('filter') ?? undefined
  const isSearch = tab === 'SEARCH'
  const channelQuery = isSearch ? urlParams.get('query')?.trim() || undefined : undefined
  // tab, sort, filter and in-channel query are part of the feed identity: switching any of them MUST restart paging
  const feedKey = `${id}|${tab ?? ''}|${sort ?? ''}|${filter ?? ''}|${channelQuery ?? ''}`
  const [loaded, setLoaded] = useState<{ id: string, pages: VideosPage[] }>({ id: feedKey, pages: [] })
  const pages = loaded.id === feedKey ? loaded.pages : []
  const [{ data: answer, error, fetching, operation }, reexecute] = useQuery({
    query: CHANNEL_VIEW_QUERY,
    variables: { id, tab, sort, filter, query: channelQuery, cursor: pages[pages.length - 1]?.cursor }
  })
  // a later page that failed answers with no data, which would take the header and tabs above the loaded pages with it
  const lastAnswer = useRef<{ key: string, data: typeof answer }>(undefined)
  if (answer) lastAnswer.current = { key: feedKey, data: answer }
  const data = answer ?? (pages.length > 0 && lastAnswer.current?.key === feedKey ? lastAnswer.current.data : undefined)
  const channel = data?.channel.channel
  const currentId = operation?.variables.id === id ? channel?.id : undefined
  const previousVisit = useMemo(() => currentId && currentId !== id
    ? getPreviousSubscriptionSeenAt(currentId)
    : enteredWith, [currentId, id, enteredWith, viewer])
  useEffect(() => {
    if (signedIn && currentId) markSubscriptionSeen(currentId)
  }, [signedIn, currentId])
  const unavailable = error?.graphQLErrors.find(entry => entry.message.startsWith(CHANNEL_UNAVAILABLE))
  const missing = error?.graphQLErrors.some(entry => entry.message === CHANNEL_NOT_FOUND) === true
  const page = data?.channel.videos
  const { items, cursor } = useInfiniteFeed({
    pages: page ? [...pages, page] : pages,
    key: video => video.id
  })
  const { items: playlists } = useInfiniteFeed({
    pages: (page ? [...pages, page] : pages).map(entry => ({ items: entry.playlists, cursor: entry.cursor })),
    key: playlist => playlist.id,
  })
  useDocumentTitle(channel?.name ?? 'Channel')
  const handle = channel?.handle
    ? channel.handle.startsWith('@') ? channel.handle : `@${channel.handle}`
    : undefined
  const activeHandle = normalizeHandle(sessionHandle)
  const isOwnChannel = channel?.isOwnChannel === true
    || (signedIn && Boolean(activeHandle) && activeHandle === normalizeHandle(channel?.handle))
  const metaParts = [handle, channel?.subscriberCountText, channel?.videoCountText]
    .filter(part => part != null && part.length > 0)
  const meta = metaParts.length > 0 ? metaParts.join(' • ') : undefined
  // youtube.com's tabs open under the channel's handle whichever address it was opened at
  const channelPath = channel ? handle ? `/${handle}` : `/channel/${channel.id}` : base

  const setView = (param: 'sort' | 'filter', value: string) => {
    const next = new URLSearchParams(search)
    if (next.get(param) === value) next.delete(param)
    else next.set(param, value)
    const rest = next.toString()
    navigate(rest ? `${location}?${rest}` : location)
  }

  const activeTab = data?.channel.tab
  const displayTab = activeTab ?? tab
  const aboutHref = `${channelPath}/about`
  const hasAbout = data?.channel.availableTabs.includes('ABOUT') === true
  // Share one About read between the banner and the full list of links.
  const [{ data: aboutData, error: aboutError, fetching: fetchingAbout, operation: aboutOperation }, reexecuteAbout] = useQuery({
    query: CHANNEL_ABOUT_QUERY,
    variables: { id },
    pause: !hasAbout,
  })
  const about = hasAbout && aboutOperation?.variables.id === id ? aboutData?.channelAbout ?? undefined : undefined
  const aboutPending = hasAbout && aboutData === undefined && !aboutError
  const available = data?.channel.availableTabs ?? []
  const hasSearch = isSearch || available.some(name => ['VIDEOS', 'SEARCH', 'COMMUNITY', 'PLAYLISTS'].includes(name))
  const currentSearch = isSearch && operation?.variables.id === id && operation.variables.tab === tab
    && operation.variables.query === channelQuery
  const searchButton = useRef<HTMLButtonElement>(null)
  const [searching, setSearching] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  // focused before the first paint, so the keystroke after the click lands in the box
  useLayoutEffect(() => {
    if (searching) searchRef.current?.focus()
  }, [searching])
  const closeSearch = () => {
    setSearching(false)
    if (isSearch) navigate(channelPath)
    else requestAnimationFrame(() => searchButton.current?.focus())
  }
  const onSearch = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = searchRef.current?.value.trim()
    if (!value) return
    setSearching(false)
    navigate(`${channelPath}/${CHANNEL_TAB_PATHS.SEARCH}?${new URLSearchParams({ query: value })}`)
  }

  const initialPosts = operation?.variables.id === id && operation.variables.tab === tab
    && operation.variables.sort === sort && operation.variables.filter === filter && operation.variables.query === channelQuery
    ? data?.channel.posts
    : undefined
  const [morePosts, setMorePosts] = useState<{ id: string, pages: PostsPage[], cursor?: string }>({ id: feedKey, pages: [] })
  const loadedPostPages = morePosts.id === feedKey ? morePosts.pages : []
  const requestedPostsCursor = morePosts.id === feedKey ? morePosts.cursor : undefined
  const [continuation, reexecutePosts] = useQuery({
    query: COMMUNITY_POSTS_QUERY,
    variables: { channelId: id, cursor: requestedPostsCursor },
    pause: !initialPosts || !requestedPostsCursor,
  })
  // urql retains the previous answer while a different channel or cursor loads.
  const currentContinuation = requestedPostsCursor && continuation.operation?.variables.channelId === id
    && continuation.operation.variables.cursor === requestedPostsCursor
  const nextPostPage = currentContinuation ? continuation.data?.communityPosts : undefined
  const postsError = currentContinuation ? continuation.error : undefined
  const postsFetching = continuation.fetching
  const { items: posts, cursor: postsCursor } = useInfiniteFeed({
    pages: [
      ...(initialPosts ? [initialPosts] : []),
      ...loadedPostPages,
      ...(nextPostPage ? [nextPostPage] : []),
    ],
    key: post => post.id,
  })

  const onMorePosts = () => {
    if (!postsCursor || postsFetching || fetching) return
    const nextLoaded = nextPostPage ? [...loadedPostPages, nextPostPage] : loadedPostPages
    setMorePosts({ id: feedKey, pages: nextLoaded, cursor: postsCursor })
  }

  const onMore = () => {
    if (!page?.cursor || fetching) return
    setLoaded({ id: feedKey, pages: pages[pages.length - 1] === page ? pages : [...pages, page] })
  }

  const showHeaderSkeleton = !channel && fetching && !error
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  const [panelOpen, setPanelOpen] = useState(false)
  const layout = feedSettings.layouts.channel
  const cardStyle = feedSettings.cardStyles[layout]
  const expectsSorts = tab !== undefined && SORTABLE_TABS.has(tab)
  const isPlaylistTab = displayTab !== undefined && PLAYLIST_TABS.has(displayTab)
  const isVideoGridTab = displayTab !== undefined
    && !isPlaylistTab
    && displayTab !== 'SHORTS'
    && displayTab !== 'COMMUNITY'
    && displayTab !== 'STORE'
    && displayTab !== 'HOME'
    && displayTab !== 'CHANNELS'
    && displayTab !== 'ABOUT'
  const videoPages = page && pages[pages.length - 1] !== page ? [...pages, page] : pages
  const keeps = (item: VideosPage['items'][number]) => {
    const scoped = channel ? { ...item, channel } : item
    return displayTab === 'SHORTS'
      ? !matchesBlockedKeywords(scoped, feedSettings.blockedKeywords)
      : matchesFeedViewFilter(scoped, feedSettings, hideShorts, undefined, { ignoreBlockedChannels: true })
  }
  const visibleItems = items.filter(keeps)
  const stalled = !isPlaylistTab && trailingEmptyPages(videoPages, keeps) >= EMPTY_PAGES_LIMIT
  const filteredOut = items.length > 0 && visibleItems.length === 0
  const effectiveDescriptionLines = cardStyle.descriptionLines > 0
    ? cardStyle.descriptionLines
    : layout === 'grid' && displayTab === 'VIDEOS' && feedSettings.showChannelDescriptions
      ? 2
      : 0
  const showDescriptionsOnTab = isVideoGridTab && effectiveDescriptionLines > 0
  const hasSortControls = (data?.channel.sortOptions.length ?? 0) > 1 || (data?.channel.filterOptions.length ?? 0) > 0
  const showPostControls = displayTab === 'COMMUNITY' && posts.length > 0
  const localPostOrder = showPostControls && !hasSortControls
  const [chosenOrder, setChosenOrder] = useState<{ key: string, order: PostOrder }>()
  const postOrder = localPostOrder && chosenOrder?.key === feedKey ? chosenOrder.order : 'Latest'
  const showToolbar = !isSearch && (hasSortControls || (!data && fetching && !error && expectsSorts) || isVideoGridTab || showPostControls)
  const visibleHome = data?.channel.home
    ? { ...data.channel.home, shelves: visibleChannelShelves(data.channel.home.shelves, hideShorts, feedSettings, { ignoreBlockedChannels: true }) }
    : undefined

  return (
    <main css={style}>
      {channel
        ? (
          <ChannelHeader
            channel={channel}
            meta={meta}
            aboutHref={hasAbout ? aboutHref : undefined}
            links={about?.links}
            pending={aboutPending}
          >
            {channel.hasCommunityPage
              ? (
                <Link href={`${channelPath}/community`} className='owner-action'>
                  <Users size={16} strokeWidth={1.75} />
                  Community
                </Link>
              )
              : undefined}
            {isOwnChannel
              ? (
                <>
                  <a
                    className='owner-action'
                    href={`https://studio.youtube.com/channel/${encodeURIComponent(channel.id)}/editing`}
                    target='_blank'
                    rel='noreferrer noopener'
                  >
                    Customize channel
                  </a>
                  <a
                    className='owner-action'
                    href={`https://studio.youtube.com/channel/${encodeURIComponent(channel.id)}/videos`}
                    target='_blank'
                    rel='noreferrer noopener'
                  >
                    Manage videos
                  </a>
                </>
              )
              : (
                <>
                  <GroupsButton
                    channel={{ id: channel.id, name: channel.name, avatar: channel.avatar ?? undefined }}
                    hints={{ handle: channel.handle, description: channel.description, tags: channel.tags ?? undefined, isVerifiedArtist: channel.isVerifiedArtist }}
                  />
                  <SubscribeButton
                    channel={channel}
                    subscribed={channel.isSubscribed}
                    notificationLevel={channel.notificationLevel}
                  />
                </>
              )}
          </ChannelHeader>
        )
        : showHeaderSkeleton
          ? <ChannelHeaderSkeleton />
          : undefined}
      {missing
        ? (
          <div className='not-found'>
            <p>This page isn't available. Sorry about that.</p>
            <p>Try searching for something else.</p>
            <OpenOriginalOnceButton />
          </div>
        )
        : undefined}
      {unavailable ? (
        <div className='not-found'>
          <p className='status'>{unavailable.message.slice(CHANNEL_UNAVAILABLE.length)}</p>
          <OpenOriginalOnceButton />
        </div>
      ) : undefined}
      {error && !missing && !unavailable && !fetching && pages.length === 0 ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
      {!missing && !unavailable && (!error || Boolean(data))
        ? (
          <nav className='tabs' aria-label='Channel sections'>
            <div className='section-links'>
              {!data && fetching && !error
                ? Array.from({ length: 6 }, (_, index) => <span key={index} className='tab-skeleton' aria-hidden='true' />)
                : undefined}
              {(data?.channel.availableTabs ?? []).filter(available => available !== 'SEARCH' && (!hideShorts || available !== 'SHORTS')).map(available => {
                const active = !isSearch && available === data?.channel.tab
                return (
                  <Link
                    key={available}
                    ref={active ? revealChannelTab : undefined}
                    onKeyDown={focusChannelTab}
                    href={`${channelPath}/${CHANNEL_TAB_PATHS[available]}`}
                    className={active ? 'tab active' : 'tab'}
                    aria-current={active ? 'page' : undefined}
                  >
                    {TAB_LABELS[available]}
                  </Link>
                )
              })}
            </div>
            {hasSearch && (searching || isSearch)
              ? (
                <form className='tab-search' onSubmit={onSearch}>
                  <button type='submit' aria-label='Search channel'><Search size={21} /></button>
                  <input
                    key={channelQuery}
                    ref={searchRef}
                    type='search'
                    placeholder='Search this channel'
                    aria-label='Search this channel'
                    defaultValue={channelQuery}
                    onKeyDown={(event: TargetedKeyboardEvent<HTMLInputElement>) => {
                      if (event.key !== 'Escape') return
                      event.preventDefault()
                      event.stopPropagation()
                      closeSearch()
                    }}
                  />
                  <button type='button' aria-label='Close channel search' onClick={closeSearch}><Close size={20} /></button>
                </form>
              )
              : hasSearch
                ? (
                  <button ref={searchButton} type='button' className='tab-icon' aria-label='Search' title='Search this channel' onClick={() => setSearching(true)}>
                    <Search size={22} />
                  </button>
                )
                : undefined}
          </nav>
        )
        : undefined}
      {showToolbar
        ? (
          <div className='feed-toolbar'>
            {localPostOrder && (
              <div className='sorts' role='group' aria-label='Post order'>
                {POST_ORDERS.map(order => (
                  <button
                    type='button'
                    key={order}
                    className={order === postOrder ? 'sort active' : 'sort'}
                    aria-pressed={order === postOrder}
                    onClick={() => setChosenOrder({ key: feedKey, order })}
                  >
                    {order}
                  </button>
                ))}
              </div>
            )}
            {localPostOrder && postOrder !== 'Latest' && postsCursor
              ? <span className='post-order-scope' role='status'>Loaded posts only</span>
              : undefined}
            {hasSortControls
              ? (
                <div className='sorts'>
                  {data?.channel.sortMenu
                    ? (
                      <Menu
                        label='Sort by'
                        align='start'
                        trigger={
                          <button type='button' className='sort menu'>
                            {data.channel.appliedSort ?? data.channel.sortOptions[0]}
                            <ChevronDown size={20} strokeWidth={1.5} />
                          </button>
                        }
                      >
                        {data.channel.sortOptions.map(option => (
                          <MenuItem
                            key={option}
                            label={option}
                            onSelect={() => {
                              if (option !== (data.channel.appliedSort ?? data.channel.sortOptions[0])) setView('sort', option)
                            }}
                          />
                        ))}
                      </Menu>
                    )
                    : data?.channel.sortOptions.map(option => {
                      const active = option === (data.channel.appliedSort ?? data.channel.sortOptions[0])
                      return (
                        <button
                          key={option}
                          type='button'
                          className={active ? 'sort active' : 'sort'}
                          aria-pressed={active}
                          onClick={() => setView('sort', option)}
                        >
                          {option}
                        </button>
                      )
                    })}
                  {data?.channel.filterOptions.map(option => {
                    const active = option === data.channel.appliedFilter
                    return (
                      <button
                        key={option}
                        type='button'
                        className={active ? 'sort active' : 'sort'}
                        aria-pressed={active}
                        onClick={() => setView('filter', option)}
                      >
                        {option}
                      </button>
                    )
                  })}
                </div>
              )
              : !data && fetching && !error && expectsSorts
                ? (
                  <div className='sorts' aria-hidden='true'>
                    <span className='sort sort-skeleton' />
                    <span className='sort sort-skeleton' />
                    <span className='sort sort-skeleton' />
                  </div>
                )
                : undefined}
            {showPostControls && <FeedViewButtons surface='posts' />}
            {isVideoGridTab ? <FeedFilterChips /> : undefined}
            {isVideoGridTab
              ? (
                <FeedViewButtons
                  surface='channel'
                  panelOpen={panelOpen}
                  onTogglePanel={() => setPanelOpen(open => !open)}
                />
              )
              : undefined}
          </div>
        )
        : undefined}
      {isSearch
        ? !channelQuery
          ? <p className='status'>Enter a search term.</p>
          : currentSearch && channel
            ? <ChannelSearchResults
                key={feedKey}
                channel={channel}
                query={channelQuery}
                available={available}
                native={activeTab === 'SEARCH' ? items : []}
                playlists={activeTab === 'SEARCH' ? playlists : []}
                main={{
                  label: 'results',
                  fetching,
                  more: cursor && !error && !fetching ? onMore : undefined,
                  retry: error && pages.length ? () => reexecute({ requestPolicy: 'network-only' }) : undefined,
                }}
              />
            : fetching ? <p className='status'>Searching this channel…</p> : undefined
        : displayTab === 'COMMUNITY'
        ? (
          <div className='videos'>
            <div className={`posts ${feedSettings.layouts.posts}`}>
              {orderChannelPosts(posts, postOrder).map(post => <PostCard key={post.id} post={post} />)}
              {(fetching && posts.length === 0 && !error) || postsFetching
                ? Array.from({ length: posts.length === 0 ? 3 : 1 }, (_, index) => (
                  <PostCardSkeleton key={`post-skeleton-${index}`} />
                ))
                : undefined}
            </div>
            {postsError && !postsFetching
              ? <DataFailure error={postsError} reexecute={reexecutePosts} />
              : data && !fetching && !postsFetching && !error && !postsError && posts.length === 0
                ? <p className='status'>This channel has no posts.</p>
                : undefined}
            <FeedSentinel onVisible={onMorePosts} disabled={fetching || postsFetching || Boolean(postsError) || !postsCursor} />
          </div>
        )
        : displayTab === 'ABOUT'
          ? channel && (
            <>
              <ChannelAbout channel={channel} about={about} pending={fetchingAbout} />
              {aboutError && !fetchingAbout ? <DataFailure error={aboutError} reexecute={reexecuteAbout} /> : undefined}
            </>
          )
        : displayTab === 'CHANNELS'
          ? <FeaturedChannels channels={data?.channel.featuredChannels ?? []} />
        : activeTab === 'STORE' && data?.channel.store
          ? (
            <div className='videos'>
              <ChannelStore shelves={data.channel.store} />
              {data.channel.store.length === 0 ? <p className='status'>{emptyMessageFor('STORE')}</p> : undefined}
            </div>
          )
          : activeTab === 'HOME' && visibleHome
          ? (
            <div className='videos'>
              <ChannelHome
                home={visibleHome}
                interactive
                visit={viewer && currentId && channel && !isOwnChannel && (channel.isSubscribed || previousVisit !== undefined)
                  ? { channel, viewer, previousVisit }
                  : undefined}
              />
              {!visibleHome.featured && visibleHome.shelves.length === 0
                ? <p className='status'>{visibleHome.message ?? emptyMessageFor('HOME')}</p>
                : undefined}
            </div>
          )
          : (
              <>
                <div className='videos'>
                  {displayTab === 'SHORTS'
                    ? <ShortsGrid shorts={visibleItems} fetching={fetching && !error} />
                    : visibleItems.length > 0 || (fetching && !error && !isPlaylistTab)
                      ? (
                        <VideoGrid
                          videos={visibleItems}
                          fetching={fetching && !error && !isPlaylistTab && visibleItems.length === 0}
                          variant='channel'
                          layout={layout}
                          cardStyle={cardStyle}
                          showDuration={feedSettings.showDuration}
                          showDescription={showDescriptionsOnTab}
                          descriptionLines={effectiveDescriptionLines}
                        />
                      )
                      : undefined}
                  {playlists.length > 0
                    ? (
                      <div className='playlist-grid'>
                        {playlists.map(playlist => (
                          <PlaylistCard
                            key={playlist.id}
                            id={playlist.id}
                            title={playlist.title}
                            thumbnail={playlist.thumbnail}
                            videoCountText={playlist.videoCountText}
                            updatedText={playlist.updatedText}
                            channelName={activeTab === 'SHOWS' ? playlist.channel?.name : undefined}
                          />
                        ))}
                      </div>
                    )
                    : fetching && !error && isPlaylistTab && visibleItems.length === 0
                      ? (
                        <div className='playlist-grid' aria-hidden='true'>
                          {Array.from({ length: 10 }, (_, index) => <PlaylistCardSkeleton key={index} />)}
                        </div>
                      )
                      : undefined}
                  {data && !fetching && !error && visibleItems.length === 0 && playlists.length === 0 && (stalled || !cursor)
                    ? <p className='status'>{filteredOut ? 'Filters hide everything on this page.' : emptyMessageFor(tab)}</p>
                    : undefined}
                </div>
                {fetching && visibleItems.length > 0 ? <p className='status'>Loading more…</p> : undefined}
                {error && !fetching && pages.length > 0 ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
                {!isPlaylistTab && stalled && cursor && !fetching && !error
                  ? <button type='button' className='load-more' onClick={onMore}>Load more</button>
                  : undefined}
                <FeedSentinel onVisible={onMore} disabled={fetching || Boolean(error) || !cursor || stalled} />
              </>
            )}
      <FeedSettingsPanel surface='channel' open={panelOpen} onClose={() => setPanelOpen(false)} />
    </main>
  )
}

export default ChannelPage
