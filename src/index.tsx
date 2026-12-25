import './fonts/roboto.css'

import { css, Global } from '@emotion/react'
import { render } from 'preact'
import { lazy, Suspense } from 'preact/compat'
import { Provider } from 'urql'
import { Router } from 'wouter'

import App from './app'
import { storageFull } from './account/kept'
import { leaveFromPage, startBackCloses } from './components/ui/back-closes'
import Toasts, { showToast } from './components/ui/toast'
import { getDownloads, isDownloadActive, useDownloadDialogTarget } from './downloads/store'
import { client } from './graphql'
import { startGroupSync } from './groups/sync-live'
import type { Milestone } from './perf'
import { markStartup, onStartupMilestone } from './perf'
import { startEngine } from './engine/client'
import { warmAgentHost } from './engine/agent-host'
import { readLastPlayer } from './engine/last-player'
import { armEarlyPlayerPrefetch, hasActiveVideoPlayback, setShellUpdateTakenHandler } from './engine/platform'
import { cleanUpScramjet } from './engine/scramjet-cleanup'
import { looksForSavedSignIn } from './engine/saved-sign-in'
import { canReloadForSession, setSessionRecoveryHandler } from './engine/session-recovery'
import { endSharedSignIn, playAsNobody, readSignedIn } from './engine/signed-in'
import { freeLine, GIVE_UP_MS, lineIsBusy, noteStart } from './engine/slow-start'
import { stepEnabled } from './engine/step-flag'
import { safeDecode } from './components/format'
import { isSandboxHostname } from './origins'
import { cardParamsIn } from './player/card-params'
import { startIn } from './player/places'
import {
  activateMountedEmbedStandby,
  getMountedEmbedState,
  isMountedPackageBoot,
  setMountedEmbedOpenHook,
  startEmbedPackageHost,
} from './player/embed-package'
import { isEmbedPath, parseEmbedRoute } from './player/embed-params'
import { pathOfShare, watchIn } from './player/links'
import { prefetchPlayback, warmShaka } from './player/prefetch'
import { getPlayerSession, openPlayer } from './player/session'
import { applyTheme, getSettings, subscribeSettings, watchDeviceTheme } from './settings'
import { signIn } from './sign-in'
import { setSource } from './sources/runtime'
import { BRAND_BLACK, BRAND_YELLOW } from './theme/palette'
import { bindUndoShortcut } from './undo'
import { lazyCodeList, reloadPage, warmLazyCode, watchCodeList } from './warm-code'

