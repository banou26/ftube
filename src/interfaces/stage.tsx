import type { TargetedEvent } from 'preact'
import type { InterfacePin } from './packages'
import type { InterfaceSurface, InterfaceView } from './protocol'
import type { Catalogue, WatchChoice } from './catalogue'

import { fullscreenEnabled } from '@banou/ponyfill/fullscreen'
import { css } from '@emotion/react'
import { Maximize, Minimize, PictureInPicture2, Play, Volume2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'
import { useHistoryState } from 'wouter/use-browser-location'

import { cameBack } from '../back-navigation'
import { formatClockSeconds } from '../downloads/trim'
import { hasActiveEngine } from '../engine/client'
import { readAuthSource, readAuthUser, readChannel, readSignedIn, subscribeSignedIn, usesAccount } from '../engine/signed-in'
import { getFeedViewSettings, subscribeFeedViewSettings } from '../feeds/settings'
import { realm } from '../frame/realm'
import { party } from '../party'
import { getFullscreenElement, subscribeFullscreen, togglePlayerFullscreen } from '../player/fullscreen'
import { isPipSupported } from '../player/pip'
import { markStarted } from '../player/places'
import { getQueue } from '../player/queue'
import { playheadAt, seekTo } from '../player/seek'
import { claimPlayer, closePlayer, getPlayerSession, hasActivePipPicture, openPlayer, playerHost } from '../player/session'
import { toggleVideoMute } from '../player/volume'
import { getSettings, subscribeSettings } from '../settings'
import { createCatalogue } from './catalogue'
import { availableHome, createHomeReader } from './home'
import { bounded, compatible, CORNER, createInterfaceHost } from './host'
import { useInterfaces } from './entry'
import { createDirectoryHistory } from './navigation'
import { createPlayerOptions } from './player-options'
import { checkPin, mountInterface } from './packages'

const style = css`
  position: fixed;
  inset: 0;
  margin: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  border: none;
  padding: 0;
  background: var(--bg-base);
  color: var(--text-primary);
  font-size: 1.4rem;
  overflow: hidden;

  &::backdrop { background: var(--bg-base); }
  body:has(&[open]) { overflow: hidden; }

  .window {
    position: absolute;
    inset: max(env(safe-area-inset-top, 0px), var(--fkn-inset-top, 0px), var(--fkn-cover-height, 0px))
      env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
    background: var(--bg-base);
    isolation: isolate;
  }
  .scroll {
    position: absolute;
    inset: 0;
    overflow: auto;
    overscroll-behavior: contain;
    clip-path: polygon(${CORNER}px 0, 100% 0, 100% 100%, 0 100%, 0 ${CORNER}px, ${CORNER}px ${CORNER}px);
  }
  .canvas { position: relative; min-height: 100%; }
  .picture { position: absolute; isolation: isolate; pointer-events: none; background: #000; }
  /* The package needs animation frames to confirm its first paint while playback opens. */
  .starting .picture {
    z-index: 1;
    left: 0;
    top: ${CORNER}px;
    width: 100%;
    height: calc(100% - ${CORNER}px);
  }
  .picture .player-host, .picture [data-player-root] {
    width: 100%;
    height: 100%;
    max-height: none;
    border-radius: 0;
    aspect-ratio: auto;
  }
  iframe {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    color-scheme: light dark;
    background: transparent;
  }
  .preparing { position: absolute; inset: 0; background: var(--bg-base); }
  .tools {
    position: absolute;
    top: 0;
    right: 0;
    left: ${CORNER}px;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-height: ${CORNER}px;
    padding: 0 1.2rem;
    gap: .8rem;
    background: var(--bg-base);
  }
  .tools bdi { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tools.playing { left: auto; padding: 0 .4rem; gap: .2rem; border-bottom-left-radius: 1.2rem; }
  button {
    display: grid;
    place-items: center;
    height: 4rem;
    min-width: 4rem;
    color: inherit;
    background: var(--bg-chip);
    border: 0;
    border-radius: 2rem;
    padding: 0;
    cursor: pointer;
    font: inherit;
  }
  button:hover { background: var(--bg-chip-hover); }
  button:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: -2px; }
  button.primary { padding: 0 1.5rem; background: var(--bg-inverse); color: var(--text-inverse); font-weight: 500; }
  button:disabled { opacity: .5; cursor: default; }
  .permission {
    position: absolute;
    inset: 0;
    padding: 5.2rem 1.6rem 1.6rem;
    display: grid;
    justify-items: center;
    align-items: safe center;
    background: var(--bg-scrim);
    overflow: auto;
  }
  .permission section {
    width: min(100%, 38rem);
    border-radius: 1.6rem;
    padding: 2rem;
    background: var(--bg-menu);
    box-shadow: var(--shadow-menu);
    overflow-wrap: anywhere;
  }
  .permission h2 { margin: 0 0 1.2rem; font-size: 1.9rem; }
  .permission p { margin: .8rem 0 2rem; line-height: 1.45; }
  .permission .address { user-select: all; }
  .permission label { display: flex; align-items: center; gap: .8rem; min-height: 4rem; margin-bottom: 1.2rem; }
  .decide { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 1rem; }
  .decide button { padding: 0 1.6rem; }
  .return {
    position: absolute;
    left: 0;
    top: 0;
    width: ${CORNER}px;
    height: ${CORNER}px;
    border-radius: 0 0 1.2rem;
    background: transparent;
    color: white;
  }
  .return::before {
    content: '';
    background: #ffc21a;
    width: 22px;
    height: 5px;
    border-radius: 4px;
    box-shadow: 0 0 0 5px #171717;
  }
  .return span { display: none; }
  .return:hover, .return:focus-visible { background: #171717; }
  .return:focus-visible { outline-color: #ffc21a; }
  @media (pointer: coarse) { .return { background: #171717; } }
  .return:focus-visible span, .return.hint span {
    display: block;
    position: absolute;
    top: 100%;
    left: .6rem;
    padding: .7rem 1rem;
    border-radius: .6rem;
    font-weight: 500;
    font-size: 1.3rem;
    background: #171717;
    white-space: nowrap;
    pointer-events: none;
  }
`

type Props = {
  pin: InterfacePin
  address: string
  opener: HTMLElement | null
  activate: (value: boolean) => void
  close: (failed?: boolean) => void
}

const identity = () => [usesAccount(), readSignedIn(), readAuthSource(), readAuthUser(), readChannel()].join('/')

type Access = 'player' | 'browse' | 'browse-comments'
type LinkPrompt = { url: string, checked: boolean }
type Consent = { comments: boolean, navigation: boolean, home: boolean, playback: boolean, options: boolean }
const controlScope = 'Read playback position, duration, speed, pause and mute status. Play, pause and seek this video.'
const Permission = ({ pin, cancel, approve, access, choice, link, offerPlayback, offerNavigation, offerHome, offerOptions }: {
  pin: InterfacePin
  cancel: () => void
  approve: (consent: Consent) => void
  access: Access
  choice?: WatchChoice
  link?: LinkPrompt
  offerPlayback?: boolean
  offerNavigation?: boolean
  offerHome?: boolean
  offerOptions?: boolean
}) => {
  const [ready, setReady] = useState(false)
  const [optIn, setOptIn] = useState(false)
  const [navigation, setNavigation] = useState(false)
  const [home, setHome] = useState(false)
  const [options, setOptions] = useState(false)
  const decline = useRef<HTMLButtonElement>(null)
  const browse = access !== 'player'
  const canChoose = offerOptions && (!browse || (choice && offerPlayback && optIn))
  const enabled = ready && (!link || link.checked)
  useLayoutEffect(() => { decline.current?.focus() }, [])
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 350)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className='permission'>
      <section aria-labelledby='allow-interface'>
        <h2 id='allow-interface'>{link ? 'Open this link?' : choice ? 'Watch in FTube?' : offerHome ? 'Allow browsing?' : browse ? 'Allow public browsing?' : 'Allow playback control?'}</h2>
        <bdi>{pin.uri} · {pin.version}</bdi>
        {link ? <p dir='ltr' className='address'>{link.url}</p> : choice
          ? <p><bdi>{choice.card.title}</bdi>{choice.seconds !== undefined && ` · ${formatClockSeconds(choice.seconds)}`}</p>
          : browse
            ? <p>Search YouTube signed out and read public videos and channels.</p>
            : <p>{controlScope}</p>}
        {offerHome && (
          <label><input type='checkbox' checked={home}
            onChange={(event: TargetedEvent<HTMLInputElement>) => setHome(event.currentTarget.checked)} />
            Read my Home recommendations
          </label>
        )}
        {(choice ? offerPlayback : access === 'browse-comments') && (
          <label><input type='checkbox' checked={optIn} onChange={(event: TargetedEvent<HTMLInputElement>) => {
            setOptIn(event.currentTarget.checked)
            setOptions(false)
          }} />
            {choice ? 'Use this interface for playback' : 'Read public comments'}
          </label>
        )}
        {choice && offerPlayback && <p>{controlScope}</p>}
        {canChoose && (
          <label><input type='checkbox' checked={options}
            onChange={(event: TargetedEvent<HTMLInputElement>) => setOptions(event.currentTarget.checked)} />
            See and change speed, captions and quality for this video
          </label>
        )}
        {offerNavigation && (
          <label><input type='checkbox' checked={navigation}
            onChange={(event: TargetedEvent<HTMLInputElement>) => setNavigation(event.currentTarget.checked)} />
            Add pages to browser history
          </label>
        )}
        <div className='decide'>
          <button type='button' ref={decline} onClick={cancel}>Not now</button>
          <button type='button' className='primary' disabled={!enabled}
            onClick={(event: MouseEvent) => {
              if (enabled && event.isTrusted) approve({
                comments: !choice && optIn, navigation, home, playback: !!choice && optIn, options: !!canChoose && options,
              })
            }}>
            {link ? 'Open in new tab' : choice ? 'Open video' : browse ? 'Allow browsing' : 'Allow for this video'}
          </button>
        </div>
      </section>
    </div>
  )
}

