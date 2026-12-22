import type { TargetedEvent } from 'preact'
import type { PartyEndReason, PartyRosterMember, PartyStore } from '../party'

import { css } from '@emotion/react'
import { Check, Copy, LogOut, Play, Radio, UserRound, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'
import { defaultName } from '@banou/social/names'

import { party, PARTY_PATH, partyLink } from '../party'
import { useParty, usePartyPresence } from '../party/use-party'
import { PartyAvatar } from './party-avatar'
import { Popup, useDismiss } from './ui/popup'
import { partyOrigin } from '../origins'

const rootStyle = css`
  position: relative;
  display: flex;
  align-items: center;
  flex: none;

  &.idle {
    @media (max-width: 656px) {
      display: none;
    }
  }
`

const triggerStyle = css`
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  height: 3.6rem;
  padding: 0 1.2rem;
  border: 1px solid var(--border-strong);
  border-radius: 1.8rem;
  background: transparent;
  color: var(--text-primary);
  font-size: 1.3rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;

  &:hover,
  &[aria-expanded='true'] {
    background: var(--bg-hover);
  }

  &.live {
    border-color: var(--membership);
    color: var(--membership);
  }

  &.ended {
    border-color: var(--danger);
    color: var(--danger);
  }

  .count {
    opacity: 0.85;
  }

  @media (max-width: 1535px) {
    padding: 0 1rem;

    .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
`

const panelStyle = css`
  width: 30rem;
  padding: 1.4rem;
  color: var(--text-primary);
  font-size: 1.3rem;

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
  }

  .title {
    font-size: 1.4rem;
    font-weight: 600;
  }

  .meta {
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .people {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
    max-height: 18rem;
    margin: 1.2rem 0 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  .people li {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .face {
    display: grid;
    flex: none;
    place-items: center;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    background: var(--bg-chip);
    color: var(--text-secondary);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .message {
    margin-top: 0.6rem;
    color: var(--text-secondary);
    line-height: 1.4;
  }

  .link-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-top: 1rem;
  }

  .link-row input {
    flex: 1;
    min-width: 0;
    height: 3.4rem;
    padding: 0 1rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-size: 1.2rem;
    outline: none;
  }

  .follow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    margin-top: 1rem;
    cursor: pointer;
  }

  .follow input {
    width: 1.6rem;
    height: 1.6rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  button,
  .actions a {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    flex: none;
    height: 3.4rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.7rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  button:hover,
  .actions a:hover {
    background: var(--bg-chip-hover);
  }

  button.primary {
    border-color: var(--bg-inverse);
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  button.primary:hover {
    opacity: 0.9;
    background: var(--bg-inverse);
  }

  button.danger {
    color: var(--danger);
  }
`

export const endMessage = (reason: PartyEndReason): string => {
  switch (reason) {
    case 'host-left': return 'Host ended the party.'
    case 'removed': return 'You were removed from the party.'
    case 'blocked': return 'You were blocked from this party.'
    case 'left': return 'You left the party.'
    default: return 'The party ended.'
  }
}

export const failMessage = (code: string): string => {
  switch (code) {
    case 'not-found': return 'That party has ended.'
    case 'full': return 'That party is full.'
    case 'blocked': return 'You are blocked from this party.'
    case 'invalid': return 'That invite link is invalid.'
    case 'unavailable': return 'Watch together is unavailable right now.'
    default: return 'Could not connect to the party.'
  }
}

/** Header control for starting, sharing, following, and leaving a Watch Together session. */
export const PartyWidget = ({ store = party }: { store?: PartyStore } = {}) => {
  const state = useParty(store)
  const presence = usePartyPresence(store)
  const [open, setOpen] = useState(false)
  const [roster, setRoster] = useState<PartyRosterMember[]>([])
  const [copied, setCopied] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const prevStatusRef = useRef(state.status)

  const close = useCallback(() => setOpen(false), [])
  useDismiss({ open, onClose: close, rootRef, panelRef, triggerRef })

  useEffect(() => () => clearTimeout(copyTimer.current), [])

  // Close the popover only when transitioning out of an active/connecting room back to idle.
  useEffect(() => {
    if (prevStatusRef.current !== 'idle' && state.status === 'idle') setOpen(false)
    prevStatusRef.current = state.status
  }, [state.status])

  const invite = state.status === 'active' ? state.invite : undefined
  // on the origin that opened the room, the one whose rooms are FTube's own there: Social proves nobody in another's
  const link = invite ? partyLink(partyOrigin(window.location), invite) : ''

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2_000)
    } catch {}
  }

  const onTrigger = () => {
    setOpen((value) => !value)
  }

  const active = state.status === 'active'
  const memberCount = active ? state.members : 0
  useEffect(() => {
    if (!open || !active) {
      setRoster([])
      return
    }
    let cancelled = false
    void store.roster().then((list) => {
      if (!cancelled) setRoster(list)
    })
    return () => {
      cancelled = true
    }
  }, [open, active, memberCount, presence, store])

  const ended = state.status === 'ended' || state.status === 'failed'
  const label = active
    ? (state.role === 'host' ? 'Hosting' : 'Following')
    : state.status === 'joining'
      ? 'Joining…'
      : ended
        ? 'Party ended'
        : 'Watch together'

  return (
    <div css={rootStyle} className={state.status === 'idle' ? 'idle' : undefined} ref={rootRef}>
      <button
        ref={triggerRef}
        type='button'
        css={triggerStyle}
        className={active ? 'live' : ended ? 'ended' : undefined}
        aria-haspopup='dialog'
        aria-expanded={open}
        onClick={onTrigger}
      >
        {active ? <Radio size={18} strokeWidth={1.75} /> : <Users size={18} strokeWidth={1.75} />}
        <span className='label'>{label}</span>
        {active ? <span className='count'>{state.members}</span> : undefined}
      </button>
      {open
        ? (
          <Popup label='Watch together' role='dialog' align='end' anchor={triggerRef} panelRef={panelRef}>
            <div css={panelStyle}>
              {state.status === 'idle'
                ? (
                  <>
                    <div className='title'>Watch together</div>
                    <div className='message'>
                      Watch videos in sync with friends. The host controls playback and video switching; guests stay in sync.
                    </div>
                    <div className='actions'>
                      <button type='button' className='primary' onClick={() => void store.create()}>
                        <Users size={16} strokeWidth={1.75} />
                        Start a room
                      </button>
                    </div>
                  </>
                )
                : state.status === 'joining'
                  ? (
                    <>
                      <div className='title'>{state.invite ? 'Joining room…' : 'Starting room…'}</div>
                      <div className='message'>Setting up your shared room and invite link.</div>
                      <div className='actions'>
                        <button type='button' onClick={() => { void store.leave(); close() }}>Cancel</button>
                      </div>
                    </>
                  )
                  : active
                    ? (
                      <>
                        <div className='head'>
                          <span className='title'>{state.role === 'host' ? 'Hosting room' : 'Following host'}</span>
                          <span className='meta'>{state.members === 1 ? '1 viewer' : `${state.members} viewers`}</span>
                        </div>
                        <div className='message'>
                          {state.role === 'host'
                            ? 'You control playback and video switching for the room.'
                            : 'Host controls playback and video switching. Your player stays in sync.'}
                        </div>
                        {roster.length > 0
                          ? (
                            <ul className='people' aria-label='In the room'>
                              {roster.map(({ id, host, self }) => {
                                const person = store.personOf(id)
                                return (
                                  <li key={id}>
                                    <span className='face'>{person ? <PartyAvatar person={person} size={24} /> : <UserRound size={14} strokeWidth={1.75} />}</span>
                                    <span className='name'>{store.nameOf(id) ?? defaultName(id)}</span>
                                    {host || self ? <span className='meta'>{[host && 'Host', self && 'You'].filter(Boolean).join(', ')}</span> : undefined}
                                  </li>
                                )
                              })}
                            </ul>
                          )
                          : undefined}
                        <div className='link-row'>
                          <input
                            readOnly
                            value={link}
                            aria-label='Invite link'
                            onFocus={(event: TargetedEvent<HTMLInputElement>) => event.currentTarget.select()}
                          />
                          <button type='button' className='primary' onClick={() => void copy()}>
                            {copied ? <Check size={16} strokeWidth={1.75} /> : <Copy size={16} strokeWidth={1.75} />}
                            {copied ? 'Copied invite' : 'Copy invite'}
                          </button>
                        </div>
                        {state.role === 'guest'
                          ? (
                            <label className='follow'>
                              <span>Follow host</span>
                              <input
                                type='checkbox'
                                checked={store.following()}
                                onChange={(event: TargetedEvent<HTMLInputElement>) => store.setFollowing(event.currentTarget.checked)}
                              />
                            </label>
                          )
                          : undefined}
                        <div className='actions'>
                          {state.role === 'guest'
                            ? (
                              <button type='button' onClick={() => { store.replay(); close() }}>
                                <Play size={14} strokeWidth={1.75} />
                                Catch up
                              </button>
                            )
                            : undefined}
                          <Link href={PARTY_PATH} onClick={close}>
                            Manage
                          </Link>
                          <button type='button' className='danger' onClick={() => { void store.leave(); close() }}>
                            <LogOut size={14} strokeWidth={1.75} />
                            {state.role === 'host' ? 'End room' : 'Leave room'}
                          </button>
                        </div>
                      </>
                    )
                    : ended
                      ? (
                        <>
                          <div className='title'>Watch together</div>
                          <div className='message'>
                            {state.status === 'ended' ? endMessage(state.reason) : failMessage(state.code)}
                          </div>
                          <div className='actions'>
                            <button type='button' className='primary' onClick={() => { store.dismiss(); void store.create() }}>
                              Start a new room
                            </button>
                            <button type='button' onClick={() => { store.dismiss(); close() }}>
                              Dismiss
                            </button>
                          </div>
                        </>
                      )
                      : undefined}
            </div>
          </Popup>
        )
        : undefined}
    </div>
  )
}

export default PartyWidget
