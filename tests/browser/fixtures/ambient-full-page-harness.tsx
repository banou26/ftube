import type { NotificationLevel } from '../../../src/generated/graphql'
import type { AmbientArea } from '../../../src/player/ambient-options'
import type { SourceApi } from '../../../src/sources/types'

import { css, Global } from '@emotion/react'
import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Client, fetchExchange, Provider } from 'urql'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'

import Guide from '../../../src/components/guide'
import Header from '../../../src/components/header'
import { createCache } from '../../../src/graphql'
import { AmbientBars, AmbientGlow, useFullPageAmbientActive, useWatchAmbientSurface } from '../../../src/player/ambient-glow'
import { PlayerFrame } from '../../../src/player/player-frame'
import { playerHost, setPlayerPaused, setTheater } from '../../../src/player/session'
import { playerStyle } from '../../../src/player/video-player'
import ShortsPage from '../../../src/routes/shorts'
import WatchPage from '../../../src/routes/watch'
import { applyTheme, DEFAULT_SETTINGS, updateSettings, useSetting } from '../../../src/settings'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

// These pixel comparisons supply their own neutral palette. Leave its CSS colors in control.
const harnessThemeStyles = css`
  :root {
    color-scheme: dark;
    --bg-base: #0f0f0f;
    --bg-subtle: #1f1f1f;
    --bg-elevated: #212121;
    --bg-menu: #282828;
    --bg-chip: #272727;
    --bg-chip-hover: #3f3f3f;
    --bg-selected: #272727;
    --bg-hover: rgba(255, 255, 255, 0.1);
    --bg-hover-strong: rgba(255, 255, 255, 0.15);
    --bg-inverse: #f1f1f1;
    --bg-inverse-hover: #ffffff;
    --border: #303030;
    --border-strong: #3f3f3f;
    --border-subtle: rgba(255, 255, 255, 0.2);
    --text-primary: #f1f1f1;
    --text-secondary: #aaaaaa;
    --text-tertiary: #717171;
    --text-inverse: #0f0f0f;
    --accent: #3ea6ff;
    --accent-focus: #1c62b9;
    --bg-scrim: rgba(0, 0, 0, 0.5);
    --header-height: 5.6rem;
    --header-bottom: calc(var(--fkn-inset-top, 0px) + var(--header-height));
    --guide-width: 24rem;
    --guide-mini-width: 7.2rem;
    --z-guide: 1000;
    --z-header: 2000;
    --z-drawer: 2100;
    --z-popup: 2200;
    --z-dialog: 2300;
    --z-toast: 2400;
    --ambient-theme-scale: 1;
    --ambient-glass-border: rgba(255, 255, 255, 0.24);
    --ambient-glass-text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
    --ambient-glass-icon-shadow: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5));
    --ambient-guide-active-bg: rgba(255, 255, 255, 0.14);
    --ambient-guide-active-hover-bg: rgba(255, 255, 255, 0.2);
  }

  :root[data-theme='light'] {
    color-scheme: light;
    --bg-base: #f9f9f9;
    --bg-subtle: #ffffff;
    --bg-elevated: #f2f2f2;
    --bg-menu: #ffffff;
    --bg-chip: #f2f2f2;
    --bg-chip-hover: #e5e5e5;
    --bg-selected: #e5e5e5;
    --bg-hover: rgba(0, 0, 0, 0.05);
    --bg-hover-strong: rgba(0, 0, 0, 0.1);
    --bg-inverse: #0f0f0f;
    --bg-inverse-hover: #000000;
    --border: #d9d9d9;
    --border-strong: #d9d9d9;
    --border-subtle: rgba(0, 0, 0, 0.1);
    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-tertiary: #909090;
    --text-inverse: #ffffff;
    --accent: #065fd4;
    --accent-focus: #065fd4;
    --ambient-theme-scale: 0.35;
    --ambient-glass-border: rgba(0, 0, 0, 0.22);
    --ambient-glass-text-shadow: 0 1px 2px rgba(255, 255, 255, 0.72);
    --ambient-glass-icon-shadow: drop-shadow(0 1px 2px rgba(255, 255, 255, 0.65));
    --ambient-guide-active-bg: rgba(0, 0, 0, 0.08);
    --ambient-guide-active-hover-bg: rgba(0, 0, 0, 0.13);
  }

  *,
  *::before,
  *::after {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  html {
    font-size: 62.5%;
  }

  body {
    background-color: var(--bg-base);
    color: var(--text-primary);
    font-size: 1.4rem;
  }
`

