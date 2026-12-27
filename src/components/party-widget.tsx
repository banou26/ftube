import type { ComponentChildren, RefObject, TargetedEvent } from 'preact'
import type { PartyEndReason, PartyMember, PartyStore } from '../party'

import { css } from '@emotion/react'
import { Check, Copy, ListPlus, LogOut, MonitorPlay, Play, Radio, UserRound } from 'lucide-react'
import { createContext } from 'preact'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'
import { defaultName } from '@banou/social/names'

import { party, PARTY_PATH } from '../party'
import { inviteLink } from '../party/path'
import { useFollowing, useParty, usePartyPresence, useSuggestions } from '../party/use-party'
import { usePlayerSession } from '../player/session'
import { formatCount } from './format'
import { FriendsButton, FriendsTabs } from './friends-menu'
import { PartyAvatar } from './party-avatar'
import { PartyFriends } from './party-friends'
import { PartyHostButton } from './party-host-button'
import { PartySuggestions } from './party-suggestions'
import { suggestVideo } from './queue-actions'
import { useBackCloses } from './ui/back-closes'
import { focusMenuItem } from './ui/menu'
import { Popup, useDismiss } from './ui/popup'
import { partyOrigin } from '../origins'

const rootStyle = css`
  position: relative;
  display: flex;
  align-items: center;
  flex: none;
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

  .suggested {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: var(--accent);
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
  width: min(30rem, calc(100vw - 1.6rem));
  padding: 1.4rem;
  color: var(--text-primary);
  font-size: 1.3rem;

  [role='tabpanel'] > & {
    width: auto;
    padding: 0.8rem 1.6rem;
  }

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

  .suggestions {
    margin-top: 1.2rem;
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

  .people button {
    height: 2.6rem;
    padding: 0 1rem;
    font-size: 1.2rem;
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
    case 'removed': return 'You were removed from the party.'
    case 'blocked': return 'You were blocked from this party.'
    case 'left': return 'You left the party.'
    case 'unavailable': return 'You lost the connection to the party.'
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

/** The people in the room, whoever leads first. */
export const hostFirst = (roster: readonly PartyMember[]) => [...roster].sort((a, b) => Number(b.leader) - Number(a.leader))

type Opener = 'tip' | 'more' | 'room' | 'friends'

const usePanel = (store: PartyStore) => {
  const room = useParty(store)
  // The party page can still say "You left". The header only keeps an ended room that needs attention.
  const state = room.status === 'ended' && room.reason === 'left' ? { status: 'idle' as const } : room
  const [from, show] = useState<Opener>()
  const more = useRef<HTMLButtonElement>(null)
  const tip = useRef<HTMLButtonElement>(null)
  return { store, state, from, show, more, tip }
}

const PartyPanel = createContext<ReturnType<typeof usePanel> | undefined>(undefined)
export const usePartyPanel = () => useContext(PartyPanel)!

/** The room takes over the tip and More as an anchor. The Friends button keeps both tabs in place. */
export const PartyPanelProvider = ({ store = party, children }: { store?: PartyStore, children: ComponentChildren }) => (
  <PartyPanel.Provider value={usePanel(store)}>{children}</PartyPanel.Provider>
)

const RoomPopup = ({ anchor, panelRef, close, back, entry, children }: {
  anchor: RefObject<HTMLButtonElement | null>
  panelRef: RefObject<HTMLDivElement | null>
  close: () => void
  back?: () => void
  entry?: number
  children: ComponentChildren
}) => {
  const tabbed = usePartyPanel().from === 'friends'
  // Popup records the keyboard opener before focus moves into its tab or rows.
  useLayoutEffect(() => {
    if (!tabbed) return
    if (entry === undefined) panelRef.current?.querySelector<HTMLElement>('[role="tab"]')?.focus({ preventScroll: true })
    else focusMenuItem(panelRef.current, entry)
  }, [tabbed])
  return (
    <Popup
      key={tabbed ? 'friends' : 'room'}
      label={tabbed ? 'Friends and Watch together' : 'Watch together'}
      role='dialog'
      anchor={anchor}
      panelRef={panelRef}
    >
      {tabbed ? <FriendsTabs close={close} back={back} fromEnd={entry === -1}>{children}</FriendsTabs> : children}
    </Popup>
  )
}

export const PartyWidget = ({ compact = false }: { compact?: boolean }) => {
  const { state, store, from, show, more, tip } = usePartyPanel()
  usePartyPresence(store)
  const following = useFollowing(store)
  const suggested = useSuggestions(store).length
  const playing = usePlayerSession()
  const open = from !== undefined
  const idle = state.status === 'idle'
  const [copied, setCopied] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const status = useRef<HTMLButtonElement>(null)
  const friends = useRef<HTMLButtonElement>(null)
  const friendRow = useRef<number | undefined>(undefined)
  const tabbed = from === 'friends'
  const roomAnchor = idle ? (from === 'tip' ? tip : more) : status
  const triggerRef = tabbed ? (compact ? more : friends) : roomAnchor
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const wasIdle = useRef(idle)
  const returnToMore = useRef(false)

  const close = useCallback(() => {
    returnToMore.current = false
    show(undefined)
    // A button such as Decline can remove its own row before the panel closes.
    const active = document.activeElement
    if (active === document.body || panelRef.current?.contains(active)) triggerRef.current?.focus()
  }, [show, triggerRef])
  useDismiss({ open, onClose: close, rootRef: triggerRef === more ? panelRef : triggerRef, panelRef, triggerRef })
  const back = () => {
    close()
    returnToMore.current = true
  }
  // Register the submenu above the popup so a phone's Back returns to More first.
  useBackCloses(tabbed && compact, back)
  // A jump over both history entries also closes the parent before this render.
  useLayoutEffect(() => {
    if (!open && returnToMore.current) {
      returnToMore.current = false
      more.current?.click()
    }
  }, [open, more])

  const toggleFriends = (row?: number) => {
    friendRow.current = row
    show(tabbed ? undefined : 'friends')
  }
  useLayoutEffect(() => { friendRow.current = undefined }, [tabbed])

  useEffect(() => () => clearTimeout(copyTimer.current), [])

  useLayoutEffect(() => {
    if (!wasIdle.current && idle && open) close()
    wasIdle.current = idle
  }, [idle, open, close])

  const invite = state.status === 'active' ? state.invite : undefined
  const lastInvite = useRef(invite)
  lastInvite.current = invite ?? lastInvite.current
  // on the origin that opened the room, the one whose rooms are FTube's own there: Social proves nobody in another's
  const link = invite ? inviteLink(partyOrigin(window.location), invite, store.follow.videoId()) : ''

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2_000)
    } catch {}
  }

  const active = state.status === 'active'
  const leads = active && state.isLeader
  const viewers = active ? state.members.length : 0
  const ended = state.status === 'ended' || state.status === 'failed'
  const label = active
    ? (leads ? 'Hosting' : following ? 'Following' : 'Party')
    : state.status === 'joining'
      ? 'Joining…'
      : 'Party ended'

  return (
    <>
      {!idle && (
        <div css={rootStyle}>
          <button
            ref={status}
            type='button'
            css={triggerStyle}
            className={active ? 'live' : ended ? 'ended' : undefined}
            aria-haspopup='dialog'
            aria-expanded={open && !tabbed}
            onClick={() => show(open && !tabbed ? undefined : 'room')}
          >
            {active ? <Radio size={18} strokeWidth={1.75} /> : <MonitorPlay size={18} strokeWidth={1.75} />}
            <span className='label'>{label}</span>
            {active ? <span className='count'>{viewers}</span> : undefined}
            {leads && suggested ? <span className='suggested' role='img' aria-label={formatCount(suggested, 'suggested video')} /> : undefined}
          </button>
        </div>
      )}
      {!compact && <FriendsButton buttonRef={friends} open={tabbed} onToggle={toggleFriends} />}
      {open
        ? (
          <RoomPopup anchor={triggerRef} panelRef={panelRef} close={close} back={compact ? back : undefined} entry={friendRow.current}>
            <div css={panelStyle}>
              {state.status === 'idle'
                ? (
                  <>
                    {!tabbed && <div className='title'>Watch together</div>}
                    <div className='message'>
                      Watch videos in sync with friends. The host controls playback and video switching; guests stay in sync.
                    </div>
                    <div className='actions'>
                      <button type='button' className='primary' onClick={() => void store.create()}>
                        <MonitorPlay size={16} strokeWidth={1.75} />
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
                        <button type='button' onClick={() => void store.leave()}>Cancel</button>
                      </div>
                    </>
                  )
                  : active
                    ? (
                      <>
                        <div className='head'>
                          <span className='title'>{leads ? 'Hosting room' : following ? 'Following host' : 'Not following host'}</span>
                          <span className='meta'>{viewers === 1 ? '1 viewer' : `${viewers} viewers`}</span>
                        </div>
                        {leads || following
                          ? (
                            <div className='message'>
                              {leads
                                ? 'You control playback and video switching for the room.'
                                : 'Host controls playback and video switching. Your player stays in sync.'}
                            </div>
                          )
                          : undefined}
                        <ul className='people' aria-label='In the room'>
                          {hostFirst(store.roster()).map((member) => {
                            const { id, name = defaultName(id), person, leader, self } = member
                            return (
                              <li key={id}>
                                <span className='face'>{person ? <PartyAvatar person={person} size={24} /> : <UserRound size={14} strokeWidth={1.75} />}</span>
                                <span className='name'>{name}</span>
                                {leader || self ? <span className='meta'>{[leader && 'Host', self && 'You'].filter(Boolean).join(', ')}</span> : undefined}
                                <PartyHostButton store={store} member={member} name={name} />
                              </li>
                            )
                          })}
                        </ul>
                        <PartyFriends />
                        {suggested
                          ? (
                            <>
                              <div className='meta suggestions'>Suggested videos</div>
                              <PartySuggestions store={store} onPlay={close} />
                            </>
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
                        {!leads
                          ? (
                            <label className='follow'>
                              <span>Follow host</span>
                              <input
                                type='checkbox'
                                checked={following}
                                onChange={(event: TargetedEvent<HTMLInputElement>) => store.follow.set(event.currentTarget.checked)}
                              />
                            </label>
                          )
                          : undefined}
                        <div className='actions'>
                          {!leads
                            ? (
                              <button type='button' onClick={() => { store.follow.set(true); close() }}>
                                <Play size={14} strokeWidth={1.75} />
                                Catch up
                              </button>
                            )
                            : undefined}
                          {!leads && playing.videoId && playing.title && playing.kind !== 'short' && !store.follow.isOn(playing.videoId)
                            ? (
                              <button type='button' onClick={() => suggestVideo({ id: playing.videoId!, title: playing.title! })}>
                                <ListPlus size={14} strokeWidth={1.75} />
                                Suggest this video
                              </button>
                            )
                            : undefined}
                          <Link href={PARTY_PATH} onClick={close}>
                            Manage
                          </Link>
                          <button type='button' className='danger' onClick={() => void store.leave()}>
                            <LogOut size={14} strokeWidth={1.75} />
                            Leave room
                          </button>
                        </div>
                      </>
                    )
                    : ended
                      ? (
                        <>
                          {!tabbed && <div className='title'>Watch together</div>}
                          <div className='message'>
                            {state.status === 'ended' ? endMessage(state.reason) : failMessage(state.code)}
                          </div>
                          <div className='actions'>
                            {state.status === 'ended' && state.reason === 'unavailable' && lastInvite.current
                              ? (
                                <button type='button' className='primary' onClick={() => void store.join(lastInvite.current!)}>
                                  Rejoin
                                </button>
                              )
                              : (
                                <button type='button' className='primary' onClick={() => { store.dismiss(); void store.create() }}>
                                  Start a new room
                                </button>
                              )}
                            <button type='button' onClick={() => store.dismiss()}>
                              Dismiss
                            </button>
                          </div>
                        </>
                      )
                      : undefined}
            </div>
          </RoomPopup>
        )
        : undefined}
    </>
  )
}

export default PartyWidget