const globalStyles = css`
  /* Dark is the base palette; the light block below overrides only what
     changes. 'Device' is resolved to one of the two in JS rather than by a
     media query, so an explicit choice always wins without a specificity
     fight. Inverse tokens are the pair that swaps between themes (the active
     chip is a light pill in dark mode and a dark pill in light mode), so they
     must stay distinct from --bg-base / --text-primary. */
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
    --card-hover-alpha: 0.22;
    --bg-input: #121212;
    --bg-input-button: #222222;
    --bg-inverse: #f1f1f1;
    --bg-inverse-hover: #ffffff;

    --border: #303030;
    --border-strong: #3f3f3f;
    --border-subtle: rgba(255, 255, 255, 0.2);

    --text-primary: #f1f1f1;
    --text-secondary: #aaaaaa;
    --text-tertiary: #717171;
    --text-placeholder: #888888;
    --text-inverse: #0f0f0f;

    --accent: #3ea6ff;
    --accent-hover: rgba(62, 166, 255, 0.15);
    --accent-focus: #1c62b9;
    --accent-inverse: #065fd4;
    /* youtube.com's chapter time pills, opaque so the line joining them stops at each */
    --accent-tint: #263850;
    /* the time of the transcript line playing, from the palette of youtube.com's answer for g6Die8gVFn0 (2026-11-10),
       which varies a little from video to video */
    --transcript-tint: rgba(69, 118, 201, 0.169);
    --transcript-tint-text: #acbedd;
    --danger: #f28b82;
    --membership: #2ba640;

    --shadow-menu: 0 0.4rem 3.2rem rgba(0, 0, 0, 0.4);

    /* Theme-invariant on purpose, so the light block below must NOT override
       them: anything drawn over a thumbnail or the video surface sits on media
       rather than on the page. */
    --live: #e1002d;
    /* Black on a light ground and yellow on a dark one, since yellow has a contrast of 1.6 on white. A surface that is
       dark in both themes, such as a video, says color-scheme: dark. A theme color that somebody chose (theme/palette.ts)
       takes the place of all four. */
    --brand: var(--theme-color, light-dark(${BRAND_BLACK}, ${BRAND_YELLOW}));
    --brand-ink: var(--theme-color-ink, light-dark(${BRAND_YELLOW}, ${BRAND_BLACK}));
    --action-fill: light-dark(${BRAND_BLACK}, ${BRAND_YELLOW});
    --action-ink: light-dark(${BRAND_YELLOW}, ${BRAND_BLACK});
    --bg-scrim: rgba(0, 0, 0, 0.5);
    --bg-badge: rgba(0, 0, 0, 0.8);
    --text-on-media: #ffffff;

    --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

    --header-height: 5.6rem;
    /* FKN's bar in its Docked mode pushes the page down: @fkn/lib then sets html's margin-top and --fkn-inset-top on
       the root (40 px, 48 px at 620 px wide or less), and in no other mode. The fixed header starts below it, so
       anything placed under the header uses this rather than --header-height. */
    --header-bottom: calc(var(--fkn-inset-top, 0px) + var(--header-height));
    --phone-bottom-inset: var(--phone-bar-height, 0px);
    --guide-width: 24rem;
    --guide-mini-width: 7.2rem;

    --z-easter-egg: 900;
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

  :root:has(aside[data-collapsed='true'][data-miniplayer-aspect]) {
    --phone-player-height: 5.6rem;
    --phone-player-bottom: var(--phone-bar-height, var(--phone-keyboard-height, env(safe-area-inset-bottom, 0px)));
    --phone-bottom-inset: calc(var(--phone-player-bottom) + var(--phone-player-height));
  }

  /* The page is #f9f9f9 rather than white so that raised surfaces (menus,
     dialogs, cards) can be white and still read as raised. Every --bg-* pair
     that meets in one rule (a surface and its hover, a track and its ring)
     must resolve to different values here: dark has eight distinct surface
     greys to separate them, and collapsing them all onto white is what makes
     hover states and card edges silently vanish in light mode. */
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
    --card-hover-alpha: 0.13;
    --bg-input: #ffffff;
    --bg-input-button: #f8f8f8;
    --bg-inverse: #0f0f0f;
    --bg-inverse-hover: #000000;

    --shadow-menu: 0 0.2rem 1.2rem rgba(0, 0, 0, 0.15);

    --border: #d9d9d9;
    --border-strong: #d9d9d9;
    --border-subtle: rgba(0, 0, 0, 0.1);

    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-tertiary: #909090;
    --text-placeholder: #909090;
    --text-inverse: #ffffff;

    --accent: #065fd4;
    --accent-hover: rgba(6, 95, 212, 0.1);
    --accent-focus: #065fd4;
    --accent-inverse: #3ea6ff;
    --accent-tint: #def1ff;
    --transcript-tint: rgba(69, 118, 201, 0.129);
    --transcript-tint-text: #3a4d6e;
    --danger: #c5221f;
    --membership: #107516;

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

  * {
    scrollbar-width: thin;
    scrollbar-color: var(--text-tertiary) transparent;
  }

  /* less the margin FKN's Docked bar puts above it, or every page would scroll by that much */
  html {
    font-size: 62.5%;
    min-height: calc(100% - var(--fkn-inset-top, 0px));
    /* Safari on an iPhone otherwise enlarges long texts when the phone is turned on its side */
    text-size-adjust: 100%;
  }

  /* Safari on an iPhone enlarges the page for a field with smaller letters, and leaves it so */
  @media (pointer: coarse) {
    input, textarea, select { font-size: 1.6rem !important; }
  }

  body,
  #app {
    min-height: 100%;
  }

  body {
    font-family: 'Roboto', Arial, sans-serif;
    font-size: 1.4rem;
    background-color: var(--bg-base);
    color: var(--text-primary);
  }

  /* Match the weight of the rounded glyphs without changing filled or emphasis marks. */
  :where(svg.lucide[stroke-width^='1.']) { stroke-width: 2; }

  /* A title that is read from the right stands where the others do, beside its picture, rather than at the far end of a wide row. */
  :where([dir='auto']:dir(rtl)) {
    width: fit-content;
    max-width: 100%;
  }

  button,
  input {
    font: inherit;
  }

  a {
    color: inherit;
    text-decoration: none;
  }

  ul {
    list-style: none;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  [data-kb-card='true'] {
    scroll-margin-top: calc(var(--header-bottom) + 6.4rem);
    scroll-margin-bottom: 2.4rem;
    scroll-margin-inline: 2.4rem;
  }

  [data-kb-card='true'][data-kb-nav-focus='true'] {
    border-radius: 1.2rem;
  }

  [data-kb-nav-focus='true'] {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    scroll-margin-top: calc(var(--header-bottom) + 6.4rem);
    scroll-margin-bottom: 2.4rem;
    scroll-margin-inline: 2.4rem;
  }
`