const appShellStyle = css`
  min-height: 100vh;

  .content {
    padding-top: var(--header-height);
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
`

const AVATAR_SVG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="#2563eb"/></svg>',
)

const buildSource = (options: {
  subscribed?: boolean
  notificationLevel?: NotificationLevel
  withChips?: boolean
  withComments?: boolean
  /** Each page of comments leads to one more, instead of the second leading to itself. */
  commentPages?: boolean
} = {}) => {
  let subscribed = options.subscribed ?? false
  let level: NotificationLevel = options.notificationLevel ?? 'PERSONALIZED'
  let likeStatus: 'LIKE' | 'DISLIKE' | 'INDIFFERENT' = 'INDIFFERENT'
  let watchLaterSaved = false
  const withChips = options.withChips ?? true
  const withComments = options.withComments ?? false
  const commentItems = withComments
    ? Array.from({ length: 24 }, (_, idx) => ({
        id: `comment-${idx + 1}`,
        author: { id: `UC-viewer-${idx + 1}`, name: `Viewer ${idx + 1}`, handle: `@viewer${idx + 1}` },
        text: `Ambient scroll legibility comment ${idx + 1} with crisp text below the player.`,
        runs: [{ text: `Ambient scroll legibility comment ${idx + 1} with crisp text below the player.` }],
        publishedText: `${idx + 1} hours ago`,
        likeCountText: String(idx + 5),
        replyCount: idx === 0 ? 2 : 0,
        repliesCursor: idx === 0 ? 'replies-cursor-1' : undefined,
        isPinned: false,
        isCreator: false,
      }))
    : []
  return {
    session: async () => ({ signedIn: true, name: 'Viewer', avatar: AVATAR_SVG, handle: '@viewer', accounts: [] }),
    subscribedChannels: async () => [],
    unseenNotificationCount: async () => 0,
    shorts: async () => ({
      items: [
        { id: 'short-1', poster: null, title: 'Ambient Short One' },
        { id: 'short-2', poster: null, title: 'Ambient Short Two' },
      ],
    }),
    watch: async (id: string) => ({
      id,
      title: id === 'short-1' ? 'Ambient Short One' : `Ambient Watch ${id}`,
      isLive: false,
      hasChatReplay: false,
      commentsHidden: !withComments,
      viewCountText: '240K views',
      shortViewCountText: '240K views',
      publishedDateText: 'Nov 15, 2026',
      relativeDateText: '2 weeks ago',
      hashtags: [],
      likeCount: 4200,
      likeCountText: '4.2K',
      likeStatus,
      commentCountText: '128',
      description: 'Ambient full-page test description.',
      descriptionRuns: [{ text: 'Ambient full-page test description.' }],
      channel: {
        id: 'UC-ambient',
        name: 'Ambient Studio',
        avatar: AVATAR_SVG,
        subscriberCountText: '180K subscribers',
        isSubscribed: subscribed,
        notificationLevel: level,
        isVerified: true,
      },
      related: [
        {
          id: 'rel-1',
          title: 'Related Ambient Clip 1',
          durationSeconds: 185,
          viewCount: '42K views',
          publishedText: '2 days ago',
          thumbnail: null,
          badges: [],
          channel: { id: 'UC-rel-1', name: 'Related One', isVerified: true },
        },
      ],
      relatedChips: withChips
        ? [
            { id: '', label: 'All', selected: true },
            { id: 'chip:ambient', label: 'Ambient', selected: false },
            { id: 'chip:visuals', label: 'Visuals', selected: false },
            { id: 'chip:color', label: 'Color Grading', selected: false },
            { id: 'chip:shaders', label: 'Shaders', selected: false },
            { id: 'chip:motion', label: 'Motion', selected: false },
            { id: 'chip:lighting', label: 'Lighting', selected: false },
            { id: 'chip:recent', label: 'Recently uploaded', selected: false },
          ]
        : [],
      chapters: [],
      heatmap: [],
      cardTeasers: [],
    }),
    relatedVideos: async () => ({ items: [], playlists: [] }),
    comments: async (_videoId: string, _sort?: string, cursor?: string) => ({
      items: commentItems,
      countText: withComments ? `${commentItems.length}` : undefined,
      cursor: withComments ? options.commentPages ? `page-${Number(cursor?.slice(5) ?? 1) + 1}` : 'more-comments' : undefined,
    }),
    playlists: async () => ({ items: [{ id: 'PL-1', title: 'Watch later', videoCountText: '1 video' }] }),
    playlist: async (id: string) => ({
      playlist: {
        id,
        isEditable: true,
        canReorder: true,
        videoCountText: watchLaterSaved ? '1 video' : '0 videos',
      },
      items: watchLaterSaved
        ? [{ setVideoId: 'sv-1', index: 0, video: { id: 'watch-ambient-1', title: 'Ambient Watch watch-ambient-1' } }]
        : [],
      cursor: undefined,
    }),
    channelTags: async () => [],
    addToPlaylist: async (playlistId: string) => {
      watchLaterSaved = true
      return { id: playlistId, title: 'Watch later', addedSetVideoId: 'sv-1' }
    },
    removeFromPlaylist: async (playlistId: string) => {
      watchLaterSaved = false
      return { id: playlistId, title: 'Watch later' }
    },
    setSubscribed: async (_channelId: string, next: boolean) => {
      subscribed = next
      return { id: 'UC-ambient', name: 'Ambient Studio', isSubscribed: next }
    },
    setNotificationLevel: async (_channelId: string, next: NotificationLevel) => {
      level = next
      return { id: 'UC-ambient', name: 'Ambient Studio', notificationLevel: next }
    },
    rateVideo: async (id: string, status: 'LIKE' | 'DISLIKE' | 'INDIFFERENT') => {
      likeStatus = status
      return { id, likeStatus: status }
    },
  } as unknown as SourceApi
}