type Visit = { href: string, entry?: string }
const matches = (visit: Visit) => location.href === visit.href && (!visit.entry || visit.entry === history.state?.ftubeInterfacePage)

/** A fresh frame and one abort controller per attempt. No guest call participates in returning to FTube. */
const InterfaceStage = ({ pin, opener, address, activate, close }: Props) => {
  const [path, navigate] = useLocation()
  const search = useSearch()
  const entry = useHistoryState<{ ftubeInterfacePage?: unknown } | null>()?.ftubeInterfacePage
  const controls = useInterfaces()!.player
  const dialog = useRef<HTMLDialogElement>(null)
  const windowRef = useRef<HTMLDivElement>(null)
  const corner = useRef<HTMLButtonElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const stop = useRef(() => close())
  const changePage = useRef(() => stop.current())
  const approve = useRef<(consent: Consent) => void>(() => {})
  const decide = useRef<(allow: boolean, consent?: Consent) => void>(() => {})
  const expected = useRef<Visit>({ href: address })
  const [access, setAccess] = useState<Access>()
  const [offerNavigation, setOfferNavigation] = useState(false)
  const [offerHome, setOfferHome] = useState(false)
  const [offerOptions, setOfferOptions] = useState(false)
  const [choice, setChoice] = useState<{ target: WatchChoice, offerPlayback: boolean }>()
  const [link, setLink] = useState<LinkPrompt>()
  const [phase, show] = useState<'opening' | 'preview' | 'permission' | 'granting' | 'active' | 'browse' | 'starting'>('opening')
  const [fullscreen, setFullscreen] = useState(false)
  const [muted, setMuted] = useState(false)
  const [paused, setPaused] = useState(false)
  const [media, setMedia] = useState<HTMLVideoElement>()

  useLayoutEffect(() => {
    const panel = dialog.current!
    const iframe = frame.current!
    const back = corner.current!
    const slot = picture.current!
    const content = canvas.current!
    const scroller = content.parentElement!
    const controller = new AbortController()
    const { signal } = controller
    const owner = identity()
    const initialState = history.state
    let videoId = location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') ?? undefined : undefined
    let video: HTMLVideoElement | null = null
    const sameVisit = () => matches(expected.current) && owner === identity() && party.getState().status === 'idle'
    const current = () => !!video && !!videoId && controls.current?.video === video && controls.current.videoId === videoId
      && !controls.current.live && sameVisit() && getPlayerSession().videoId === videoId
      && playerHost().contains(video) && video.isConnected && Number.isFinite(video.duration)
      && video.duration > 0 && playheadAt(videoId) !== undefined

    let playing = false
    let watch: AbortController | undefined
    let catalogue: Catalogue | undefined
    let navigation: ReturnType<typeof createDirectoryHistory> | undefined
    let restoring: AbortController | undefined
    let browsingCurrent = () => false
    let deciding = false
    let cancelLink: (() => void) | undefined
    let send: () => Promise<void>
    let allowPromptAt = 0
    const canBrowse = () => sameVisit() && (location.pathname === '/settings' || !!navigation?.page) && !getPlayerSession().videoId
    let timer: ReturnType<typeof setTimeout>
    let hint: ReturnType<typeof setTimeout>
    const dispose = () => {
      if (signal.aborted) return
      back.focus({ preventScroll: true })
      iframe.inert = true
      controller.abort()
      watch?.abort()
      restoring?.abort()
      clearTimeout(timer)
      clearTimeout(hint)
      iframe.remove()
      if (slot.contains(playerHost())) claimPlayer(null)
      panel.close()
    }
    const leave = (failed = false, keepPage = false) => {
      if (signal.aborted) return
      // A failed package or an account change must not repeat a public search as the current viewer.
      const reset = !keepPage && expected.current.entry && matches(expected.current)
      dispose()
      if (reset) {
        try {
          history.replaceState(initialState, '', address)
        } catch {
          location.replace(address)
        }
      }
      close(failed)
      requestAnimationFrame(() => {
        const target = opener?.isConnected ? opener
          : (opener && document.getElementById('interface-preview')) ?? document.querySelector<HTMLElement>('header button[aria-label="More"]')
        target?.focus({ preventScroll: true })
      })
    }
    const fail = () => leave(true)
    stop.current = () => leave(false, true)
    const host = createInterfaceHost({
      current,
      browse: () => !document.hidden && !deciding && browsingCurrent() ? catalogue : undefined,
      confirmLink(url, fresh) {
        if (deciding || performance.now() < allowPromptAt || !valid()) return false
        deciding = true
        let checked = false
        setLink({ url, checked: false })
        const cancel = () => {
          cancelLink = undefined
          deciding = false
          decide.current = () => {}
          setLink(undefined)
          back.focus({ preventScroll: true })
        }
        cancelLink = cancel
        decide.current = allow => {
          if (signal.aborted || cancelLink !== cancel) return
          if (allow && (!checked || !fresh() || !valid() || document.hidden)) return leave()
          if (!allow) allowPromptAt = performance.now() + 5_000
          cancel()
          if (allow) window.open(url, '_blank', 'noopener,noreferrer')
          // A paused player may have changed while the prompt suspended updates.
          void send()
        }
        // Check the install before enabling Open. The browser needs a fresh host
        // gesture, so the press itself can only perform synchronous checks.
        void bounded(checkPin(pin, signal), signal, 5_000).then(() => {
          if (cancelLink !== cancel || signal.aborted) return
          if (!fresh() || !valid() || document.hidden) return leave()
          checked = true
          setLink({ url, checked })
        }).catch(() => { if (cancelLink === cancel) fail() })
        return true
      },
      navigation: () => navigation,
      width: () => content.clientWidth,
      place({ video, height }) {
        content.style.height = height + 'px'
        slot.hidden = video === null
        if (video) Object.assign(slot.style, { left: video.x + 'px', top: video.y + 'px', width: video.width + 'px', height: video.height + 'px' })
      },
      playback: () => ({
        seconds: video!.currentTime, duration: video!.duration, rate: video!.playbackRate || video!.defaultPlaybackRate,
        muted: video!.muted || video!.volume === 0, paused: video!.paused,
      }),
      command(request) {
        if (!video || !videoId) return false
        if (request.action === 'seek') return seekTo(videoId, request.seconds, false)
        if (video.paused === (request.action === 'play')) controls.current?.toggle()
        return true
      },
    }, signal)

    panel.showModal()
    back.focus({ preventScroll: true })
    // Removing a focused button can leave keys aimed at the document body outside the modal.
    document.addEventListener('keydown', event => event.stopPropagation(), { signal })
    back.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse') return
      back.classList.add('hint')
      clearTimeout(hint)
      hint = setTimeout(() => back.classList.remove('hint'), 1_800)
    }, { signal })
    back.addEventListener('pointerleave', () => back.classList.remove('hint'), { signal })
    window.addEventListener('pagehide', () => leave(false, true), { signal })
    window.addEventListener('hashchange', () => { if (!matches(expected.current)) leave() }, { signal })
    const valid = () => sameVisit() && (!playing || current()) && (!catalogue || browsingCurrent())
    const validate = () => { if (!valid()) leave() }
    const stopParty = party.subscribe(validate)
    const stopAccount = subscribeSignedIn(validate)
    const stopFullscreen = subscribeFullscreen(() => setFullscreen(!!getFullscreenElement()))
    window.addEventListener('storage', validate, { signal })
    const start = async () => {
      if (!sameVisit()) return leave()
      const { remote } = await bounded(mountInterface<InterfaceSurface>(pin, iframe, host.api, signal, fail), signal, 15_000)
      const description = await bounded(remote.describe(), signal, 4_000)
      if (!compatible(description)) return fail()
      const { access } = description
      setOfferOptions(access.includes('playerOptions'))
      const display = async (mode: InterfaceView['mode'], comments = false, target?: WatchChoice, options = false) => {
        const selected = target && { video: target.card, comments: target.comments }
        const grant = options && access.includes('playerOptions')
          ? createPlayerOptions(() => controls.current, () => getSettings().maxPlaybackRate)
          : undefined
        const shown = await bounded(remote.display(host.view(mode, comments, selected, grant)), watch?.signal ?? restoring?.signal ?? signal, 6_000)
        if (!host.acknowledge(shown)) throw new Error('Interface not ready')
        return shown
      }
      await display('preview')
      signal.throwIfAborted()
      show('preview')
      const personal = access.includes('home') ? availableHome() : undefined
      if (videoId && access.includes('playback')) {
        // The viewer can open Preview before Watch has registered its controls or learned the duration.
        const root = playerHost()
        const stopWaiting = () => {
          if (controls.ready === offer) controls.ready = undefined
          root.removeEventListener('durationchange', offer, true)
        }
        const offer = () => {
          const { kind, clip } = getPlayerSession()
          if (kind !== 'video' || clip || !controls.current || controls.current.videoId !== videoId) return
          video = controls.current.video
          if (!current()) return
          stopWaiting()
          setAccess('player')
        }
        controls.ready = offer
        root.addEventListener('durationchange', offer, true)
        signal.addEventListener('abort', stopWaiting, { once: true })
        offer()
      } else if (canBrowse() && access.includes('browse')) {
        setAccess(access.includes('comments') ? 'browse-comments' : 'browse')
        setOfferNavigation(access.includes('navigation'))
        setOfferHome(!!personal)
      }

      let checking = false
      let revalidate = false
      const refresh = async () => {
        if (signal.aborted || document.hidden || checking) return
        checking = true
        revalidate = false
        try {
          const [, alive] = await bounded(Promise.all([checkPin(pin, signal), remote.ping()]), signal, 5_000)
          if (alive !== true || !valid()) return fail()
          host.suspend(document.hidden || revalidate)
          // A paused video may never fire another event after the tab becomes visible.
          if (!document.hidden && !revalidate) void send()
        } catch {
          if (!document.hidden) fail()
        } finally {
          checking = false
          if (!signal.aborted && !document.hidden) timer = setTimeout(() => void refresh(), revalidate ? 0 : 10_000)
        }
      }
      const verify = () => {
        cancelLink?.()
        revalidate = true
        host.suspend(true)
        clearTimeout(timer)
        if (!document.hidden) void refresh()
      }
      document.addEventListener('visibilitychange', verify, { signal })
      iframe.addEventListener('load', verify, { signal })
      timer = setTimeout(() => void refresh(), 10_000)

      let sending = false
      let pending = false
      send = async () => {
        if (sending) { pending = true; return }
        const update = host.update()
        if (!update) return
        sending = true
        try {
          await bounded(remote.event(update.revision, update.player), watch?.signal ?? signal, 5_000)
        } catch {
          if (!document.hidden && host.showing(update.revision)) fail()
        } finally {
          sending = false
          if (pending) { pending = false; void send() }
        }
      }
      const update = () => {
        validate()
        if (!signal.aborted && video) {
          setMuted(video.muted || video.volume === 0)
          setPaused(video.paused)
          void send()
        }
      }
      const follow = async (options: boolean, target?: WatchChoice) => {
        const lifetime = watch?.signal ?? signal
        if (!video || !current()) return leave()
        const element = video
        await display('player', false, target, options)
        lifetime.throwIfAborted()
        playing = true
        setMedia(element)
        activate(true)
        show('active')
        if (options) {
          // Menu changes and caption failures can arrive without any media event while paused.
          controls.changed = update
          lifetime.addEventListener('abort', () => {
            if (controls.changed === update) controls.changed = undefined
          }, { once: true })
          let maxRate = getSettings().maxPlaybackRate
          lifetime.addEventListener('abort', subscribeSettings(settings => {
            if (maxRate === settings.maxPlaybackRate) return
            maxRate = settings.maxPlaybackRate
            update()
          }), { once: true })
        }
        for (const name of ['timeupdate', 'play', 'pause', 'seeked', 'ratechange', 'volumechange', 'resize', 'waiting', 'playing']) {
          element.addEventListener(name, update, { signal: lifetime })
        }
        for (const name of ['ended', 'emptied', 'error']) element.addEventListener(name, () => leave(), { signal: lifetime })
        update()
      }
      let comments = false
      let scrollTop = 0
      const directory = async () => {
        const lifetime = restoring?.signal ?? signal
        const revision = await display('browse', comments)
        lifetime.throwIfAborted()
        activate(true)
        show('browse')
        scroller.scrollTop = navigation?.page?.top ?? scrollTop
        restoring = undefined
        if (remote.browseReady === undefined) return
        try {
          await bounded(remote.browseReady(revision), signal, 5_000)
        } catch {
          if (host.showing(revision)) fail()
        }
      }
      const startWatch = async (target: WatchChoice, options: boolean) => {
        const visit = new AbortController()
        watch = visit
        const ready = Promise.withResolvers<void>()
        const observe = () => {
          if (controls.current?.videoId !== target.id) return
          video = controls.current.video
          // A scheduled video can turn into a live broadcast after the public details were read.
          if (controls.current.live || current()) ready.resolve()
        }
        controls.ready = observe
        slot.addEventListener('durationchange', observe, { capture: true, signal: visit.signal })
        try {
          host.retire()
          setChoice(undefined)
          show('starting')
          scrollTop = scroller.scrollTop
          if (navigation?.page) navigation.page.top = scrollTop
          scroller.scrollTop = 0
          content.style.removeProperty('height')
          slot.removeAttribute('style')
          slot.hidden = false
          videoId = target.id
          expected.current = { href: new URL(target.path, address).href }
          navigate(target.path)
          if (!sameVisit() || signal.aborted) return leave()
          if (target.seconds !== undefined) markStarted()
          claimPlayer(slot)
          openPlayer({ videoId, title: target.card.title, startAt: target.seconds })
          await bounded(ready.promise, visit.signal, 30_000)
          if (document.hidden || !current() || !browsingCurrent()) return leave()
          await bounded(checkPin(pin, visit.signal), visit.signal, 5_000)
          if (document.hidden || !current() || !browsingCurrent()) return leave()
          deciding = false
          await follow(options, target)
        } catch {
          if (!visit.signal.aborted) fail()
        } finally {
          if (controls.ready === observe) controls.ready = undefined
          slot.removeEventListener('durationchange', observe, true)
        }
      }
      // Only traversals to known directory entries restore the guest. Forward to Watch
      // and entries from another mount always use the built-in interface.
      changePage.current = () => {
        cancelLink?.()
        if (!cameBack() || (deciding && !watch)) return leave()
        let restored = true
        if (navigation?.page) {
          const path = location.pathname + location.search + location.hash
          const key = history.state?.ftubeInterfacePage
          // A skipped page has not painted yet. Its saved scroll position still belongs to it.
          restored = navigation.restore(key, path, !!watch || !!restoring)
          // The page that opened Watch may have expired while the video played. Back must
          // still close this recording before dismissing the interface.
          if (!restored && !(watch && key === navigation.page.key && path === navigation.page.path)) return leave()
          expected.current = { href: location.href, entry: navigation.page.key }
        } else if (watch && location.href === address) {
          expected.current = { href: address }
        } else return leave()
        host.retire()
        restoring?.abort()
        back.focus({ preventScroll: true })
        show('granting')
        if (watch) {
          watch.abort()
          watch = undefined
          playing = false
          deciding = false
          setMedia(undefined)
          if (getPlayerSession().videoId === videoId) closePlayer()
          claimPlayer(null)
          video = null
          videoId = undefined
        }
        if (!restored || document.hidden || !browsingCurrent()) return leave()
        const attempt = new AbortController()
        restoring = attempt
        void bounded(checkPin(pin, attempt.signal), attempt.signal, 5_000).then(() => {
          if (!attempt.signal.aborted) return directory()
        }).catch(() => {
          if (!attempt.signal.aborted) fail()
        }).finally(() => {
          if (restoring === attempt) restoring = undefined
        })
      }
      const canWatch = (target: WatchChoice) => access.includes('watch') && !target.card.live && !getQueue().items.length
      const confirm = (next: WatchChoice) => {
        if (deciding || performance.now() < allowPromptAt || !browsingCurrent()) return false
        deciding = true
        const offerPlayback = canWatch(next)
        setChoice({ target: next, offerPlayback })
        decide.current = (allow, consent) => {
          decide.current = () => {}
          back.focus({ preventScroll: true })
          if (!allow) {
            allowPromptAt = performance.now() + 5_000
            deciding = false
            setChoice(undefined)
            return
          }
          void bounded(checkPin(pin, signal), signal, 5_000).then(() => {
            if (signal.aborted || !browsingCurrent() || document.hidden) return leave()
            if (consent?.playback && offerPlayback && canWatch(next)) return startWatch(next, consent.options)
            leave(false, true)
            navigate(next.path)
          }).catch(fail)
        }
        return true
      }
      const use = async (consent: Consent) => {
        const browse = access.includes('browse') && canBrowse()
        const available = () => browse ? canBrowse() : access.includes('playback') && current()
        if (signal.aborted || !available() || document.hidden) return leave()
        back.focus({ preventScroll: true })
        show('granting')
        await bounded(checkPin(pin, signal), signal, 5_000)
        if (document.hidden || !available()) return leave()
        if (browse) {
          const { createPublicSource } = await bounded(import('./public-source'), signal, 10_000)
          if (document.hidden || !canBrowse()) return leave()
          const transport = realm.anonymousFetch
          const settings = getFeedViewSettings()
          const { hideShorts } = getSettings()
          const home = consent.home ? createHomeReader(personal, settings, hideShorts, signal, validate) : undefined
          if (consent.home && !home) return leave()
          comments = consent.comments && access.includes('comments')
          if (consent.navigation && access.includes('navigation')) {
            navigation = createDirectoryHistory((path, key) => {
              expected.current = { href: new URL(path, address).href, entry: key }
              try {
                navigate(path, { state: { ftubeInterfacePage: key } })
              } catch {
                fail()
                return false
              }
              if (!sameVisit()) {
                leave()
                return false
              }
              scroller.scrollTop = 0
              return true
            }, () => scroller.scrollTop)
          }
          browsingCurrent = () => (watch ? sameVisit() && getPlayerSession().videoId === videoId : canBrowse())
            && hasActiveEngine() && realm.anonymousFetch === transport
            && (!home || home.current())
            && getFeedViewSettings() === settings && getSettings().hideShorts === hideShorts
          signal.addEventListener('abort', subscribeFeedViewSettings(validate), { once: true })
          signal.addEventListener('abort', subscribeSettings(validate), { once: true })
          catalogue = createCatalogue({
            source: createPublicSource(signal), home, settings, hideShorts, comments, links: access.includes('links'), confirm, evict: navigation?.evict,
          }, signal)
          return directory()
        }
        return follow(consent.options)
      }
      approve.current = consent => {
        approve.current = () => {}
        void use(consent).catch(fail)
      }
    }
    void start().catch(fail)
    return () => {
      dispose()
      stopParty()
      stopAccount()
      stopFullscreen()
    }
  }, [pin, address, opener, activate, close, controls, navigate])

  useLayoutEffect(() => {
    if (!matches(expected.current)) changePage.current()
  }, [entry, path, search])

  const active = phase === 'active'
  useLayoutEffect(() => {
    if (active) claimPlayer(picture.current)
  }, [active])

  return (
    <dialog
      ref={dialog}
      css={style}
      role='dialog'
      aria-modal='true'
      aria-label={active ? 'Video interface' : phase === 'browse' ? 'Browse videos' : 'Interface preview'}
      onCancel={(event: Event) => { event.preventDefault(); if (link) decide.current(false); else stop.current() }}
    >
      <div className='window' ref={windowRef}>
        <div className='scroll'>
          <div className={phase === 'starting' ? 'canvas starting' : 'canvas'} ref={canvas}>
            <div className='picture' ref={picture} inert />
            <iframe title='Interface package' ref={frame} inert={!!link || !!choice || (phase !== 'preview' && phase !== 'browse' && !active)} />
          </div>
        </div>
        {phase === 'opening' && <div className='preparing' />}
        {link ? (
          <Permission pin={pin} access='browse' link={link}
            cancel={() => decide.current(false)} approve={() => decide.current(true)} />
        ) : active && media ? (
          <div className='tools playing'>
            {paused && <button type='button' aria-label='Play in FTube' onClick={() => controls.current?.toggle()}><Play size={20} /></button>}
            {muted && (
              <button type='button' aria-label='Unmute' onClick={() => {
                if (media.muted || media.volume === 0) toggleVideoMute(media)
              }}><Volume2 size={20} /></button>
            )}
            {isPipSupported(media) && hasActivePipPicture() && (
              <button type='button' aria-label='Picture in picture' onClick={() => controls.current?.pip()}>
                <PictureInPicture2 size={20} />
              </button>
            )}
            {/* A video-only fullscreen request would leave Return behind. */}
            {fullscreenEnabled(document) && (
              <button type='button' aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
                onClick={() => void togglePlayerFullscreen(windowRef.current, null).catch(() => {})}>
                {fullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
              </button>
            )}
          </div>
        ) : choice ? (
          <Permission pin={pin} access='browse' choice={choice.target} offerPlayback={choice.offerPlayback} offerOptions={offerOptions}
            cancel={() => decide.current(false)} approve={(consent: Consent) => decide.current(true, consent)} />
        ) : phase === 'permission' && access ? (
          <Permission pin={pin} access={access} offerHome={offerHome} offerNavigation={offerNavigation} offerOptions={offerOptions} cancel={() => stop.current()}
            approve={(consent: Consent) => approve.current(consent)} />
        ) : phase !== 'browse' && (
          <div className='tools'>
            <bdi>{pin.uri} · {pin.version}</bdi>
            {phase === 'preview' && access
              ? <button type='button' className='primary' onClick={() => show('permission')}>
                  {access === 'player' ? 'Use for this video' : 'Browse videos'}
                </button>
              : <span role='status'>{phase === 'preview' ? 'Sample preview' : 'Opening…'}</span>}
          </div>
        )}
        <button className='return' ref={corner} type='button' aria-label='Return to FTube' onClick={() => stop.current()}>
          <span>Return to FTube</span>
        </button>
      </div>
    </dialog>
  )
}

export default InterfaceStage
