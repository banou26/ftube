import type { RefObject, TargetedMouseEvent } from 'preact'
import type { PlayerBarSide } from './control-layout'
import type { SongAnswer } from './song'

import { css } from '@emotion/react'
import { Music } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { searchQueryHref } from '../components/search-filters'
import { Popup, useDismiss } from '../components/ui/popup'
import { identifySong } from './song'

const panelStyle = css`
  &.media {
    width: min(28rem, calc(100vw - 1.6rem));
    padding: 1.2rem 1.6rem;
    font: 400 1.4rem/2rem Roboto, Arial, sans-serif;
    color: var(--text-primary);
  }

  p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  [role='status'] {
    outline: none;
  }

  .title {
    font-weight: 500;
  }

  .artist {
    color: #cccccc;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .actions > * {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 1.6rem;
    background: rgba(255, 255, 255, 0.15);
    color: inherit;
    font: 500 1.3rem/3.2rem Roboto, Arial, sans-serif;
    text-decoration: none;
    cursor: pointer;
  }

  .actions > :hover {
    background: rgba(255, 255, 255, 0.25);
  }
`

const SAID = {
  none: 'No song found',
  silent: 'No music heard',
  paused: 'Play the video first',
  failed: 'Could not identify the song',
} as const

/** Pressing Identify song starts listening. Closing the panel stops it. */
export const SongNote = (
  { video, placement, anchor, onOpenChange }: {
    video: HTMLVideoElement
    placement: PlayerBarSide | 'shorts'
    /** On Shorts the panel opens below the whole control group. */
    anchor?: RefObject<HTMLElement | null>
    onOpenChange: (open: boolean) => void
  },
) => {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const statusRef = useRef<HTMLDivElement>(null)
  const byKeyboard = useRef(false)
  const request = useRef<AbortController | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<'listening' | 'searching'>()
  const [answer, setAnswer] = useState<Exclude<SongAnswer, 'cancelled'>>()
  const song = typeof answer === 'object' ? answer : undefined
  const status = phase === 'searching' ? 'Searching...' : phase ? 'Listening...' : typeof answer === 'string' ? SAID[answer] : undefined

  const close = useCallback(() => {
    request.current?.abort()
    setPhase(undefined)
    setOpen(false)
  }, [])
  const listen = async () => {
    // its buttons go while it listens, and the focus would go with them
    if (panelRef.current?.contains(panelRef.current.ownerDocument.activeElement)) statusRef.current?.focus({ preventScroll: true })
    const { signal } = request.current = new AbortController()
    setAnswer(undefined)
    setPhase('listening')
    const next = await identifySong(video, signal, now => { if (!signal.aborted) setPhase(now) })
    if (signal.aborted) return
    request.current = undefined
    setPhase(undefined)
    if (next === 'cancelled') setOpen(false)
    else setAnswer(next)
  }
  useDismiss({ open, onClose: close, rootRef: triggerRef, panelRef, triggerRef })
  useLayoutEffect(() => {
    if (!open) return
    // Move focus before a quick Escape can return it to the button.
    if (byKeyboard.current) statusRef.current?.focus({ preventScroll: true })
    onOpenChange(true)
    return () => onOpenChange(false)
  }, [open])
  useEffect(() => () => request.current?.abort(), [])

  return (
    <>
      <button
        ref={triggerRef}
        type='button'
        className={placement === 'shorts' ? 'control-btn' : placement === 'left' ? 'control group' : 'control'}
        data-control-id={placement === 'shorts' ? undefined : 'identifySong'}
        data-song-note=''
        aria-label='Identify song'
        aria-haspopup='dialog'
        aria-expanded={open}
        title='Identify song'
        onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => {
          if (open) return close()
          byKeyboard.current = event.detail === 0
          setOpen(true)
          // a song named before shows again at once
          if (!song) void listen()
        }}
      >
        <Music size={placement === 'shorts' ? 20 : 22} strokeWidth={placement === 'shorts' ? 1.75 : 2} />
      </button>
      {open
        ? (
          <Popup
            label='Identify song' role='dialog' align={placement === 'left' ? 'start' : 'end'}
            side={placement === 'shorts' ? 'below' : 'above'} media
            anchor={anchor ?? triggerRef} panelRef={panelRef} panelCss={panelStyle}
          >
            <div ref={statusRef} role='status' tabIndex={-1}>
              {song
                ? (
                  <>
                    <p className='title'>{song.title}</p>
                    <p className='artist'>{song.artist}</p>
                  </>
                )
                : <p>{status}</p>}
            </div>
            {phase
              ? undefined
              : (
                <div className='actions'>
                  {song ? <Link href={searchQueryHref(`${song.artist} ${song.title}`)} onClick={close}>Search</Link> : undefined}
                  {song?.url ? <a href={song.url} target='_blank' rel='noopener noreferrer'>Shazam</a> : undefined}
                  <button type='button' onClick={() => void listen()}>{song ? 'Listen again' : 'Try again'}</button>
                </div>
              )}
          </Popup>
        )
        : undefined}
    </>
  )
}