const makeClient = (source: SourceApi, key: string) => {
  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  return new Client({
    url: `http://ambient-full-page-${key}.local/graphql`,
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
    preferGetMethod: false,
  })
}

export const mountShortsFullPageHarness = (options: {
  collapsed?: boolean
  theme?: 'dark' | 'light'
  ambientMode?: boolean
  ambientArea?: AmbientArea
  drawerOpen?: boolean
} = {}) => {
  localStorage.clear()
  updateSettings({
    ...DEFAULT_SETTINGS,
    customThemeColor: null,
    theme: options.theme ?? 'dark',
    guideCollapsed: options.collapsed ?? false,
    ambientMode: options.ambientMode ?? true,
    ambientArea: options.ambientArea ?? 'full-page',
    hideShorts: false,
  })
  applyTheme()
  history.replaceState(null, '', '/shorts/short-1')
  document.documentElement.dataset.engine = 'ready'

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-ambient-full-page-harness]').forEach(el => el.remove())

  const host = document.createElement('div')
  host.setAttribute('data-ambient-full-page-harness', 'shorts')
  document.body.append(host)

  const guideVariant = (options.collapsed ?? false) ? 'mini' as const : 'expanded' as const
  const client = makeClient(buildSource(), `shorts-${guideVariant}`)
  const { hook, searchHook } = memoryLocation({ path: '/shorts/short-1' })

  const Shell = () => {
    const fullPageAmbient = useFullPageAmbientActive()
    const hideShorts = useSetting('hideShorts')
    const [drawerOpen, setDrawerOpen] = useState(Boolean(options.drawerOpen))
    const transparentGuide = !hideShorts && fullPageAmbient
    return (
      <div css={appShellStyle}>
        <Header />
        <div className='content'>
          <Guide variant={guideVariant} transparent={transparentGuide} />
          {drawerOpen ? <Guide variant='drawer' onClose={() => setDrawerOpen(false)} /> : undefined}
          <div className={`page guide-${guideVariant}`}>
            <ShortsPage />
          </div>
        </div>
      </div>
    )
  }

  render(
    <Router hook={hook} searchHook={searchHook}>
      <Provider value={client}>
        <Global styles={harnessThemeStyles} />
        <Shell />
      </Provider>
    </Router>,
    host,
  )
}

