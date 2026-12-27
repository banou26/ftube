import type { TargetedEvent, TargetedSubmitEvent } from 'preact'

import { css } from '@emotion/react'
import { Ban, Check, Copy, LogOut, MonitorPlay, Play, UserX } from 'lucide-react'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useSearch } from 'wouter'
import { NAME_MAX_CHARS } from '@banou/watch-together'
import { defaultName } from '@banou/social/names'

import { useDocumentTitle } from '../app'
import { CardCover, covered } from '../components/card-cover'
import { PartyAvatar } from '../components/party-avatar'
import { PartyFriends } from '../components/party-friends'
import { PartyHostButton } from '../components/party-host-button'
import { PartySuggestions } from '../components/party-suggestions'
import { endMessage, failMessage, hostFirst } from '../components/party-widget'
import { Thumbnail } from '../components/thumbnail'
import { showToast } from '../components/ui/toast'
import { watchHrefFor } from '../components/video-card'
import { inviteFromHash, party } from '../party'
import { inviteLink } from '../party/path'
import { useFollowing, useParty, usePartyPresence, useSuggestions } from '../party/use-party'
import { videoIdOf } from '../party/video'
import { partyOrigin } from '../origins'
import { WATCH_META_QUERY } from '../player/watch-query'

const style = css`
  max-width: 60rem;
  margin: 0 auto;
  padding: 2.4rem 1.6rem 4.8rem;

  h1 {
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 3.2rem;
  }

  .status {
    margin-top: 0.8rem;
    color: var(--text-secondary);
    font-size: 1.4rem;
    line-height: 2rem;
  }

  .status a {
    color: var(--accent);
  }

  .status a:hover {
    text-decoration: underline;
  }

  .linked {
    ${covered}
    display: flex;
    gap: 1.2rem;
    max-width: 44rem;
    margin-top: 1.6rem;
  }

  .still {
    flex: none;
    align-self: flex-start;
    width: min(16.8rem, 40%);
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: 0.8rem;
    background: var(--bg-elevated);
  }

  .still img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* with room for a title of two lines, so that the button stays where it is once the title comes */
  .linked-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    min-width: 0;
    min-height: 8.4rem;
  }

  .linked-title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    overflow-wrap: anywhere;
  }

  .section {
    margin-top: 2.4rem;
    padding-top: 2rem;
    border-top: 1px solid var(--border-subtle);
  }

  .label {
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-secondary);
    margin-bottom: 0.8rem;
  }

  .field {
    display: flex;
    gap: 0.8rem;
  }

  .field input {
    flex: 1;
    min-width: 0;
    height: 4rem;
    padding: 0 1.4rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-size: 1.4rem;
    outline: none;
  }

  .field input:focus {
    border-color: var(--accent-focus);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
    margin-top: 1.6rem;
  }

  .action {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .action:hover {
    background: var(--bg-chip-hover);
  }

  .action.primary {
    border-color: transparent;
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .action.primary:hover {
    background: var(--bg-inverse-hover);
  }

  .action.danger {
    color: var(--danger);
  }

  .roster {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .member {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    padding: 1rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 1rem;
    background: var(--bg-subtle);
  }

  .member-name {
    font-weight: 500;
  }

  .member-handle {
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .badge {
    padding: 0.2rem 0.8rem;
    border-radius: 1rem;
    background: var(--bg-chip);
    color: var(--text-secondary);
    font-size: 1.1rem;
    font-weight: 600;
    text-transform: uppercase;
  }

  .badge.you,
  .badge.friend {
    color: var(--membership);
  }

  .member-actions {
    display: flex;
    gap: 0.6rem;
    margin-left: auto;
  }

  .member-actions .action {
    height: 3.2rem;
    padding: 0 1.2rem;
    font-size: 1.2rem;
  }

  .follow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    max-width: 28rem;
    cursor: pointer;
  }

  .follow input {
    width: 1.8rem;
    height: 1.8rem;
    accent-color: var(--accent);
    cursor: pointer;
  }
`