// Before the first render so the page never paints the wrong theme and flashes, and replaces FKN Sandbox title.
if (!document.title || document.title === 'FKN Sandbox') document.title = 'FTube'
// what another app shares opens as if its link had been opened, and Back does not lead here
if (location.pathname === '/share') history.replaceState(null, '', pathOfShare(location.search) ?? '/')
const bootPath = location.pathname
const bootEmbed = isEmbedPath(bootPath)
const bootMountedPackage = isMountedPackageBoot()
const bootEmbedSurface = bootEmbed || bootMountedPackage
const bootEmbedConfig = bootEmbed ? parseEmbedRoute(bootPath, location.search) : undefined
if (bootMountedPackage || bootEmbedConfig?.chromeless) playAsNobody()
applyTheme()
watchDeviceTheme()
if (bootMountedPackage) {
  document.documentElement.style.background = 'transparent'
  document.body.style.background = 'transparent'
  activateMountedEmbedStandby()
}
const busyForReload = () => hasActiveVideoPlayback()
  || Boolean(getPlayerSession().videoId)
  || getDownloads().some(isDownloadActive)

setSessionRecoveryHandler(() => {
  if (bootEmbedSurface) return
  const editing = document.activeElement?.matches('input, textarea, [contenteditable="true"]')
    || document.querySelector('dialog[open], [role="dialog"]')
  if (!editing && !busyForReload() && canReloadForSession()) {
    void reloadPage()
    return
  }
  showToast('YouTube session available.', { label: 'Reload', onAction: reloadPage }, { durationMs: Number.POSITIVE_INFINITY })
})

// until December 2026 a sign-in was in the jar that every fkn.app app shares, and FTube's own starts empty
if (!bootEmbedSurface && endSharedSignIn()) {
  showToast('Sign in to YouTube again.', { label: 'Sign in', onAction: signIn }, { durationMs: 60_000 })
}

void storageFull.then(() => showToast('Your browser’s storage is full'))

let shellUpdatePending = false
setShellUpdateTakenHandler(() => {
  if (bootMountedPackage) return
  if (!busyForReload()) {
    void reloadPage()
    return
  }
  if (shellUpdatePending) return
  shellUpdatePending = true
  showToast('FKN updated. Reload when ready.', { label: 'Reload', onAction: reloadPage }, { durationMs: Number.POSITIVE_INFINITY })
})
if (!bootEmbedSurface) {
  bindUndoShortcut()
  startBackCloses()
}

const root = document.createElement('div')
root.id = 'app'
document.body.appendChild(root)
const isPlayerBootRoute = bootPath.startsWith('/watch')
  || bootPath.startsWith('/shorts/')
  || (bootPath === '/shorts' && new URLSearchParams(location.search).get('play') === '1' && !getSettings().hideShorts)
const isHomeBootRoute = !bootEmbedSurface && bootPath === '/'
const isBrowseBootRoute = !bootEmbedSurface
  && !isPlayerBootRoute
  && bootPath !== '/privacy'
  && bootPath !== '/settings'
