import type { ComponentChildren } from 'preact'
import type { EmbedPageProps } from './routes/embed'

import { css } from '@emotion/react'
import { Suspense } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Redirect, Route, Router, Switch, useLocation, useSearch } from 'wouter'
import { navigate as browserNavigate, type BrowserLocationHook } from 'wouter/use-browser-location'

import { cameBack } from './back-navigation'
import { InterfaceProvider, interfacesEnabled, useInterfaces } from './interfaces/entry'
import { safeDecode } from './components/format'
import Guide from './components/guide'
import Header from './components/header'
import { lazyRoute } from './components/lazy-route'
import { PageBackdrop } from './components/page-backdrop'
import { PHONE_VIEWPORT, PhoneNavigation, useExploreSwipe } from './components/phone-navigation'
import { RESUMED_INVITE } from './party/store'
import { useParty } from './party/use-party'
import { useTruncatedTooltips } from './components/truncated-title'
import { leaveFromPage } from './components/ui/back-closes'
import { clearOfCamera } from './components/ui/clear-of-camera'
import ErrorBoundary, { PlayerErrorBoundary } from './components/ui/error-boundary'
import { KeyboardNavigationHost } from './navigation/keyboard-nav'
import { InboxPreferences } from './notifications/preferences'
import { useMountedEmbedState } from './player/embed-package'
import { isEmbedPath, parseEmbedRoute } from './player/embed-params'
import { watchRedirectHref } from './player/links'
import { PlayerPlace } from './player/player-place'
import {
  useEasterEggOverlay,
} from './easter-egg/header-bridge'
import {
  closeInPageMiniplayer,
  isExplicitMiniplayerDock,
  isPlayerDestination,
  shouldCloseMiniplayerForAnchor,
  usePlayerSession,
} from './player/session'
import { channelPlace } from './routes/channel-tabs'
import HomePage from './routes/home'
import NotFound from './routes/not-found'
import { useFullPageAmbientActive } from './player/ambient-glow'
import { awaitAnswer, onStartupMilestone } from './perf'
import { getSettings, updateSettings, useSetting } from './settings'
import { isPageBackgroundActive, pageBackgroundScopeForPath } from './theme/background'
import { useBackgroundImage } from './theme/background-storage'

// HomePage is deliberately static while every other route is lazy: routing the landing page through Suspense would put a chunk fetch in front of the very first paint, the one navigation with no previous page to keep showing
const ChannelPage = lazyRoute(() => import('./routes/channel'))
const ChannelCommunityPage = lazyRoute(() => import('./routes/channel-community'))
const ChannelLivePage = lazyRoute(() => import('./routes/channel-live'))
const ClipPage = lazyRoute(() => import('./routes/clip'))
const DownloadsPage = lazyRoute(() => import('./routes/downloads'))
const EasterEggPage = lazyRoute(() => import('./routes/easter-egg'))
const EasterEggOverlay = lazyRoute(() => import('./easter-egg/overlay'))
// both at once: an embed that plays by itself needs the player as soon as its page
const EmbedPage = lazyRoute(async () => {
  const [{ EmbedPage: Page }, { EmbedPlayer }] = await Promise.all([import('./routes/embed'), import('./player/embed-player')])
  return { default: (props: Omit<EmbedPageProps, 'Player'>) => <Page {...props} Player={EmbedPlayer} /> }
})
const ExplorePage = lazyRoute(() => import('./routes/explore'))
const FeedChannelsPage = lazyRoute(() => import('./routes/feed-channels'))
const FeedClipsPage = lazyRoute(() => import('./routes/feed-clips'))
const FeedGroupsPage = lazyRoute(() => import('./routes/feed-groups'))
const FeedHistoryPage = lazyRoute(() => import('./routes/feed-history'))
const FeedHypePage = lazyRoute(() => import('./routes/feed-hype'))
const FeedPlaylistsPage = lazyRoute(() => import('./routes/feed-playlists'))
const FeedSubscriptionsPage = lazyRoute(() => import('./routes/feed-subscriptions'))
const FeedYouPage = lazyRoute(() => import('./routes/feed-you'))
const GroupPage = lazyRoute(() => import('./routes/group'))
const HashtagPage = lazyRoute(() => import('./routes/hashtag'))
const PartyChat = lazyRoute(() => import('./components/party-chat'))
const PartyChatOverlay = lazyRoute(() => import('./components/party-chat-overlay'))
const PartyPage = lazyRoute(() => import('./routes/party'))
const PartySync = lazyRoute(() => import('./components/party-sync'))
const PersistentPlayer = lazyRoute(() => import('./player/persistent-player'))
const PlaylistPage = lazyRoute(() => import('./routes/playlist'))
const PostPage = lazyRoute(() => import('./routes/post'))
const PrivacyPage = lazyRoute(() => import('./routes/privacy'))
const SearchPage = lazyRoute(() => import('./routes/search'))
const SettingsPage = lazyRoute(() => import('./routes/settings'))
const AccountPage = lazyRoute(() => import('./routes/account'))
const ShortsBrowse = lazyRoute(() => import('./routes/shorts-browse'))
const ShortsPage = lazyRoute(() => import('./routes/shorts'))
const SignInPage = lazyRoute(() => import('./routes/signin'))
const WatchPage = lazyRoute(() => import('./routes/watch'))

