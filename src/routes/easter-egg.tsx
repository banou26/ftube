import type { TargetedEvent } from 'preact'
import type { ArenaRenderer } from '../easter-egg/arena'

import { css } from '@emotion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link, useLocation, useSearch } from 'wouter'

import { useDocumentTitle } from '../app'
import { createArenaRenderer } from '../easter-egg/arena'
import {
  applyEasterEggHeaderBeat,
  consumeEasterEggReturnPath,
  setEasterEggHeaderActive,
} from '../easter-egg/header-bridge'
import {
  activeTranscriptLines,
  beatAt,
  EASTER_EGG_TRACKS,
  findEasterEggTrack,
  formatTimecode,
  pickRandomTrackIndex,
  TURRET_MODULES,
} from '../easter-egg/tracks'
import { SeekKnob } from '../player/seek-knob'
import { getPlayerSession, playerHost } from '../player/session'
import VideoPlayer from '../player/video-player'
import { getSettings, useSetting } from '../settings'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

const stageStyle = css`
  position: relative;
  max-width: 140rem;
  margin: 0 auto;
  padding: 2rem clamp(1.6rem, 4vw, 4.8rem) 4rem;
  color: var(--text-primary);
  --ee-accent: #ffad72;

  .ee-wash {
    position: fixed;
    inset: -10%;
    pointer-events: none;
    background:
      radial-gradient(ellipse at 18% 30%, color-mix(in srgb, var(--ee-accent) 26%, transparent), transparent 62%),
      radial-gradient(ellipse at 82% 72%, color-mix(in srgb, var(--accent) 22%, transparent), transparent 60%);
    opacity: 0;
    z-index: -1;
    transition: opacity 0.08s linear;
  }

  .ee-fx {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 3;
  }

  .ee-caption-sky {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 2.4rem;
    height: 11.4rem;
    overflow: hidden;
    pointer-events: none;
    z-index: 4;
  }

  .ee-caption-pill {
    position: absolute;
    left: 0;
    white-space: nowrap;
    padding: 0.6rem 1.4rem;
    border-radius: 1.8rem;
    background: rgba(17, 20, 24, 0.9);
    color: #ffffff;
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.9rem;
    box-shadow: 0 0.2rem 1rem rgba(0, 0, 0, 0.35);
  }

  .stage-head {
    position: relative;
    z-index: 5;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    margin-bottom: 2.2rem;
  }

  .stage-kicker {
    display: block;
    color: var(--text-secondary);
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 1.1rem;
    font-weight: 600;
    letter-spacing: 0.11em;
    text-transform: uppercase;
  }

  .stage-head h1 {
    margin: 0.4rem 0 0;
    font-size: clamp(2rem, 2.6vw, 3.2rem);
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.03em;
  }

  .transport {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .clip-select,
  .transport button {
    min-height: 3.6rem;
    padding: 0.7rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .clip-select:hover,
  .transport button:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }

  .transport button.primary {
    border-color: transparent;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-weight: 600;
  }

  .transport button.primary:hover {
    background: var(--bg-inverse-hover);
  }

  .rig {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(26rem, 34%);
    gap: clamp(1.2rem, 2vw, 2.8rem);
    align-items: start;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: clamp(0.8rem, 1.1vw, 1.4rem);
  }

  .unit {
    position: relative;
    min-width: 0;
  }

  .unit-face {
    overflow: hidden;
    background: #1b2024;
    border: 1px solid color-mix(in srgb, var(--ink) 32%, #20252a);
    border-radius: 1rem;
    will-change: transform;
  }

  .unit canvas {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 1.62;
  }

  .unit-foot {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.8rem 1rem;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(21, 25, 29, 0.93);
  }

  .card-id {
    color: var(--ink);
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: 0.05em;
  }

  .unit-foot h2 {
    margin: 0;
    color: #edece8;
    font-size: clamp(1.1rem, 1vw, 1.4rem);
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.02em;
  }

  .meter {
    margin-left: auto;
    display: flex;
    gap: 0.2rem;
  }

  .meter i {
    display: block;
    width: 0.3rem;
    height: 0.9rem;
    background: var(--ink);
    opacity: 0.14;
  }

  .monitor {
    position: relative;
    z-index: 5;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: 1.2rem;
    overflow: hidden;
  }

  .monitor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1rem 1.3rem;
    color: var(--text-secondary);
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }

  .monitor-screen {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    background: #000000;
    overflow: hidden;
  }

  .monitor-offline {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    padding: 1.6rem;
    color: #c9ced1;
    font-size: 1.3rem;
    text-align: center;
  }

  .monitor-bar {
    position: relative;
    height: 0.4rem;
    background: var(--border);
  }

  .monitor-fill {
    height: 100%;
    width: 0%;
    background: var(--brand-red);
  }

  .monitor-knob {
    position: absolute;
    top: 50%;
    left: 0%;
    transform: translate(-50%, -50%);
    pointer-events: none;
    line-height: 0;
  }

  .stage-msg {
    margin: 0;
    padding: 0.9rem 1.3rem 0;
    color: var(--text-secondary);
    font-size: 1.25rem;
    line-height: 1.7rem;
  }

  .monitor-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.3rem;
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .timecode {
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-variant-numeric: tabular-nums;
  }

  .source-link {
    color: var(--accent);
    font-weight: 500;
    text-decoration: none;
  }

  .source-link:hover {
    text-decoration: underline;
  }

  @media (max-width: 860px) {
    .rig {
      grid-template-columns: minmax(0, 1fr);
    }

    .cards {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 540px) {
    .cards {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.8rem;
    }

    .meter {
      display: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ee-wash,
    .ee-fx {
      display: none;
    }

    .unit-face {
      transform: none !important;
    }
  }
`