if (
  isPlayerBootRoute
  || bootMountedPackage
  || (bootEmbed && bootEmbedConfig?.videoId && (bootEmbedConfig.autoplay || bootEmbedConfig.chromeless))
) {
  void warmShaka().catch(() => {})
}
const bootVideoId = bootPath === '/watch' && !cardParamsIn(history.state)
  ? (new URLSearchParams(location.search).get('v') ?? undefined)
  : bootPath.startsWith('/shorts/')
    ? (safeDecode(bootPath.slice('/shorts/'.length).split('/')[0] ?? '') || undefined)
    : bootEmbed && bootEmbedConfig?.videoId && (bootEmbedConfig.autoplay || bootEmbedConfig.chromeless)
      ? bootEmbedConfig.videoId
      : undefined
if (bootVideoId && !readSignedIn()) {
  const lastPlayer = readLastPlayer()
  // in FKN's sandbox the engine asks, once it is there
  if (lastPlayer?.directSafe && stepEnabled('direct') && !isSandboxHostname(location.hostname)) armEarlyPlayerPrefetch(bootVideoId, lastPlayer.signatureTimestamp)
}

let readySource: Awaited<ReturnType<typeof startEngine>> | undefined
let pendingMountedVideoId: string | undefined
let postBrowseWarmTriggered = false

if (bootMountedPackage) {
  setMountedEmbedOpenHook((options) => {
    if (options.videoId && (options.autoplay || options.chromeless)) {
      void warmShaka().catch(() => {})
      if (readySource) prefetchPlayback(options.videoId)
      else pendingMountedVideoId = options.videoId
    }
  })
  void startEmbedPackageHost()
}

const scheduleIdle = (run: () => void, timeoutMs = 1_500) => {
  if (typeof globalThis.requestIdleCallback === 'function') {
    globalThis.requestIdleCallback(run, { timeout: timeoutMs })
  } else {
    setTimeout(run, timeoutMs)
  }
}

const triggerBrowsePostFeedWarm = () => {
  if (postBrowseWarmTriggered) return
  postBrowseWarmTriggered = true
  warmAgentHost()
  void readySource?.warmPlayback().catch(() => {})
  registerAppShellWorker()
  warmLazyCode(lazyCodeList())
  scheduleIdle(() => {
    void cleanUpScramjet()
    void warmShaka().catch(() => {})
  }, 1_000)
}

// the dev server sends hundreds of files, so there a late start says nothing of the line
noteStart(import.meta.env.DEV ? 0 : performance.now())
void startEngine({ deferAgent: isBrowseBootRoute }).then(
  (source) => {
    readySource = source
    setSource(source)
    markStartup('engine-ready')
    document.documentElement.dataset.engine = 'ready'
    const path = location.pathname
    if (path === '/watch') {
      const videoId = new URLSearchParams(location.search).get('v')
      const playerParams = cardParamsIn(history.state)
      if (videoId) prefetchPlayback(videoId, playerParams)
    } else if (path.startsWith('/shorts/')) {
      const shortId = safeDecode(path.slice('/shorts/'.length).split('/')[0] ?? '')
      if (shortId) prefetchPlayback(shortId)
    } else if (isEmbedPath(path) || getMountedEmbedState().route) {
      const mountedRoute = getMountedEmbedState().route
      const embedCfg = parseEmbedRoute(mountedRoute?.pathname ?? path, mountedRoute?.search ?? location.search)
      const embedVideoId = embedCfg.videoId ?? pendingMountedVideoId
      pendingMountedVideoId = undefined
      if (embedVideoId && (embedCfg.autoplay || embedCfg.chromeless)) {
        prefetchPlayback(embedVideoId)
      } else {
        void source.warmPlayback().catch(() => {})
      }
    } else if (path === '/shorts' && isPlayerBootRoute) {
      void source.warmPlayback().catch(() => {})
    }
    const browsePage = !bootEmbedSurface && !isEmbedPath(path) && !path.startsWith('/watch') && !path.startsWith('/shorts/') && path !== '/privacy' && path !== '/settings'
    if (browsePage) {
      if (postBrowseWarmTriggered) void source.warmPlayback().catch(() => {})
      return
    }
    scheduleIdle(() => {
      void cleanUpScramjet()
    }, 1_000)
  },
  (error) => {
    document.documentElement.dataset.engine = 'error'
    document.documentElement.dataset.engineError = error instanceof Error ? error.message : String(error)
  },
)
const LazyDownloadDialogHost = lazy(() => import('./components/download-dialog').then((mod) => ({ default: mod.DownloadDialogHost })))