const style = css`
  position: relative;
  isolation: isolate;
  min-height: calc(100vh - var(--fkn-inset-top, 0px));

  /* On Windows a scrollbar takes room, which the page would move into as a window opens over it and takes the scrollbar
     away. Its room is kept free all the time, since Chrome takes it off vw as long as it is kept, but not from what fills
     the screen. */
  html:has(&):not(:has(:fullscreen)) {
    scrollbar-gutter: stable;
  }

  .content {
    ${clearOfCamera}
    padding-top: var(--header-height);
    padding-bottom: var(--phone-bottom-inset);
  }

  @media ${PHONE_VIEWPORT} {
    .page :where(a, button, input, textarea, select, [tabindex]):focus-visible {
      scroll-margin-bottom: calc(var(--phone-bottom-inset) + 2.4rem);
    }
  }

  .page {
    min-width: 0;
    outline: none;
  }

  .page.guide-expanded {
    margin-left: var(--guide-width);
  }

  .page.guide-mini {
    margin-left: var(--guide-mini-width);
  }

  /* Drop the desktop gutter on the first narrow frame, before the media
     query listener unmounts the desktop Guide. */
  @media ${PHONE_VIEWPORT} {
    .page.guide-expanded, .page.guide-mini { margin-left: 0; }
  }

  /* Deliberately blank rather than a spinner. Chunks are local and resolve in
     a frame or two, and a spinner that flashes on every navigation reads as
     the app being slower than it is. */
  .route-loading {
    min-height: 60vh;
  }
`

const BASE_TITLE = 'FTube'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export const useDocumentTitle = (title?: string, restoreTitle = BASE_TITLE) => {
  useEffect(() => {
    if (title === undefined) return
    document.title = `${title} - ${BASE_TITLE}`
  }, [title])
  // restores on UNMOUNT only: a cleanup keyed on the title would race a route whose title arrives late
  useEffect(() => () => {
    document.title = restoreTitle
  }, [])
}

// kept out of the route identity: a position or clip exit is not a navigation, and remounting would kill playback
const POSITION_PARAMS = ['t', 'start', 'end']

// The player rewrites its path as slides scroll. Only the grid needs a separate saved scroll position.
const collapsePath = (pathname: string, search: string) =>
  pathname.startsWith('/shorts/') || (pathname === '/shorts' && new URLSearchParams(search).get('play') === '1')
    ? '/shorts/viewer' : pathname

const routeKeyOf = (pathname: string, search: string) => {
  const path = collapsePath(pathname, search)
  // Settings keeps the sidebar and search field mounted across section changes.
  if (path === '/settings') return path
  const params = new URLSearchParams(search)
  for (const param of POSITION_PARAMS) params.delete(param)
  if (path === '/shorts/viewer') params.delete('play')
  const rest = params.toString()
  return rest ? `${path}?${rest}` : path
}

const SearchRedirect = ({ query }: { query: string }) => (
  <Redirect to={`/results?${new URLSearchParams({ search_query: query })}`} replace />
)

