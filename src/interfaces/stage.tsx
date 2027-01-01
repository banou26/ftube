import type { InterfacePin } from './packages'
import type { InterfaceSurface } from './protocol'

import { fullscreenEnabled } from '@banou/ponyfill/fullscreen'
import { css } from '@emotion/react'
import { Maximize, Minimize, PictureInPicture2, Play, Volume2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { readAuthSource, readAuthUser, readChannel, readSignedIn, subscribeSignedIn, usesAccount } from '../engine/signed-in'
import { party } from '../party'
import { getFullscreenElement, subscribeFullscreen, togglePlayerFullscreen } from '../player/fullscreen'
import { isPipSupported } from '../player/pip'
import { playheadAt, seekTo } from '../player/seek'
import { claimPlayer, getPlayerSession, playerHost } from '../player/session'
import { toggleVideoMute } from '../player/volume'
import { bounded, compatible, CORNER, createInterfaceHost } from './host'
import { useInterfaces } from './entry'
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

const Permission = ({ pin, cancel, approve }: { pin: InterfacePin, cancel: () => void, approve: () => void }) => {
  const [ready, setReady] = useState(false)
  const decline = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { decline.current?.focus() }, [])
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 350)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className='permission'>
      <section aria-labelledby='allow-interface'>
        <h2 id='allow-interface'>Allow playback control?</h2>
        <bdi>{pin.uri} · {pin.version}</bdi>
        <p>Read playback position, duration, speed and mute status. Play, pause and seek this video.</p>
        <div className='decide'>
          <button type='button' ref={decline} onClick={cancel}>Not now</button>
          <button type='button' className='primary' disabled={!ready}
            onClick={(event: MouseEvent) => { if (ready && event.isTrusted) approve() }}>Allow for this video</button>
        </div>
      </section>
    </div>
  )
}

