import './fonts/roboto.css'

import { Global } from '@emotion/react'
import { render } from 'preact'
import { Provider } from 'urql'
import { Router } from 'wouter'

import App from './app'
import { storageFull } from './account/kept'
import { lazyRoute } from './components/lazy-route'
import { leaveFromPage, startBackCloses } from './components/ui/back-closes'
import { LateDialog } from './components/ui/late-dialog'
import Toasts, { showToast } from './components/ui/toast'
import { closeDownloadDialog, useDownloadDialogTarget } from './downloads/store'
import { globalStyles } from './global-styles'
import { client } from './graphql'
import { startGroupSync } from './groups/sync-live'
import type { Milestone } from './perf'
import { onStartupMilestone } from './perf'
import { warmAgentHost } from './engine/agent-host'
import { readLastPlayer } from './engine/last-player'
import { armEarlyPlayerPrefetch, setShellUpdateTakenHandler } from './engine/platform'
import { cleanUpScramjet } from './engine/scramjet-cleanup'
import { looksForSavedSignIn } from './engine/saved-sign-in'
import { canReloadForSession, setSessionRecoveryHandler } from './engine/session-recovery'
import { endSharedSignIn, playAsNobody, readSignedIn } from './engine/signed-in'
import { freeLine, giveUpMs, lineIsBusy, noteStart } from './engine/slow-start'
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
import { busyForReload, takeShellUpdate } from './shell-update'
import { signIn } from './sign-in'
import { startSource } from './sources/runtime'
import { followTranslation } from './translated'
import { bindUndoShortcut } from './undo'
import { lazyCodeList, reloadPage, warmLazyCode, watchCodeList } from './warm-code'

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

setShellUpdateTakenHandler(() => {
  if (!bootMountedPackage) takeShellUpdate()
})
if (!bootEmbedSurface) {
  bindUndoShortcut()
  startBackCloses()
}
followTranslation()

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

let readySource: Awaited<ReturnType<typeof startSource>>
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
void startSource({ deferAgent: isBrowseBootRoute }).then((source) => {
  if (!source) return
  readySource = source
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
})
const DownloadDialogHost = lazyRoute(() => import('./components/download-dialog').then((mod) => ({ default: mod.DownloadDialogHost })))

const DownloadDialogGate = () => {
  const target = useDownloadDialogTarget()
  if (!target) return null
  return (
    <LateDialog title='Download' onClose={closeDownloadDialog}>
      <DownloadDialogHost />
    </LateDialog>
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
  setTimeout(once, giveUpMs())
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
