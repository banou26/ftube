import type { TargetedMouseEvent, TargetedPointerEvent, TargetedTouchEvent } from 'preact'

import { css } from '@emotion/react'
import { CircleHelp, VolumeX, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import { getSettings, updateSettings } from '../settings'
import { audioPermissionTip } from './audio-tip'

export { audioPermissionTip }

const style = css`
  position: absolute;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.6rem;
  width: fit-content;
  max-width: calc(100% - 2.4rem);
  color: #ffffff;
  font-family: 'Roboto', Arial, sans-serif;
  cursor: auto;
  pointer-events: none;
  animation: audio-prompt-in 0.18s ease;

  &.video {
    top: 1.2rem;
    left: 1.2rem;
    max-height: calc(100% - 2.4rem);
  }

  /* Lead with * so Emotion keeps :fullscreen on the ancestor. */
  *:fullscreen &.video,
  .embed-title-bar ~ * &.video {
    top: calc(var(--fullscreen-title-top, 2rem) + 4rem);
    max-height: calc(100% - var(--fullscreen-title-top, 2rem) - 5.2rem);
  }

  /* the picture over the seek bar reaches up here on a phone */
  [data-player-surface]:has(.scrubbing) & {
    visibility: hidden;
  }

  &.shorts {
    top: 7.2rem;
    left: 1.2rem;
    max-height: calc(100% - 8.4rem);
  }

  @media (max-width: 600px) {
    &.shorts {
      top: 6.4rem;
      max-height: calc(100% - 7.6rem);
    }
  }

  @keyframes audio-prompt-in {
    from {
      opacity: 0;
      transform: translateY(-0.4rem);
    }

    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }

  .pill {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    max-width: 100%;
    padding: 0.3rem;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 999px;
    background: rgba(15, 15, 15, 0.86);
    backdrop-filter: blur(16px);
    box-shadow: 0 0.8rem 2.4rem rgba(0, 0, 0, 0.45);
    pointer-events: auto;
  }

  .unmute {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    flex: 0 1 auto;
    min-width: 0;
    height: 3rem;
    padding: 0 1rem;
    border: none;
    border-radius: 999px;
    background: #ffffff;
    color: #0f0f0f;
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .unmute span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .unmute svg {
    flex: none;
  }

  .unmute:hover {
    background: #e5e5e5;
  }

  .help,
  .close {
    flex: none;
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: rgba(255, 255, 255, 0.85);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .help:hover,
  .close:hover,
  .help[aria-expanded='true'] {
    background: rgba(255, 255, 255, 0.16);
    color: #ffffff;
  }

  .unmute:focus-visible,
  .help:focus-visible,
  .close:focus-visible {
    outline: 2px solid var(--accent, #3ea6ff);
    outline-offset: 2px;
  }

  .help-card {
    flex: 0 1 auto;
    min-height: 0;
    width: 30rem;
    max-width: 100%;
    box-sizing: border-box;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1rem 1.2rem;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 1.2rem;
    background: rgba(15, 15, 15, 0.92);
    backdrop-filter: blur(16px);
    box-shadow: 0 0.8rem 2.4rem rgba(0, 0, 0, 0.45);
    pointer-events: auto;
  }

  .heading {
    margin: 0;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.7rem;
    color: #ffffff;
  }

  .body {
    margin: 0.4rem 0 0;
    font-size: 1.2rem;
    line-height: 1.6rem;
    color: rgba(255, 255, 255, 0.88);
  }

  .tip {
    margin: 0.4rem 0 0;
    font-size: 1.15rem;
    line-height: 1.55rem;
    color: rgba(255, 255, 255, 0.72);
  }
`

let nextHelpId = 0

/**
 * Compact overlay pill shown when the browser forces playback muted on autoplay.
 *
 * Lets the viewer unmute with a single tap (without pausing playback), toggles
 * a compact site-permission help card on demand, and dismisses itself if sound
 * is turned on through any other player control.
 */
export const AudioPermissionPrompt = (
  { video, onDismiss, placement = 'video', persist = true }: {
    video: HTMLVideoElement
    onDismiss: () => void
    placement?: 'video' | 'shorts'
    persist?: boolean
  },
) => {
  const tip = useMemo(() => audioPermissionTip(), [])
  const [helpOpen, setHelpOpen] = useState(false)
  const helpId = useMemo(() => `audio-permission-help-${++nextHelpId}`, [])
  const rootRef = useRef<HTMLDivElement>(null)
  const helpButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!video.muted && video.volume > 0) {
      onDismiss()
      return
    }
    const onVolumeChange = () => {
      if (!video.muted && video.volume > 0) onDismiss()
    }
    video.addEventListener('volumechange', onVolumeChange)
    return () => video.removeEventListener('volumechange', onVolumeChange)
  }, [video, onDismiss])

  // Layout effect ensures Escape is armed immediately if help opens before the next paint.
  useLayoutEffect(() => {
    if (!helpOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return
      const active = document.activeElement
      const inside = active instanceof Node && Boolean(rootRef.current?.contains(active))
      event.preventDefault()
      event.stopPropagation()
      setHelpOpen(false)
      if (inside) helpButtonRef.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [helpOpen])

  const soundOn = () => {
    const settings = persist ? getSettings() : undefined
    const volume = video.volume || settings?.volume || 1
    video.volume = volume
    video.muted = false
    void video.play().catch(() => {})
    if (settings && (settings.muted || settings.volume <= 0)) updateSettings({ muted: false, volume })
    onDismiss()
  }

  const enableSound = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    soundOn()
  }

  // Chrome pauses a silent video in a tab behind another one, and a host's stops everybody's: a press that starts a party is one
  // for the sound as well
  useEffect(() => party.subscribe(({ status }) => {
    if (status === 'joining' && navigator.userActivation?.isActive) soundOn()
  }), [video, persist])

  const toggleHelp = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    setHelpOpen(open => !open)
  }

  const dismiss = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    onDismiss()
  }

  return (
    <div
      ref={rootRef}
      css={style}
      className={placement}
      role='region'
      aria-label='Audio permission'
      data-audio-prompt
      onTouchStart={(event: TargetedTouchEvent<HTMLDivElement>) => event.stopPropagation()}
      onPointerDown={(event: TargetedPointerEvent<HTMLDivElement>) => event.stopPropagation()}
      onClick={(event: TargetedMouseEvent<HTMLDivElement>) => event.stopPropagation()}
      onDblClick={(event: TargetedMouseEvent<HTMLDivElement>) => event.stopPropagation()}
    >
      <div className='pill'>
        <button type='button' className='unmute' title='Tap for sound' onClick={enableSound}>
          <VolumeX size={15} strokeWidth={2} aria-hidden='true' />
          <span>Tap for sound</span>
        </button>
        <button
          ref={helpButtonRef}
          type='button'
          className='help'
          aria-label='Audio permission help'
          aria-expanded={helpOpen}
          aria-controls={helpId}
          title='How to allow sound by default'
          onClick={toggleHelp}
        >
          <CircleHelp size={15} strokeWidth={2} aria-hidden='true' />
        </button>
        <button
          type='button'
          className='close'
          aria-label='Dismiss audio prompt'
          title='Dismiss'
          onClick={dismiss}
        >
          <X size={15} strokeWidth={2} aria-hidden='true' />
        </button>
      </div>
      {helpOpen
        ? (
          <div id={helpId} className='help-card'>
            <p className='heading'>Sound is muted by your browser</p>
            <p className='body'>Allow audio for this site so videos play with sound by default.</p>
            <p className='tip'>{tip}</p>
          </div>
        )
        : undefined}
    </div>
  )
}