// an embed's `start` is the watch page's `t`, and `/embed/videoseries?list=<id>` is the embed of a whole playlist
const WatchRedirect = ({ videoId }: { videoId: string }) => (
  <Redirect to={`${watchRedirectHref(videoId, useSearch())}${window.location.hash}`} replace />
)

// youtube.com leads to its front page from here where no video is named
const WatchRoute = () => {
  const params = new URLSearchParams(useSearch())
  if (params.get('v')) return <WatchPage />
  const list = params.get('list')
  return <Redirect to={list ? `/playlist?${new URLSearchParams({ list })}` : '/'} replace />
}

const ShortsRoute = ({ videoId }: { videoId?: string }) => {
  const hideShorts = useSetting('hideShorts')
  const search = useSearch()
  const playing = Boolean(videoId) || new URLSearchParams(search).get('play') === '1'
  // Keep the loaded grid only for a viewer who came through it. A direct clip must never start a browse request.
  const browsed = useRef(false)
  if (hideShorts) return videoId ? <WatchRedirect videoId={videoId} /> : <Redirect to='/' replace />
  if (!playing) browsed.current = true
  return (
    <>
      {browsed.current && <ShortsBrowse active={!playing} />}
      {playing && <Suspense fallback={<div className='route-loading' />}><ShortsPage /></Suspense>}
    </>
  )
}

const HashtagRoute = ({ tag, tab }: { tag: string, tab?: string }) => {
  const hideShorts = useSetting('hideShorts')
  const search = useSearch()
  const rest = `${search ? `?${search}` : ''}${window.location.hash}`
  const raw = safeDecode(tag)
  const decoded = raw.trim().replace(/^#/, '')
  if (!decoded) return <NotFound />
  const canonical = decoded.toLowerCase()
  const encoded = encodeURIComponent(canonical)
  if (tab === undefined) {
    if (raw !== canonical) return <Redirect to={`/hashtag/${encoded}${rest}`} replace />
    return <HashtagPage tag={canonical} tab='ALL' />
  }
  if (safeDecode(tab).toLowerCase() === 'shorts') {
    if (hideShorts) return <Redirect to={`/hashtag/${encoded}${rest}`} replace />
    if (raw !== canonical || tab !== 'shorts') return <Redirect to={`/hashtag/${encoded}/shorts${rest}`} replace />
    return <HashtagPage tag={canonical} tab='SHORTS' />
  }
  return <NotFound />
}

// `base` is the channel's address as given (`/@handle`, `/channel/<id>`, `/c/<name>` or `/user/<name>`) and `word` the
// tab's word after it
const ChannelRoute = ({ id, base, word }: { id: string, base: string, word?: string }) => {
  const hideShorts = useSetting('hideShorts')
  const place = channelPlace({ base, word, search: useSearch(), hash: window.location.hash, hideShorts })
  if (!place) return <NotFound />
  if ('redirect' in place) return <Redirect to={place.redirect} replace />
  if (place.tab === 'community') return <ChannelCommunityPage id={id} base={base} />
  if (place.tab === 'live') return <ChannelLivePage id={id} base={base} />
  return <ChannelPage id={id} base={base} tab={place.tab} />
}

/** Whether a CSS media query matches, kept current as the window changes. */
export const useMediaQuery = (query: string) => {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const onChange = () => setMatches(media.matches)
    media.addEventListener('change', onChange)
    setMatches(media.matches)
    return () => media.removeEventListener('change', onChange)
  }, [query])
  return matches
}

// Only the feed that opened a post stays mounted. A URL alone cannot recreate
// its continuation pages, open text, horizontal rails or temporary filters.
type PostSource = {
  post: string
  path: string
  search: string
  key: string
  title: string
  trigger: HTMLElement
  shelf?: { track: HTMLElement, left: number }
}

/** In place of a page, or of a part of one, whose code is on its way. */
export const PageLoading = () => {
  useEffect(awaitAnswer, [])
  return <div className='route-loading' />
}