// the room refuses it for whoever opened it again after everybody was away
const out = (gone: Promise<void>) => gone.catch(() => showToast('Could not remove them'))

/** Whether two invites open one room, by its key. In a link from before FTube's address was verified on FKN, the room's name has another scope. */
const sameRoom = (one: string, other: string | undefined) => one.split('.')[0] === other?.split('.')[0]

/** How long a host who is on a page may take to tell it. A friend who joins is there by then, and saw no other video before. */
const HOST_TELLS_MS = 2_000

/** The video that an invite link names, for somebody whom the link brought to nobody. */
const LinkedVideo = ({ id }: { id: string }) => {
  // The query of the page behind it, which then shows at once. The smaller `video` had no title for 2 of 3 videos from a server's address (2026-12-26).
  const [{ data }] = useQuery({ query: WATCH_META_QUERY, variables: { id } })
  const href = watchHrefFor(id)
  return (
    <div className='linked'>
      <CardCover href={href} />
      <div className='still'><Thumbnail src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} /></div>
      <div className='linked-text'>
        <div className='linked-title'>{data?.watch?.title}</div>
        <Link href={href} className='action primary'>
          <Play size={14} strokeWidth={1.75} />
          Watch it now
        </Link>
      </div>
    </div>
  )
}

const PartyPage = () => {
  useDocumentTitle('Watch together')
  const state = useParty()
  usePartyPresence()
  const following = useFollowing()
  const suggestions = useSuggestions()
  const [hash, setHash] = useState(() => window.location.hash)
  const [name, setName] = useState(() => party.name() ?? '')
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    return () => {
      window.removeEventListener('hashchange', onHash)
      clearTimeout(copyTimer.current)
    }
  }, [])

  const invite = inviteFromHash(hash, window.location.origin)
  const linked = videoIdOf(new URLSearchParams(useSearch()).get('v'))
  // a link that was cut can have lost all of its invite, and names the video still
  const broken = !invite && (hash.length > 1 || linked !== undefined)

  // Join automatically when opened with a valid fragment invite.
  useEffect(() => {
    if (!invite) return
    const current = party.getState()
    if (current.status === 'active' && sameRoom(current.invite, invite)) return
    if (current.status === 'joining' && current.invite === invite) return
    void party.join(invite)
  }, [invite])

  const active = state.status === 'active'
  const leads = active && state.isLeader
  const came = active && sameRoom(state.invite, invite)
  const waits = came && !leads && !party.follow.page()
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!waits) return
    const timer = setTimeout(() => setLate(true), HOST_TELLS_MS)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [waits])
  const members = active ? hostFirst(party.roster()) : []

  // on the origin that opened the room, the one whose rooms are FTube's own there: Social proves nobody in another's
  const link = active ? inviteLink(partyOrigin(window.location), state.invite, party.follow.videoId()) : ''

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2_000)
    } catch {}
  }

  const saveName = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    party.setName(name)
    setName(party.name() ?? '')
  }

  return (
    <main css={style}>
      <h1>Watch together</h1>
      <div className='status'>
        {state.status === 'joining'
          ? 'Connecting to the party…'
          : came && state.members.length === 1
            ? 'Nobody is here right now'
            : leads
              ? <>Hosting room. You control playback and video switching. <Link href='/'>Browse videos</Link></>
              : waits
                ? 'Connected. Waiting for the host to open a video…'
                : active
                  ? <>{following ? 'Following host. Host controls playback and video switching.' : 'Not following host.'} <Link href='/'>Go home</Link></>
                  : broken
                    ? 'This invite link is invalid.'
                    : state.status === 'failed'
                      ? failMessage(state.code)
                      : state.status === 'ended'
                        ? endMessage(state.reason)
                        : 'Not in a party.'}
      </div>
      {linked && (broken || (came && leads) || late) ? <LinkedVideo id={linked} /> : undefined}

      {!active && state.status !== 'joining'
        ? (
          <div className='actions'>
            <button type='button' className='action primary' onClick={() => void party.create()}>
              <MonitorPlay size={16} strokeWidth={1.75} />
              Start watch together
            </button>
            {state.status === 'failed' || state.status === 'ended'
              ? <button type='button' className='action' onClick={() => party.dismiss()}>OK</button>
              : undefined}
          </div>
        )
        : undefined}

      {active
        ? (
          <>
            {suggestions.length
              ? (
                <div className='section'>
                  <div className='label'>Suggested videos</div>
                  <PartySuggestions />
                </div>
              )
              : undefined}

            <div className='section'>
              <div className='label'>Display name</div>
              <form className='field' onSubmit={saveName}>
                <input
                  value={name}
                  maxLength={NAME_MAX_CHARS}
                  placeholder={party.personOf(state.self)?.displayName ?? defaultName(state.self)}
                  aria-label='Display name'
                  onInput={(event: TargetedEvent<HTMLInputElement>) => setName(event.currentTarget.value)}
                />
                <button type='submit' className='action'>
                  <Check size={16} strokeWidth={1.75} />
                  Save
                </button>
              </form>
            </div>

            <div className='section'>
              <div className='label'>Invite link</div>
              <div className='field'>
                <input
                  readOnly
                  value={link}
                  aria-label='Invite link'
                  onFocus={(event: TargetedEvent<HTMLInputElement>) => event.currentTarget.select()}
                />
                <button type='button' className='action primary' onClick={() => void copy()}>
                  {copied ? <Check size={16} strokeWidth={1.75} /> : <Copy size={16} strokeWidth={1.75} />}
                  {copied ? 'Copied invite' : 'Copy invite'}
                </button>
              </div>
            </div>

            {!leads
              ? (
                <div className='section'>
                  <label className='follow'>
                    <span>Follow host</span>
                    <input
                      type='checkbox'
                      checked={following}
                      onChange={(event: TargetedEvent<HTMLInputElement>) => party.follow.set(event.currentTarget.checked)}
                    />
                  </label>
                  <div className='actions'>
                    <button type='button' className='action' onClick={() => party.follow.set(true)}>
                      <Play size={14} strokeWidth={1.75} />
                      Catch up
                    </button>
                  </div>
                </div>
              )
              : undefined}

            <div className='section'>
              <div className='label'>In the party ({members.length})</div>
              <div className='roster'>
                {members.map((member) => {
                  const { person, name = defaultName(member.id) } = member
                  return (
                    <div key={member.id} className='member' data-member={member.id}>
                      <PartyAvatar person={person} size={28} />
                      <span className='member-name'>{name}</span>
                      {person ? <span className='member-handle'>@{person.name}</span> : undefined}
                      {person?.friend ? <span className='badge friend'>Friend</span> : undefined}
                      {member.leader ? <span className='badge'>Host</span> : undefined}
                      {member.self ? <span className='badge you'>You</span> : undefined}
                      <div className='member-actions'>
                        <PartyHostButton className='action' member={member} name={name} />
                        {state.isOwner && !member.self
                          ? (
                            <>
                              <button type='button' className='action danger' onClick={() => void out(party.kick(member.id))}>
                                <UserX size={14} strokeWidth={1.75} />
                                Kick
                              </button>
                              <button type='button' className='action danger' onClick={() => void out(party.ban(member.id))}>
                                <Ban size={14} strokeWidth={1.75} />
                                Ban
                              </button>
                            </>
                          )
                          : undefined}
                      </div>
                    </div>
                  )
                })}
              </div>
              <PartyFriends />
            </div>

            <div className='section'>
              <button type='button' className='action danger' onClick={() => void party.leave()}>
                <LogOut size={16} strokeWidth={1.75} />
                Leave party
              </button>
            </div>
          </>
        )
        : undefined}
    </main>
  )
}

export default PartyPage