export const mountWatchFullPageHarness = (options: {
  theme?: 'dark' | 'light'
  ambientMode?: boolean
  ambientArea?: AmbientArea
  subscribed?: boolean
  withChips?: boolean
  withComments?: boolean
  commentPages?: boolean
  color?: string
} = {}) => {
  localStorage.clear()
  updateSettings({
    ...DEFAULT_SETTINGS,
    customThemeColor: null,
    theme: options.theme ?? 'dark',
    ambientMode: options.ambientMode ?? true,
    ambientArea: options.ambientArea ?? 'full-page',
    ambientSpread: 140,
  })
  applyTheme()
  setTheater('default')
  setPlayerPaused(false)
  const videoId = 'watch-ambient-1'
  history.replaceState(null, '', `/watch?v=${videoId}`)
  document.documentElement.dataset.engine = 'ready'

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-ambient-full-page-harness]').forEach(el => el.remove())

  const host = document.createElement('div')
  host.setAttribute('data-ambient-full-page-harness', 'watch')
  document.body.append(host)

  const client = makeClient(
    buildSource({
      subscribed: options.subscribed ?? false,
      notificationLevel: 'PERSONALIZED',
      withChips: options.withChips ?? true,
      withComments: options.withComments ?? false,
      commentPages: options.commentPages,
    }),
    `watch-${videoId}-${options.withComments ? 'comments' : 'plain'}`,
  )
  const { hook, searchHook } = memoryLocation({ path: `/watch?v=${videoId}` })

  const WatchShell = () => {
    const ambientMode = useSetting('ambientMode')
    const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
    const portalRoot = playerHost()

    useEffect(() => {
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      const srcCanvas = document.createElement('canvas')
      srcCanvas.width = 160
      srcCanvas.height = 90
      const paint = () => {
        const ctx = srcCanvas.getContext('2d')!
        ctx.fillStyle = options.color ?? '#00ff44'
        ctx.fillRect(0, 0, srcCanvas.width, srcCanvas.height)
      }
      paint()
      const stream = srcCanvas.captureStream(10)
      video.srcObject = stream
      const timer = window.setInterval(paint, 120)
      void video.play().catch(() => {})
      setVideoEl(video)
      return () => {
        window.clearInterval(timer)
        for (const track of stream.getTracks()) track.stop()
      }
    }, [])

    return (
      <div css={appShellStyle}>
        <Header />
        <div className='content'>
          <div className='page'>
            <WatchPage />
          </div>
        </div>
        {createPortal(
          <>
            <AmbientGlow video={videoEl} enabled={ambientMode} fullscreen={false} docked={false} placement='watch' />
            <div style={{ position: 'relative', zIndex: 1, width: '100%', aspectRatio: '16 / 9', background: '#000', borderRadius: '1.2rem' }} />
          </>,
          portalRoot,
        )}
      </div>
    )
  }

  render(
    <Router hook={hook} searchHook={searchHook}>
      <Provider value={client}>
        <Global styles={harnessThemeStyles} />
        <WatchShell />
      </Provider>
    </Router>,
    host,
  )
}

declare global {
  interface Window {
    __setSeamVideoColors?: (left: string, right: string) => void
    __setSeamStageState?: (next: { hasFrame?: boolean, blocked?: boolean }) => void
  }
}