/** A fresh frame and one abort controller per attempt. No guest call participates in returning to FTube. */
const InterfaceStage = ({ pin, opener, address, activate, close }: Props) => {
  const [path] = useLocation()
  const search = useSearch()
  const controls = useInterfaces()!.player
  const dialog = useRef<HTMLDialogElement>(null)
  const windowRef = useRef<HTMLDivElement>(null)
  const corner = useRef<HTMLButtonElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const stop = useRef(() => close())
  const approve = useRef<() => void>(() => {})
  const [phase, show] = useState<'opening' | 'preview' | 'permission' | 'granting' | 'active'>('opening')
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
    const controller = new AbortController()
    const { signal } = controller
    const owner = identity()
    const { videoId, kind, clip } = getPlayerSession()
    const video = videoId && kind === 'video' && !clip && location.pathname === '/watch'
      && new URLSearchParams(location.search).get('v') === videoId
      ? controls.current?.video : null
    const sameVisit = () => address === location.href && owner === identity() && party.getState().status === 'idle'
    const current = () => !!video && !!videoId && controls.current?.video === video && sameVisit() && getPlayerSession().videoId === videoId
      && playerHost().contains(video) && video.isConnected && Number.isFinite(video.duration)
      && video.duration > 0 && playheadAt(videoId) !== undefined

    let playing = false
    let timer: ReturnType<typeof setTimeout>
    let hint: ReturnType<typeof setTimeout>
    const dispose = () => {
      if (signal.aborted) return
      back.focus({ preventScroll: true })
      iframe.inert = true
      controller.abort()
      clearTimeout(timer)
      clearTimeout(hint)
      iframe.remove()
      if (playing && slot.contains(playerHost())) claimPlayer(null)
      panel.close()
    }
    const leave = (failed = false) => {
      if (signal.aborted) return
      dispose()
      close(failed)
      requestAnimationFrame(() => {
        const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('header button[aria-label="More"]')
        target?.focus({ preventScroll: true })
      })
    }
    const fail = () => leave(true)
    stop.current = () => leave()
    const host = createInterfaceHost({
      current,
      width: () => content.clientWidth,
      place({ video, height }) {
        content.style.height = height + 'px'
        Object.assign(slot.style, { left: video.x + 'px', top: video.y + 'px', width: video.width + 'px', height: video.height + 'px' })
      },
      playback: () => ({
        seconds: video!.currentTime, duration: video!.duration, rate: video!.playbackRate,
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
    window.addEventListener('pagehide', () => leave(), { signal })
    window.addEventListener('hashchange', () => leave(), { signal })
    const validate = () => { if (!sameVisit() || (playing && !current())) leave() }
    const stopParty = party.subscribe(validate)
    const stopAccount = subscribeSignedIn(validate)
    const stopFullscreen = subscribeFullscreen(() => setFullscreen(!!getFullscreenElement()))
    window.addEventListener('storage', validate, { signal })
    const start = async () => {
      if (!sameVisit()) return leave()
      const { remote } = await bounded(mountInterface<InterfaceSurface>(pin, iframe, host.api, signal, fail), signal, 15_000)
      if (!compatible(await bounded(remote.describe(), signal, 4_000))) return fail()
      const display = async (mode: 'preview' | 'player') => {
        const shown = await bounded(remote.display(host.view(mode)), signal, 6_000)
        if (!host.acknowledge(shown)) throw new Error('Interface not ready')
      }
      await display('preview')
      signal.throwIfAborted()
      show('preview')
      if (video && current()) setMedia(video)

      let checking = false
      let revalidate = false
      const refresh = async () => {
        if (signal.aborted || document.hidden || checking) return
        checking = true
        revalidate = false
        try {
          const [, alive] = await bounded(Promise.all([checkPin(pin, signal), remote.ping()]), signal, 5_000)
          if (alive !== true || !sameVisit() || (playing && !current())) return fail()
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
      const send = async () => {
        if (sending) { pending = true; return }
        const update = host.update()
        if (!update) return
        sending = true
        try {
          await bounded(remote.event(update.revision, update.player), signal, 5_000)
        } catch {
          if (!document.hidden) fail()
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
      const use = async () => {
        if (signal.aborted || !video || !current() || document.hidden) return leave()
        back.focus({ preventScroll: true })
        show('granting')
        await bounded(checkPin(pin, signal), signal, 5_000)
        if (document.hidden || !current()) return leave()
        await display('player')
        signal.throwIfAborted()
        playing = true
        activate(true)
        show('active')
        for (const name of ['timeupdate', 'play', 'pause', 'seeked', 'ratechange', 'volumechange', 'waiting', 'playing']) {
          video.addEventListener(name, update, { signal })
        }
        video.addEventListener('ended', () => leave(), { signal })
        video.addEventListener('emptied', () => leave(), { signal })
        video.addEventListener('error', () => leave(), { signal })
        update()
      }
      approve.current = () => {
        approve.current = () => {}
        void use().catch(fail)
      }
    }
    void start().catch(fail)
    return () => {
      dispose()
      stopParty()
      stopAccount()
      stopFullscreen()
    }
  }, [pin, address, opener, activate, close, controls])

  useLayoutEffect(() => {
    if (location.href !== address) stop.current()
  }, [address, path, search])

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
      aria-label={active ? 'Video interface' : 'Interface preview'}
      onCancel={(event: Event) => { event.preventDefault(); stop.current() }}
    >
      <div className='window' ref={windowRef}>
        <div className='scroll'>
          <div className='canvas' ref={canvas}>
            <div className='picture' ref={picture} inert />
            <iframe title='Interface package' ref={frame} inert={phase !== 'preview' && !active} />
          </div>
        </div>
        {phase === 'opening' && <div className='preparing' />}
        {active && media ? (
          <div className='tools playing'>
            {paused && <button type='button' aria-label='Play in FTube' onClick={() => controls.current?.toggle()}><Play size={20} /></button>}
            {muted && (
              <button type='button' aria-label='Unmute' onClick={() => {
                if (media.muted || media.volume === 0) toggleVideoMute(media)
              }}><Volume2 size={20} /></button>
            )}
            {isPipSupported(media) && (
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
        ) : phase === 'permission' ? (
          <Permission pin={pin} cancel={() => stop.current()} approve={() => approve.current()} />
        ) : (
          <div className='tools'>
            <bdi>{pin.uri} · {pin.version}</bdi>
            {phase === 'preview' && media
              ? <button type='button' className='primary' onClick={() => show('permission')}>Use for this video</button>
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