const resolvedInitialTrackIndex = (search: string): number => {
  const clip = new URLSearchParams(search).get('clip')
  const matched = findEasterEggTrack(clip)
  if (!matched) return pickRandomTrackIndex()
  const idx = EASTER_EGG_TRACKS.indexOf(matched)
  return idx >= 0 ? idx : 0
}

/**
 * Hidden 10-click version easter egg stage: synchronized turret grid, projectile volleys, beat-synced
 * header dance and `darude sandstorm` search bar wiggle, plus CS Gun Sounds Song transcript Over-screen pills.
 */
const EasterEggPage = () => {
  useDocumentTitle('Version Secret')
  const [, navigate] = useLocation()
  const search = useSearch()
  const seekHandle = useSetting('seekHandle')

  const [trackIndex, setTrackIndex] = useState(() => resolvedInitialTrackIndex(search))
  const [replayNonce, setReplayNonce] = useState(0)
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  const [fallbackOffline, setFallbackOffline] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [initialAudio, setInitialAudio] = useState(() => {
    const settings = getSettings()
    return { muted: settings.muted, volume: settings.volume }
  })

  const track = EASTER_EGG_TRACKS[trackIndex] ?? EASTER_EGG_TRACKS[0]!
  const limit = track.endAtSeconds ?? Infinity

  const washRef = useRef<HTMLDivElement>(null)
  const fxCanvasRef = useRef<HTMLCanvasElement>(null)
  const captionSkyRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLSpanElement>(null)
  const timecodeRef = useRef<HTMLSpanElement>(null)
  const cardRefs = useRef<(HTMLElement | null)[]>([])
  const rendererRef = useRef<ArenaRenderer | undefined>(undefined)

  const entryOriginRef = useRef(performance.now())
  const localOffsetRef = useRef(0)
  const localOriginRef = useRef(performance.now())
  const localPausedRef = useRef(false)
  const restartLoopRef = useRef<(() => void) | undefined>(undefined)
  const waitingRef = useRef(false)
  const completedRef = useRef(false)
  completedRef.current = completed

  const pausedBackgroundVideoRef = useRef<HTMLVideoElement | null>(null)

  const handleTrackSwitch = useCallback((nextIndex: number) => {
    const settings = getSettings()
    setInitialAudio({ muted: settings.muted, volume: settings.volume })
    setFallbackOffline(false)
    setCompleted(false)
    completedRef.current = false
    setIsPaused(false)
    setStatusMessage(null)
    waitingRef.current = false
    localOffsetRef.current = 0
    localOriginRef.current = performance.now()
    localPausedRef.current = false
    entryOriginRef.current = performance.now()
    setVideoEl(null)
    setTrackIndex(nextIndex)
    setReplayNonce(n => n + 1)
  }, [])

  const clipFromSearch = useMemo(() => new URLSearchParams(search).get('clip'), [search])
  const lastClipParamRef = useRef<string | null>(clipFromSearch)
  useEffect(() => {
    if (clipFromSearch === lastClipParamRef.current) return
    lastClipParamRef.current = clipFromSearch
    const matched = findEasterEggTrack(clipFromSearch)
    if (!matched) return
    const nextIndex = EASTER_EGG_TRACKS.indexOf(matched)
    if (nextIndex >= 0 && nextIndex !== trackIndex) {
      handleTrackSwitch(nextIndex)
    }
  }, [clipFromSearch, trackIndex, handleTrackSwitch])

  // Activate the header logo dance & `darude sandstorm` search override while mounted, and restore on leave.
  useLayoutEffect(() => {
    setEasterEggHeaderActive(true)
    const host = playerHost()
    const pauseBackground = (video: HTMLVideoElement | null) => {
      if (!video || video.paused || video.ended) return
      pausedBackgroundVideoRef.current = video
      video.pause()
    }
    pauseBackground(host.querySelector('video'))
    const onHostPlay = (event: Event) => {
      if (event.target instanceof HTMLVideoElement) pauseBackground(event.target)
    }
    host.addEventListener('play', onHostPlay, true)
    return () => {
      host.removeEventListener('play', onHostPlay, true)
      setEasterEggHeaderActive(false)
      consumeEasterEggReturnPath()
      const pausedBg = pausedBackgroundVideoRef.current
      pausedBackgroundVideoRef.current = null
      if (!pausedBg) return
      queueMicrotask(() => {
        if (!pausedBg.isConnected || pausedBg.ended) return
        const current = getPlayerSession()
        if (!current.videoId) return
        if (current.claimed || !getSettings().logoClosesMiniplayer) {
          void pausedBg.play().catch(() => {})
        }
      })
    }
  }, [])

  const closeStage = useCallback(() => {
    setEasterEggHeaderActive(false)
    const target = consumeEasterEggReturnPath()
    navigate(target || '/')
  }, [navigate])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      closeStage()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeStage])

  const paintTranscript = useCallback((ms: number, reduced: boolean, activeTrackId: string) => {
    const sky = captionSkyRef.current
    if (!sky) return
    if (activeTrackId !== 'jvIKbEMdtXI' || completedRef.current) {
      if (sky.childElementCount > 0) sky.replaceChildren()
      return
    }
    const active = activeTranscriptLines(ms, track.transcript)
    const activeSet = new Set(active.map(item => String(item.index)))
    for (const child of Array.from(sky.children)) {
      const idx = (child as HTMLElement).dataset.line
      if (!idx || !activeSet.has(idx)) child.remove()
    }
    for (const item of active) {
      let pill = sky.querySelector<HTMLElement>(`[data-line="${item.index}"]`)
      if (!pill) {
        pill = document.createElement('span')
        pill.className = 'ee-caption-pill'
        pill.dataset.line = String(item.index)
        pill.textContent = item.text
        pill.style.top = `${item.lane * 3.8}rem`
        sky.append(pill)
      }
      const x = reduced
        ? Math.max(12, (sky.clientWidth - pill.offsetWidth) / 2)
        : sky.clientWidth - (sky.clientWidth + pill.offsetWidth) * item.progress
      pill.style.transform = `translateX(${x}px)`
    }
  }, [track.transcript])

  const finishPlayback = useCallback((pauseVideo = true) => {
    if (completedRef.current) return
    completedRef.current = true
    setCompleted(true)
    setIsPaused(true)
    localPausedRef.current = true
    if (pauseVideo && videoEl && !videoEl.paused) videoEl.pause()
    setStatusMessage('Playback finished.')
    applyEasterEggHeaderBeat(0, false)
    if (washRef.current) washRef.current.style.opacity = '0'
    captionSkyRef.current?.replaceChildren()
  }, [videoEl])

  const handleFatalError = useCallback((_code: number, _message: string) => {
    setFallbackOffline(true)
    setCompleted(false)
    completedRef.current = false
    setIsPaused(false)
    waitingRef.current = false
    localOffsetRef.current = 0
    localOriginRef.current = performance.now()
    localPausedRef.current = false
    entryOriginRef.current = performance.now()
    setStatusMessage('Video unavailable right now; playing animation.')
  }, [])

  const onClipChange = (event: TargetedEvent<HTMLSelectElement>) => {
    const idx = Number(event.currentTarget.value)
    if (!Number.isInteger(idx) || idx < 0 || idx >= EASTER_EGG_TRACKS.length) return
    handleTrackSwitch(idx)
  }

  const toggleTransport = () => {
    if (completedRef.current) {
      handleTrackSwitch(trackIndex)
      return
    }
    if (fallbackOffline || !videoEl) {
      const now = performance.now()
      if (localPausedRef.current) {
        localOriginRef.current = now
        localPausedRef.current = false
        setIsPaused(false)
        restartLoopRef.current?.()
      } else {
        localOffsetRef.current += (now - localOriginRef.current) / 1000
        localPausedRef.current = true
        setIsPaused(true)
      }
      return
    }
    if (videoEl.paused) {
      void videoEl.play().catch(() => {
        setStatusMessage('Press Play in the video monitor to start.')
      })
    } else {
      videoEl.pause()
    }
  }

  useEffect(() => {
    const fxCanvas = fxCanvasRef.current
    const cards = cardRefs.current.filter((card): card is HTMLElement => card !== null)
    if (!fxCanvas || cards.length === 0) return

    const reducedMedia = window.matchMedia(REDUCED_MOTION_QUERY)
    const renderer = createArenaRenderer({
      cards,
      fxCanvas,
      monitorFillEl: fillRef.current,
      map: track.cueMap,
      kit: track.kit,
      isReducedMotion: () => reducedMedia.matches,
    })
    rendererRef.current = renderer

    const readDuration = () => {
      const natural = !fallbackOffline && videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : track.cueMap.duration / 1000
      return Math.min(limit, natural)
    }

    const readClock = () => {
      if (fallbackOffline) {
        return localOffsetRef.current + (localPausedRef.current ? 0 : (performance.now() - localOriginRef.current) / 1000)
      }
      return videoEl?.currentTime ?? 0
    }

    let raf = 0

    const renderFrame = () => {
      const dur = readDuration()
      const rawT = readClock()
      const t = Math.max(0, Math.min(rawT, dur))
      const reduced = reducedMedia.matches
      const stopped = fallbackOffline ? localPausedRef.current : (videoEl ? videoEl.paused || waitingRef.current : true)
      const isDone = completedRef.current

      const pct = dur > 0 ? Math.min(100, (t / dur) * 100) : 0
      if (fillRef.current) fillRef.current.style.width = `${pct}%`
      if (knobRef.current) knobRef.current.style.left = `${pct}%`
      if (timecodeRef.current) timecodeRef.current.textContent = `${formatTimecode(t)} / ${formatTimecode(dur)}`

      if (!isDone && ((t >= limit && limit < Infinity && !videoEl?.seeking) || (fallbackOffline && t >= dur))) {
        renderer.draw(dur, 99)
        paintTranscript(t * 1000, reduced, track.id)
        finishPlayback(true)
        return
      }

      const entryElapsed = (performance.now() - entryOriginRef.current) / 1000
      renderer.draw(t, reduced || isDone ? 99 : entryElapsed)

      const beat = beatAt(t * 1000, track.cueMap.beats)
      const animateChrome = !reduced && !isDone && !stopped
      applyEasterEggHeaderBeat(beat, animateChrome)
      if (washRef.current) {
        const pulse = 0.16 + 0.12 * Math.max(0, Math.cos(Math.PI * (beat - Math.floor(beat))))
        washRef.current.style.opacity = animateChrome ? pulse.toFixed(3) : '0'
      }
      paintTranscript(t * 1000, reduced, track.id)
    }

    const tick = () => {
      raf = 0
      renderFrame()
      const stopped = fallbackOffline
        ? localPausedRef.current
        : (!videoEl || videoEl.paused || videoEl.ended || waitingRef.current)
      if (!completedRef.current && !stopped) {
        raf = requestAnimationFrame(tick)
      }
    }

    const restartLoop = () => {
      cancelAnimationFrame(raf)
      raf = 0
      tick()
    }
    restartLoopRef.current = restartLoop

    const onScroll = () => {
      const stopped = fallbackOffline ? localPausedRef.current : (!videoEl || videoEl.paused || waitingRef.current)
      if (stopped || completedRef.current) renderFrame()
    }

    window.addEventListener('resize', renderFrame)
    window.addEventListener('scroll', onScroll, { passive: true })
    reducedMedia.addEventListener('change', renderFrame)

    if (fallbackOffline) {
      restartLoop()
    } else if (videoEl) {
      const onPlay = () => {
        const pastCap = limit < Infinity && videoEl.currentTime >= limit - 0.1
        if (pastCap) videoEl.currentTime = 0
        if (pastCap || completedRef.current) {
          completedRef.current = false
          setCompleted(false)
          setStatusMessage(null)
        }
        setIsPaused(false)
        restartLoop()
      }
      const onPlaying = () => {
        waitingRef.current = false
        setStatusMessage(null)
        setIsPaused(false)
        restartLoop()
      }
      const onPause = () => {
        setIsPaused(true)
        restartLoop()
      }
      const onWaiting = () => {
        waitingRef.current = true
        restartLoop()
      }
      const onSeeking = () => {
        waitingRef.current = true
        if (completedRef.current && videoEl.currentTime < limit - 0.1) {
          completedRef.current = false
          setCompleted(false)
          setStatusMessage(null)
        }
        restartLoop()
      }
      const onSeeked = () => {
        waitingRef.current = false
        restartLoop()
      }
      const onTimeUpdate = () => {
        if (videoEl.paused || waitingRef.current || completedRef.current) renderFrame()
      }
      const onEnded = () => finishPlayback(false)

      videoEl.addEventListener('play', onPlay)
      videoEl.addEventListener('playing', onPlaying)
      videoEl.addEventListener('pause', onPause)
      videoEl.addEventListener('waiting', onWaiting)
      videoEl.addEventListener('seeking', onSeeking)
      videoEl.addEventListener('seeked', onSeeked)
      videoEl.addEventListener('timeupdate', onTimeUpdate)
      videoEl.addEventListener('loadedmetadata', renderFrame)
      videoEl.addEventListener('ended', onEnded)
      setIsPaused(videoEl.paused)
      restartLoop()

      return () => {
        cancelAnimationFrame(raf)
        restartLoopRef.current = undefined
        window.removeEventListener('resize', renderFrame)
        window.removeEventListener('scroll', onScroll)
        reducedMedia.removeEventListener('change', renderFrame)
        videoEl.removeEventListener('play', onPlay)
        videoEl.removeEventListener('playing', onPlaying)
        videoEl.removeEventListener('pause', onPause)
        videoEl.removeEventListener('waiting', onWaiting)
        videoEl.removeEventListener('seeking', onSeeking)
        videoEl.removeEventListener('seeked', onSeeked)
        videoEl.removeEventListener('timeupdate', onTimeUpdate)
        videoEl.removeEventListener('loadedmetadata', renderFrame)
        videoEl.removeEventListener('ended', onEnded)
        renderer.destroy()
        rendererRef.current = undefined
        applyEasterEggHeaderBeat(0, false)
        captionSkyRef.current?.replaceChildren()
      }
    } else {
      renderFrame()
    }

    return () => {
      cancelAnimationFrame(raf)
      restartLoopRef.current = undefined
      window.removeEventListener('resize', renderFrame)
      window.removeEventListener('scroll', onScroll)
      reducedMedia.removeEventListener('change', renderFrame)
      renderer.destroy()
      rendererRef.current = undefined
      applyEasterEggHeaderBeat(0, false)
      captionSkyRef.current?.replaceChildren()
    }
  }, [track, videoEl, fallbackOffline, limit, finishPlayback, paintTranscript, replayNonce])

  // Restart animation when Play/Pause toggles in offline fallback mode.
  const toggleButtonLabel = completed ? 'Replay' : isPaused ? 'Play' : 'Pause'

  return (
    <div
      css={stageStyle}
      data-easter-egg-stage='true'
      style={{ '--ee-accent': track.kit.accent }}
    >
      <div ref={washRef} className='ee-wash' aria-hidden='true' />
      <canvas ref={fxCanvasRef} className='ee-fx' aria-hidden='true' />
      <div ref={captionSkyRef} className='ee-caption-sky' data-easter-egg-transcript='true' aria-hidden='true' />

      <div className='stage-head'>
        <div>
          <span className='stage-kicker'>FTube / Version secret</span>
          <h1>{track.name}</h1>
        </div>
        <div className='transport'>
          <select
            className='clip-select'
            aria-label='Select clip'
            value={String(trackIndex)}
            onChange={onClipChange}
          >
            {EASTER_EGG_TRACKS.map((item, idx) => (
              <option key={item.id} value={String(idx)}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            type='button'
            onClick={() => handleTrackSwitch(pickRandomTrackIndex(trackIndex))}
          >
            Random clip
          </button>
          <button type='button' className='primary' onClick={toggleTransport}>
            {toggleButtonLabel}
          </button>
          <button type='button' onClick={closeStage}>
            Close
          </button>
        </div>
      </div>

      <div className='rig'>
        <section className='cards' aria-label='Turret channels'>
          {TURRET_MODULES.map((mod, idx) => (
            <article
              key={mod.name}
              className='unit'
              ref={(el: HTMLElement | null) => {
                cardRefs.current[idx] = el
              }}
              style={{ '--ink': mod.ink }}
            >
              <div className='unit-face'>
                <canvas width={300} height={185} aria-hidden='true' />
                <div className='unit-foot'>
                  <span className='card-id'>{`0${idx + 1}`}</span>
                  <h2>{mod.name}</h2>
                  <span className='meter' aria-hidden='true'>
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
              </div>
            </article>
          ))}
        </section>

        <aside className='monitor' aria-label='Source monitor'>
          <div className='monitor-head'>
            <span>{fallbackOffline ? 'Animation mode' : 'Source video'}</span>
            <span>{`${Math.round(track.cueMap.bpm)} BPM`}</span>
          </div>
          <div className='monitor-screen'>
            {fallbackOffline
              ? (
                <div className='monitor-offline'>
                  Playback unavailable in offline mode. Animation continues on timer.
                </div>
              )
              : (
                <VideoPlayer
                  key={`ee:${track.id}:${replayNonce}`}
                  videoId={track.id}
                  title={track.name}
                  onVideoElement={setVideoEl}
                  embed={{
                    autoPlay: true,
                    muted: initialAudio.muted,
                    volume: initialAudio.volume,
                    chromeless: false,
                    showControls: true,
                    disableKeyboard: true,
                    allowFullscreen: false,
                    allowPip: false,
                    fit: 'contain',
                    background: 'black',
                    accentColor: 'red',
                    playsInline: true,
                    isolateSettings: true,
                    endAt: track.endAtSeconds,
                    onEndReached: () => finishPlayback(false),
                    onFatalError: handleFatalError,
                  }}
                />
              )}
          </div>
          <div className='monitor-bar'>
            <div ref={fillRef} className='monitor-fill' />
            <span ref={knobRef} className='monitor-knob'>
              <SeekKnob handle={seekHandle} size={14} />
            </span>
          </div>
          {statusMessage ? <p className='stage-msg' role='status'>{statusMessage}</p> : undefined}
          <div className='monitor-foot'>
            <span ref={timecodeRef} className='timecode'>0:00 / {formatTimecode(limit < Infinity ? limit : track.cueMap.duration / 1000)}</span>
            <Link className='source-link' href={`/watch?v=${encodeURIComponent(track.id)}`}>
              Open in FTube
            </Link>
          </div>
        </aside>
      </div>
    </div>
  )
}

export default EasterEggPage