export const mountWatchHeaderSeamHarness = (options: {
  theme?: 'dark' | 'light'
  theater?: 'default' | 'theater' | 'fullscreen'
  ambientMode?: boolean
  ambientArea?: AmbientArea
  spread?: number
  signedIn?: boolean
  withComments?: boolean
  leftColor?: string
  rightColor?: string
} = {}) => {
  localStorage.clear()
  updateSettings({
    ...DEFAULT_SETTINGS,
    customThemeColor: null,
    theme: options.theme ?? 'dark',
    ambientMode: options.ambientMode ?? true,
    ambientArea: options.ambientArea ?? 'full-page',
    ambientSpread: options.spread ?? 100,
    suggestExtension: false,
  })
  applyTheme()
  setTheater(options.theater ?? 'theater')
  setPlayerPaused(false)
  const videoId = 'watch-seam-1'
  history.replaceState(null, '', `/watch?v=${videoId}`)
  document.documentElement.dataset.engine = 'ready'

  const app = document.getElementById('app')
  if (app) {
    render(null, app)
    app.hidden = true
  }
  document.querySelectorAll('[data-ambient-full-page-harness]').forEach(el => el.remove())

  const host = document.createElement('div')
  host.setAttribute('data-ambient-full-page-harness', 'watch-seam')
  document.body.append(host)

  const baseSource = buildSource({ subscribed: false, withChips: false, withComments: options.withComments })
  const signedIn = options.signedIn ?? true
  const source = signedIn
    ? baseSource
    : { ...baseSource, session: async () => ({ signedIn: false, accounts: [] }) } as unknown as SourceApi
  const client = makeClient(source, `watch-seam-${options.theme ?? 'dark'}-${options.theater ?? 'theater'}`)
  const { hook, searchHook } = memoryLocation({ path: `/watch?v=${videoId}` })

  const WatchSeamShell = () => {
    const ambientMode = useSetting('ambientMode')
    const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
    const [hasFrame, setHasFrame] = useState(false)
    const [hasFrameOverride, setHasFrameOverride] = useState<boolean | undefined>(undefined)
    const [blocked, setBlocked] = useState(false)
    const colorsRef = useRef({ left: options.leftColor ?? '#d96b14', right: options.rightColor ?? '#08b050' })
    const paintRef = useRef<() => void>(() => {})
    const portalRoot = playerHost()

    useEffect(() => {
      window.__setSeamVideoColors = (left: string, right: string) => {
        colorsRef.current = { left, right }
        paintRef.current()
      }
      window.__setSeamStageState = (next) => {
        if ('hasFrame' in next) setHasFrameOverride(next.hasFrame)
        if (next.blocked !== undefined) setBlocked(next.blocked)
      }
      return () => {
        delete window.__setSeamVideoColors
        delete window.__setSeamStageState
      }
    }, [])

    useEffect(() => {
      if (!videoEl) return
      const srcCanvas = document.createElement('canvas')
      srcCanvas.width = 160
      srcCanvas.height = 90
      const paint = () => {
        const { left, right } = colorsRef.current
        const ctx = srcCanvas.getContext('2d')!
        const gradient = ctx.createLinearGradient(0, 0, srcCanvas.width, 0)
        gradient.addColorStop(0, left)
        gradient.addColorStop(0.5, left)
        gradient.addColorStop(0.5, right)
        gradient.addColorStop(1, right)
        ctx.fillStyle = gradient
        ctx.fillRect(0, 0, srcCanvas.width, srcCanvas.height)
      }
      paintRef.current = paint
      paint()
      const stream = srcCanvas.captureStream(15)
      videoEl.srcObject = stream
      const onFrame = () => {
        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) setHasFrame(true)
      }
      videoEl.addEventListener('loadeddata', onFrame)
      videoEl.addEventListener('playing', onFrame)
      const timer = window.setInterval(paint, 120)
      void videoEl.play().catch(() => {})
      onFrame()
      return () => {
        window.clearInterval(timer)
        videoEl.removeEventListener('loadeddata', onFrame)
        videoEl.removeEventListener('playing', onFrame)
        for (const track of stream.getTracks()) track.stop()
      }
    }, [videoEl])

    const effectiveHasFrame = hasFrameOverride ?? hasFrame
    const { fullPageBackdrop, seamlessSurface } = useWatchAmbientSurface({
      ambientMode,
      docked: false,
      inDocumentPip: false,
      fullscreen: false,
      hasFrame: effectiveHasFrame,
      blocked,
    })

    return (
      <div css={appShellStyle}>
        <Header />
        <div className='content'>
          <div className='page'>
            <WatchPage />
          </div>
        </div>
        {createPortal(
          <>
            <AmbientGlow video={videoEl} enabled={ambientMode} fullscreen={false} docked={false} placement='watch' />
            <PlayerFrame
              details={{
                videoId,
                commentsHidden: !options.withComments,
                videos: [],
                onOpen: () => {},
                chapters: [],
                chapter: -1,
              }}
            >
              <div css={playerStyle} data-player-surface='' data-ambient-seamless={seamlessSurface ? 'true' : undefined}>
                <AmbientBars
                  video={videoEl}
                  enabled={ambientMode}
                  fullscreen={false}
                  docked={false}
                  hasFrame={effectiveHasFrame}
                  blocked={blocked}
                  fullPage={fullPageBackdrop}
                />
                <video ref={setVideoEl} muted playsInline />
              </div>
            </PlayerFrame>
          </>,
          portalRoot,
        )}
      </div>
    )
  }

  render(
    <Router hook={hook} searchHook={searchHook}>
      <Provider value={client}>
        <Global styles={harnessThemeStyles} />
        <WatchSeamShell />
      </Provider>
    </Router>,
    host,
  )
}