/** The player lives outside the pages, since it has to survive a change of them. Its code waits for a page that plays, or until the page is there. */
const Player = ({ phone }: { phone: boolean }) => {
  const [location] = useLocation()
  const search = useSearch()
  const { videoId } = usePlayerSession()
  const [answered, setAnswered] = useState(false)
  useEffect(() => onStartupMilestone('answered', () => setAnswered(true)), [])
  const started = useRef(false)
  started.current ||= answered || Boolean(videoId) || isPlayerDestination(location)
  // where i leaves the watch page for, as youtube.com returns to the page the video was opened from
  const lastPage = useRef('/')
  useEffect(() => {
    if (!location.startsWith('/watch') && !location.startsWith('/shorts/') && location !== '/easter-egg') {
      lastPage.current = search ? `${location}?${search}` : location
    }
  }, [location, search])
  if (!started.current) return null
  return (
    <PlayerErrorBoundary place={(line: ComponentChildren) => <PlayerPlace>{line}</PlayerPlace>}>
      <Suspense fallback={<PlayerPlace />}><PersistentPlayer phone={phone} lastPage={lastPage} /></Suspense>
    </PlayerErrorBoundary>
  )
}

const MainApp = () => {
  useTruncatedTooltips()
  const ui = useInterfaces()
  const [location, navigate] = useLocation()
  const search = useSearch()
  const partyState = useParty()
  const mountPartySync = Boolean(RESUMED_INVITE) || partyState.status !== 'idle' || location === '/party'
  const mountPartyChat = partyState.status === 'active' || partyState.status === 'joining'
  const route = routeKeyOf(location, search)
  // Keep the search controls mounted across filter changes. History still saves the scroll offset for each URL.
  const contentKey = location === '/results' ? `/results?${new URLSearchParams(search).get('search_query') ?? ''}`
    : location === '/shorts' || location.startsWith('/shorts/') ? '/shorts' : route
  const [collapsed, setCollapsed] = useState(() => getSettings().guideCollapsed)
  const [drawer, setDrawer] = useState<'menu' | 'explore'>()
  const narrow = useMediaQuery('(max-width: 1312px)')
  const tiny = useMediaQuery(PHONE_VIEWPORT)
  const shortViewport = useMediaQuery('(max-height: 440px)')
  const theater = useSetting('theater')
  const currentRoute = useRef(route)
  const offsets = useRef(new Map<string, number>())
  const pageRef = useRef<HTMLDivElement>(null)
  const postSource = useRef<PostSource | undefined>(undefined)
  const source = postSource.current?.post === location ? postSource.current : undefined
  // Forward can notify a nested router before this component, briefly replacing
  // the feed with the post. Give the subtree one snapshot, still encoded for wouter.
  const pagePath = source?.path ?? window.location.pathname
  const pageSearch = source?.search ?? window.location.search
  const usePageLocation = useCallback<BrowserLocationHook>(() => [pagePath, browserNavigate], [pagePath])
  const usePageSearch = useCallback(() => pageSearch, [pageSearch])

  const isWatch = location.startsWith('/watch')
  const overlayOnly = isWatch || tiny || location === '/settings'
  const guideVariant = overlayOnly ? undefined : collapsed || narrow ? 'mini' as const : 'expanded' as const
  const hideShorts = useSetting('hideShorts')
  const fullPageAmbient = useFullPageAmbientActive()
  const isShorts = !hideShorts && collapsePath(location, search) === '/shorts/viewer'
  const guideTransparent = Boolean(guideVariant && isShorts && fullPageAmbient)
  const pageBackground = useSetting('pageBackground')
  const bgScope = pageBackgroundScopeForPath(location)
  const bgImage = useBackgroundImage(pageBackground.kind === 'image' ? pageBackground.imageId : undefined)
  const backdropActive = isPageBackgroundActive(pageBackground, bgScope, bgImage.status)
  const easterEggOverlay = useEasterEggOverlay()
  const showPhoneBar = tiny && !easterEggOverlay.open && location !== '/easter-egg'
    && !((isWatch || isShorts) && shortViewport) && !(isWatch && theater === 'fullscreen')

  useLayoutEffect(() => {
    const root = document.documentElement
    if (backdropActive) root.dataset.pageBackdrop = 'true'
    else delete root.dataset.pageBackdrop
    return () => {
      delete root.dataset.pageBackdrop
    }
  }, [backdropActive])

  useEffect(() => {
    history.scrollRestoration = 'manual'
    const onScroll = () => offsets.current.set(currentRoute.current, scrollY)
    addEventListener('scroll', onScroll, { passive: true })
    return () => removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const onDocumentClickCapture = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      const href = anchor.getAttribute('href')
      if (href && /^\/post\/[\w-]+$/.test(href) && !location.startsWith('/post/') && !anchor.target) {
        // The shelf menu is portaled and disappears when its link is activated.
        const trigger = anchor.matches('[role="menuitem"]')
          ? pageRef.current?.querySelector<HTMLElement>('.post-more[aria-expanded="true"]') : anchor
        if (trigger?.closest('article.post')) {
          offsets.current.set(currentRoute.current, scrollY)
          const track = trigger.closest<HTMLElement>('.track')
          postSource.current = {
            post: href, path: window.location.pathname, search: window.location.search,
            key: contentKey, title: document.title, trigger,
            shelf: track ? { track, left: track.scrollLeft } : undefined,
          }
        }
      }
      if (getSettings().logoClosesMiniplayer && shouldCloseMiniplayerForAnchor(anchor, window.location)) closeInPageMiniplayer()
    }
    document.addEventListener('click', onDocumentClickCapture, { capture: true })
    return () => document.removeEventListener('click', onDocumentClickCapture, { capture: true })
  }, [location, contentKey])

  useLayoutEffect(() => {
    if (currentRoute.current === route) return
    currentRoute.current = route
    setDrawer(undefined)
    if (
      getSettings().logoClosesMiniplayer
      && !isExplicitMiniplayerDock()
      && !isPlayerDestination(location)
    ) {
      closeInPageMiniplayer()
    }
    const origin = postSource.current
    const returning = origin && !source && cameBack() && origin.path === window.location.pathname && origin.search === window.location.search
    if (!source && !returning) postSource.current = undefined
    const restored = cameBack() ? offsets.current.get(route) : undefined
    scrollTo(0, restored ?? 0)
    if (returning && origin.trigger.isConnected) {
      origin.shelf?.track.scrollTo({ left: origin.shelf.left, behavior: 'instant' })
      origin.trigger.focus({ preventScroll: true })
    }
  }, [route, location])

  const onMenu = useCallback(() => {
    if (overlayOnly || narrow) {
      setDrawer(open => open ? undefined : 'menu')
      return
    }
    setCollapsed(value => updateSettings({ guideCollapsed: !value }).guideCollapsed)
  }, [overlayOnly, narrow])
  const closeDrawer = useCallback(() => setDrawer(undefined), [])
  const openExplore = useCallback(() => setDrawer('explore'), [])
  useExploreSwipe(pageRef, !ui?.previewing && showPhoneBar && !drawer && !isWatch && !isShorts, openExplore)

  // youtube.com's Skip navigation lands on the page's first control, or on the page itself when it has none
  const onSkip = useCallback(() => {
    const page = pageRef.current
    if (!page) return
    const first = [...page.querySelectorAll<HTMLElement>(FOCUSABLE)].find(element => element.checkVisibility({ visibilityProperty: true }))
    if (first) {
      first.focus()
      return
    }
    // focusable only until it loses the focus: a page that is always focusable takes the focus on every click in it,
    // and the next Tab then goes back to its first control instead of on from the click
    page.tabIndex = -1
    page.addEventListener('blur', () => page.removeAttribute('tabindex'), { once: true })
    page.focus()
  }, [])

  const pageClass = guideVariant ? `page guide-${guideVariant}` : 'page'
  const builtIn = !ui?.active && (
    <>
      <PageBackdrop
        background={pageBackground}
        scope={bgScope}
        imageUrl={bgImage.url}
        imageStatus={bgImage.status}
      />
      <Header onMenu={onMenu} onSkip={onSkip} />
      <div className='content'>
        {guideVariant ? <Guide variant={guideVariant} transparent={guideTransparent} /> : undefined}
        <div ref={source ? undefined : pageRef} className={pageClass} hidden={!!source} inert={!!source}>
          <ErrorBoundary key={source?.key ?? contentKey}>
            <Suspense fallback={<PageLoading />}>
            <Router hook={usePageLocation} searchHook={usePageSearch} aroundNav={leaveFromPage}>
            <Switch>
              <Route path='/' component={HomePage} />
              <Route path='/results' component={SearchPage} />
              <Route path='/watch' component={WatchRoute} />
              <Route path='/playlist' component={PlaylistPage} />
              <Route path='/shorts/:videoId?'>{(params: { videoId?: string }) => <ShortsRoute videoId={params.videoId} />}</Route>
              <Route path='/feed/subscriptions' component={FeedSubscriptionsPage} />
              <Route path='/feed/channels' component={FeedChannelsPage} />
              <Route path='/feed/explore' component={ExplorePage} />
              <Route path='/feed/history' component={FeedHistoryPage} />
              <Route path='/feed/hype' component={FeedHypePage} />
              <Route path='/feed/playlists' component={FeedPlaylistsPage} />
              <Route path='/feed/clips' component={FeedClipsPage} />
              <Route path='/feed/you' component={FeedYouPage} />
              <Route path='/feed/library'>{() => <Redirect to={`/feed/you${window.location.search}${window.location.hash}`} replace />}</Route>
              {/* before the generic two-segment route below, which would answer /feed/groups with Not found */}
              <Route path='/feed/groups' component={FeedGroupsPage} />
              <Route path='/feed/groups/:id' component={GroupPage} />
              <Route path='/channel/:channelId/:tab?'>
                {(params: { channelId: string, tab?: string }) => <ChannelRoute id={params.channelId} base={`/channel/${params.channelId}`} word={params.tab} />}
              </Route>
              <Route path='/settings' component={SettingsPage} />
              <Route path='/downloads' component={DownloadsPage} />
              <Route path='/easter-egg' component={EasterEggPage} />
              <Route path='/privacy' component={PrivacyPage} />
              <Route path='/party' component={PartyPage} />
              <Route path='/account' component={AccountPage} />
              <Route path='/signin' component={SignInPage} />
              <Route path='/search/:query'>
                {(params: { query: string }) => <SearchRedirect query={safeDecode(params.query)} />}
              </Route>
              {/* youtube.com's hashtag page lists videos and Shorts tagged with it */}
              <Route path='/hashtag/:tag/:tab?'>
                {(params: { tag: string, tab?: string }) => <HashtagRoute tag={params.tag} tab={params.tab} />}
              </Route>
              <Route path='/watch/:videoId'>{(params: { videoId: string }) => <WatchRedirect videoId={params.videoId} />}</Route>
              {/* legacy YouTube video path */}
              <Route path='/v/:videoId'>{(params: { videoId: string }) => <WatchRedirect videoId={params.videoId} />}</Route>
              {/* the link youtube.com's Share button gives for a live stream */}
              <Route path='/live/:videoId'>{(params: { videoId: string }) => <WatchRedirect videoId={params.videoId} />}</Route>
              <Route path='/c/:name/:tab?'>
                {(params: { name: string, tab?: string }) => <ChannelRoute id={`c/${params.name}`} base={`/c/${params.name}`} word={params.tab} />}
              </Route>
              <Route path='/user/:name/:tab?'>
                {(params: { name: string, tab?: string }) => <ChannelRoute id={`user/${params.name}`} base={`/user/${params.name}`} word={params.tab} />}
              </Route>
              {/* youtube.com's Gaming topic channel, as the guide's Explore links it */}
              <Route path='/gaming'><Redirect to='/channel/UCOpNcN46UbXVtpKMrmU4Abg' replace /></Route>
              <Route path='/post/:postId' component={PostPage} />
              <Route path='/clip/:id'>{(params: { id: string }) => <ClipPage id={safeDecode(params.id)} />}</Route>
              {/* claims the first segment because wouter's parser never matches `/@:handle`, so it MUST stay declared after every real single- and two-segment route: Switch takes the first match, and this can then only see paths nothing else wanted */}
              <Route path='/:segment/:tab?'>
                {({ segment = '', tab }: { segment?: string, tab?: string }) => segment.startsWith('@')
                  ? <ChannelRoute id={segment} base={`/${segment}`} word={tab} />
                  // a youtu.be link whose site was changed for this one
                  : !tab && /^[\w-]{11}$/.test(segment)
                    ? <WatchRedirect videoId={segment} />
                    : <NotFound />}
              </Route>
              <Route component={NotFound} />
            </Switch>
            </Router>
            </Suspense>
          </ErrorBoundary>
        </div>
        {source && (
          <div ref={pageRef} className={pageClass}>
            <ErrorBoundary key={contentKey}>
              <Suspense fallback={<div className='route-loading' />}>
                <PostPage params={{ postId: location.slice('/post/'.length) }} sourceTitle={source.title} />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}
      </div>
      <PhoneNavigation path={location} hideShorts={hideShorts} hidden={!showPhoneBar} />
      {(overlayOnly || narrow) && drawer ? <Guide variant='drawer' onClose={closeDrawer} focusExplore={drawer === 'explore'} /> : undefined}
    </>
  )
  return (
    <div css={style} data-page-backdrop={backdropActive ? 'true' : undefined}>
      {builtIn}
      <Player phone={tiny} />
      {easterEggOverlay.open && location !== '/easter-egg' ? <Suspense fallback={null}><EasterEggOverlay /></Suspense> : undefined}
      {!ui?.previewing && <KeyboardNavigationHost location={location} navigate={navigate} pageRef={pageRef} onOpenGuide={onMenu} />}
      {mountPartySync ? <Suspense fallback={null}><PartySync /></Suspense> : undefined}
      {mountPartyChat ? (
        <Suspense fallback={null}>
          <PartyChat />
          <PartyChatOverlay />
        </Suspense>
      ) : undefined}
    </div>
  )
}

