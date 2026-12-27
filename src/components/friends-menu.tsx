import type { FriendActivity } from '../social'

import { css } from '@emotion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import { inviteOfLink, joinParty } from '../party/join'
import { askToJoin, friendsAllowedHere, progressOf, useFriends, watchFriends } from '../social/friends'
import { placesOf } from '../social/places'
import { useSocial } from '../social/use-social'
import { PartyAvatar } from './party-avatar'
import { FRIENDS } from './party-friends'
import { Group } from './symbols'
import { Menu, MenuItem, MenuSeparator, useMenu } from './ui/menu'

// clear of the start of a page's first video, since Social brings a frame of its own
const WATCH_AFTER_MS = 5_000

export const listStyle = css`
  width: min(40rem, calc(100vw - 2.4rem));

  .title {
    padding: 0.4rem 1.6rem 0.8rem;
    color: var(--text-primary);
    font-size: 1.5rem;
    font-weight: 500;
  }

  .friend {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    padding: 0.8rem 0;
  }

  .who {
    flex: 1;
    min-width: 0;
  }

  .name,
  .playing bdi {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    display: block;
    font-weight: 500;
  }

  .playing {
    display: flex;
    margin-top: 0.2rem;
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .at {
    flex: none;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  @media (min-width: 421px) {
    .at::before { content: ' • '; white-space: pre; }
  }

  @media (max-width: 420px) {
    .playing { flex-direction: column; }
  }

  .press {
    flex: none;
    padding: 0.7rem 1.2rem;
    border-radius: 1.6rem;
    /* over whatever the row has, which under the mouse is a chip's own colour */
    background: color-mix(in srgb, var(--text-primary) 12%, transparent);
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1.8rem;
  }
`

const triggerStyle = css`
  position: relative;

  .count {
    position: absolute;
    top: 0.4rem;
    right: 0.4rem;
    min-width: 1.6rem;
    padding: 0 0.4rem;
    border-radius: 0.8rem;
    background: var(--membership);
    color: var(--text-inverse);
    font-size: 1.1rem;
    font-weight: 500;
    line-height: 1.6rem;
    text-align: center;
    text-shadow: none;
  }
`

const useSeconds = () => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

const FriendRow = (
  { friend, now, asking, together }: {
    friend: FriendActivity
    now: number
    asking: boolean
    /** Social proved them to be in the party this tab is in, which it does for nobody where FTube's other site opened it. */
    together: boolean
  },
) => {
  const { displayName, title, playback, buttons, asks } = friend
  // the address decides, since every word of the activity is the friend's
  const invite = buttons?.map(({ url }) => inviteOfLink(url)).find(Boolean)
  const isHere = together || (invite !== undefined && invite === party.invite())
  const press = isHere ? undefined : invite ? 'Join' : asking ? 'Asking…' : asks ? 'Ask to join' : undefined
  return (
    <MenuItem
      ariaLabel={[displayName, title, press].filter(Boolean).join(', ')}
      closeOnSelect={press === 'Join'}
      onSelect={() => {
        if (press) void (invite ? joinParty(invite) : askToJoin(friend))
      }}
      label={
        <span className='friend'>
          <PartyAvatar person={friend} size={40} />
          <span className='who'>
            <bdi className='name'>{displayName}</bdi>
            <span className='playing'>
              <bdi>{title}</bdi>
              {playback ? <span className='at'>{progressOf(playback, now)}</span> : undefined}
            </span>
          </span>
          {press ? <span className='press'>{press}</span> : undefined}
        </span>
      }
    />
  )
}

/** The rows of the menu: the friends who play something in FTube now, or the press that lets Social say who they are. */
export const FriendsList = () => {
  const { social, access, retry } = useSocial()
  const { playing, asked } = useFriends()
  const menu = useMenu()
  const now = useSeconds()
  const listRef = useRef<HTMLDivElement>(null)
  // once more when Social loads after all
  useEffect(watchFriends, [social])
  // the answer of a friend leads into their party, also in a menu opened since the ask, and also while it opens
  useLayoutEffect(() => party.subscribe((state) => {
    if (state.status === 'joining' && state.invite) menu?.close()
  }), [])

  const away = access && !access.ready && access.reason === 'unavailable'
  // while Social cannot say, whom it told of before stands for its yes
  const allowed = access?.ready ? Boolean(access.friends) : (!access || away) && playing.length + asked.size > 0
  const unseen = access?.ready && !(access.activity && placesOf(access).friends !== false)
  // who paused is out of Social's list at once, while the ask to join them goes on
  const waiting = [...asked.values()].filter(({ name }) => !playing.some(friend => friend.name === name))
  const friends = allowed ? [...playing, ...waiting.map(friend => ({ ...friend, playback: undefined }))] : []
  const together = new Set(party.roster().map(({ person }) => person?.name))

  // a row that goes takes the focus with it, and the arrow keys and Escape work from a row
  const rows = [access?.ready, allowed, away, ...friends.map(({ name }) => name)].join()
  useLayoutEffect(() => {
    if (document.activeElement === document.body) listRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [rows])

  return (
    <div role='presentation' ref={listRef}>
      {!access && !allowed ? <MenuItem label='Loading…' disabled /> : undefined}
      {away && !allowed
        ? (
          <>
            <MenuItem label='Social is not available right now' disabled />
            <MenuItem label='Try again' closeOnSelect={false} onSelect={retry} />
          </>
        )
        : undefined}
      {access && !away && !allowed
        ? <MenuItem label='Show friends from Social' closeOnSelect={false} onSelect={() => void social?.ask(FRIENDS)} />
        : undefined}
      {allowed && friends.length === 0 ? <MenuItem label='No friends on FTube right now' disabled /> : undefined}
      {friends.map(friend => (
        <FriendRow
          key={friend.name}
          friend={friend}
          now={now}
          asking={asked.has(friend.name)}
          together={together.has(friend.name)}
        />
      ))}
      {allowed && unseen
        ? (
          <>
            <MenuSeparator />
            <MenuItem label='Share what you watch with friends' href='/settings?section=privacy&setting=share-live-activity' />
          </>
        )
        : undefined}
    </div>
  )
}

/** The header's button for the friends who play something in FTube now, with their number where Social may tell it here. */
export const FriendsMenu = () => {
  const { playing } = useFriends()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!friendsAllowedHere()) return
    // a tab in the background draws no frame, so it loads nothing of Social until it shows
    const timer = setTimeout(() => requestAnimationFrame(watchFriends), WATCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  const count = playing.length

  return (
    <Menu
      label='Friends on FTube'
      onOpenChange={setOpen}
      trigger={
        <button
          type='button'
          css={triggerStyle}
          className='icon-button friends-button'
          title='Friends on FTube'
          aria-label={count ? `Friends on FTube: ${count}` : 'Friends on FTube'}
        >
          <Group size={24} filled={open} />
          {count ? <span className='count'>{count}</span> : undefined}
        </button>
      }
    >
      <div css={listStyle} role='presentation'>
        <div className='title'>Friends on FTube</div>
        <FriendsList />
      </div>
    </Menu>
  )
}

export default FriendsMenu