const DownloadDialogGate = () => {
  const target = useDownloadDialogTarget()
  if (!target) return null
  return (
    <Suspense fallback={null}>
      <LazyDownloadDialogHost />
    </Suspense>
  )
}

const runGroupSync = () => {
  startGroupSync().catch((error: unknown) => console.warn('groups: FKN account sync did not start', error))
}

const registerAppShellWorker = () => {
  if (import.meta.env.DEV || import.meta.env.VITE_APP_SHELL_SW !== true || bootEmbed) return
  const host = location.hostname
  if (host === 'sdbx.app' || host.endsWith('.sdbx.app') || host.endsWith('.sdbx.localhost')) return
  void navigator.serviceWorker?.register('/sw.js', { scope: '/' }).catch(() => {})
}

if (!bootEmbedSurface && !isPlayerBootRoute) {
  runGroupSync()
}

if (bootPath === '/watch') {
  const video = watchIn(location.search)
  if (video) openPlayer({ ...video, startAt: startIn(new URLSearchParams(location.search)), playerParams: cardParamsIn(history.state) })
}

render(
  <Provider value={client}>
    <Global styles={globalStyles} />
    <Router aroundNav={leaveFromPage}>
      <App />
      {!bootEmbedSurface ? <DownloadDialogGate /> : undefined}
      {!bootEmbedConfig?.chromeless && !bootMountedPackage ? <Toasts /> : undefined}
    </Router>
  </Provider>,
  root,
)

/**
 * Runs `warm` once the page has what it was opened for, so the rest of the app never competes with that for the line. Not
 * on load, which waits for the FKN and engine frames and comes 0.3 to 0.6 s later (measured 2026-11-10 in Chrome, Firefox
 * and WebKit).
 */
const warmAfter = (milestone: Milestone, warm: () => void) => {
  let warmed = false
  const once = () => {
    if (warmed) return
    warmed = true
    freeLine()
    warm()
  }
  if (lineIsBusy() && milestone !== 'first-frame') {
    // over a slow line a video pressed in a list would wait for all of that, 5 MB. So it gets only what the video starts with,
    // once the list's own pictures had their turn, and the rest comes when the video plays
    onStartupMilestone(milestone, () => setTimeout(warmVideo, 2_000))
    onStartupMilestone('first-frame', () => setTimeout(once, 0))
    return
  }
  onStartupMilestone(milestone, () => setTimeout(once, 0))
  setTimeout(once, GIVE_UP_MS)
}

const warmVideo = () => {
  if (getPlayerSession().videoId) return
  warmLazyCode(watchCodeList())
  void readySource?.warmPlayback().catch(() => {})
}

// the settings that tell of a sign-in on another device can come from the FKN account later than the page, and nobody looks in
// a tab in the background
const followSignIn = () => {
  if (looksForSavedSignIn()) void import('./engine/follow-sign-in').then(({ followSignIn: follow }) => follow()).catch(() => {})
}
if (!bootEmbedSurface) {
  onStartupMilestone('answered', () => {
    followSignIn()
    subscribeSettings(followSignIn)
    document.addEventListener('visibilitychange', followSignIn)
    // a YouTube link of theirs may have brought them over FTube's old address (src/move)
    if (document.referrer === 'https://youtube.fkn.app/') void import('./move/old-links').then(({ offerNewAddress }) => offerNewAddress()).catch(() => {})
  })
}

if (!bootEmbedSurface) {
  if (isPlayerBootRoute) {
    warmAfter('first-frame', () => {
      warmAgentHost()
      runGroupSync()
      registerAppShellWorker()
      warmLazyCode(lazyCodeList())
    })
  } else if (isHomeBootRoute) {
    warmAfter('feed-ready', triggerBrowsePostFeedWarm)
  } else if (isBrowseBootRoute) {
    warmAfter('answered', () => scheduleIdle(triggerBrowsePostFeedWarm, 1_000))
  } else {
    setTimeout(() => {
      warmAgentHost()
      registerAppShellWorker()
      warmLazyCode(lazyCodeList())
    }, 0)
  }
}