const StandbyEmbed = () => {
  useEffect(() => {
    const docStyle = document.documentElement.style
    const bodyStyle = document.body.style
    const prevDocOverflow = docStyle.overflow
    const prevBodyOverflow = bodyStyle.overflow
    const prevBodyMargin = bodyStyle.margin
    const prevDocBg = docStyle.background
    const prevBodyBg = bodyStyle.background
    const prevColorScheme = docStyle.colorScheme
    docStyle.overflow = 'hidden'
    bodyStyle.overflow = 'hidden'
    bodyStyle.margin = '0'
    docStyle.background = 'transparent'
    bodyStyle.background = 'transparent'
    docStyle.colorScheme = 'normal'
    return () => {
      docStyle.overflow = prevDocOverflow
      bodyStyle.overflow = prevBodyOverflow
      bodyStyle.margin = prevBodyMargin
      docStyle.background = prevDocBg
      bodyStyle.background = prevBodyBg
      docStyle.colorScheme = prevColorScheme
    }
  }, [])
  return <div data-embed-root='true' data-embed-standby='true' style={{ position: 'fixed', inset: 0, background: 'transparent' }} />
}

export const App = () => {
  const [location] = useLocation()
  const search = useSearch()
  const mountedEmbed = useMountedEmbedState()
  if (mountedEmbed.active) {
    if (!mountedEmbed.route) return <StandbyEmbed />
    const route = mountedEmbed.route
    const bg = parseEmbedRoute(route.pathname, route.search).background === 'transparent' ? 'transparent' : '#000'
    return (
      <PlayerErrorBoundary key={`${mountedEmbed.sessionId}:${route.openId}`}>
        <Suspense fallback={<div data-embed-root='true' data-embed-loading='true' style={{ position: 'fixed', inset: 0, background: bg }} />}>
          <EmbedPage
            pathname={route.pathname}
            search={route.search}
            openId={route.openId}
            packageBridge={mountedEmbed.bridge}
          />
        </Suspense>
      </PlayerErrorBoundary>
    )
  }
  if (isEmbedPath(location)) {
    const bg = parseEmbedRoute(location, search).background === 'transparent' ? 'transparent' : '#000'
    return (
      <PlayerErrorBoundary key={`${location}${search}`}>
        <Suspense fallback={<div data-embed-root='true' data-embed-loading='true' style={{ position: 'fixed', inset: 0, background: bg }} />}>
          <EmbedPage pathname={location} search={search} />
        </Suspense>
      </PlayerErrorBoundary>
    )
  }
  return <InboxPreferences>{interfacesEnabled ? <InterfaceProvider><MainApp /></InterfaceProvider> : <MainApp />}</InboxPreferences>
}

export default App
