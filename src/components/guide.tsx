import type { TargetedEvent } from 'preact'
import type { GuideSubscriptionsQuery } from '../generated/graphql'
import type { Follow } from '../groups/store'

import { css } from '@emotion/react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { gql } from '../generated'
import { groupHrefFor, groupTreeOrder, useGroups } from '../groups/store'
import { isPlainHomeClick, requestHomeRefresh } from '../home-refresh'
import { checkGroups, useGroupSyncStatus } from '../groups/sync-live'
import Keycaps from '../navigation/keycaps'
import { chordForRoute, spokenShortcut } from '../navigation/spatial'
import { playlistViewer } from '../player/playlist-data'
import { atHandle, channelKey, useSession } from '../session'
import { useSetting } from '../settings'
import { openEasterEggOverlay, recordVersionClick } from '../easter-egg/header-bridge'
import { sortGuideSubscriptions } from '../subscriptions/guide-order'
import { useChannelPages } from '../subscriptions/channel-pages'
import { byName, useFollows } from '../subscriptions/follows'
import { useLoadedUploadCounts } from '../subscriptions/loaded-uploads'
import {
  channelIdFromPath,
  clearSeenSubscriptions,
  markSubscriptionSeen,
  reconcileSeenSubscriptions,
  useSeenSubscriptions,
} from '../subscriptions/seen'
import { APP_COMMIT_HASH } from '../version'
import { ChannelLetter } from './channel-letter'
import { CreatorLink } from './creator-link'
import { Logo } from './header'
import {
  Channel, ChevronRight, Clips, Downloads, ExpandLess, ExpandMore, Explore, Groups,
  History, Home, Library, Like, List, Live, Menu, Playlists, Shorts, Subscriptions, Unlock, Videos, WatchLater,
} from './symbols'
import { PAGE_BACKDROP_GUIDE_BG } from './page-backdrop'
import { LIKED_VIDEOS_ID, playlistHrefFor, WATCH_LATER_ID } from './playlist'
import { PlaylistShortcuts } from './playlist-shortcuts'
import { useBackCloses } from './ui/back-closes'

const GUIDE_SUBSCRIPTIONS_QUERY = gql(`
  query GuideSubscriptions {
    subscribedChannels {
      id
      name
      avatar
      isLive
      liveVideoId
      hasNewContent
    }
  }
`)

type Subscription = GuideSubscriptionsQuery['subscribedChannels'][number]

type GuideEntry = {
  label: string
  href: string
  Icon: typeof Home
  match?: string
  exact?: boolean
}

const HOME_ENTRY: GuideEntry = { label: 'Home', href: '/', Icon: Home, match: '/', exact: true }
const EXPLORE_ENTRY: GuideEntry = { label: 'Explore', href: '/feed/explore', Icon: Explore, match: '/feed/explore' }
const SHORTS_ENTRY: GuideEntry = { label: 'Shorts', href: '/shorts', Icon: Shorts, match: '/shorts' }
const SUBSCRIPTIONS_ENTRY: GuideEntry = { label: 'Subscriptions', href: '/feed/subscriptions', Icon: Subscriptions, match: '/feed/subscriptions' }

const MAIN_ENTRIES: GuideEntry[] = [HOME_ENTRY, EXPLORE_ENTRY, SHORTS_ENTRY]

const YOU_ENTRY: GuideEntry = { label: 'You', href: '/feed/you', Icon: Library, match: '/feed/you' }

const HISTORY_ENTRY: GuideEntry = { label: 'History', href: '/feed/history', Icon: History, match: '/feed/history' }

const DOWNLOADS_ENTRY: GuideEntry = { label: 'Downloads', href: '/downloads', Icon: Downloads, match: '/downloads' }

const WATCH_LATER_ENTRY: GuideEntry = { label: 'Watch later', href: playlistHrefFor(WATCH_LATER_ID), Icon: WatchLater, match: playlistHrefFor(WATCH_LATER_ID) }

const PLAYLISTS_ENTRY: GuideEntry = { label: 'Playlists', href: '/feed/playlists', Icon: Playlists, match: '/feed/playlists' }

const SIGNED_OUT_ENTRIES: GuideEntry[] = [YOU_ENTRY, HISTORY_ENTRY, WATCH_LATER_ENTRY, PLAYLISTS_ENTRY, DOWNLOADS_ENTRY, SUBSCRIPTIONS_ENTRY]
const MINI_ENTRIES: GuideEntry[] = [...MAIN_ENTRIES, YOU_ENTRY, SUBSCRIPTIONS_ENTRY]

// prefix rather than equality, so a nested route keeps its entry lit; Home's prefix is every path, so it only ever matches exactly
const isActive = (match: string | undefined, path: string, search: string, exact = false) => {
  if (match === undefined) return false
  // wouter's useSearch keeps the leading '?', so it is stripped before joining or the result is '/results??search_query=...' and never matches
  const query = search.startsWith('?') ? search.slice(1) : search
  const current = match.includes('?') && query ? `${path}?${query}` : path
  return exact ? current === match : current === match || current.startsWith(`${match}/`)
}

const GuideLink = ({ entry, showKeycaps = false, onClose }: { entry: GuideEntry, showKeycaps?: boolean, onClose?: () => void }) => {
  const [path] = useLocation()
  const search = useSearch()
  const kbNav = useSetting('keyboardNavigation')
  const descId = useId()
  const active = isActive(entry.match, path, search, entry.exact)
  const chord = kbNav ? chordForRoute(entry.href) : undefined
  const onClick = entry.href === '/'
    ? (event: MouseEvent) => {
        if (!isPlainHomeClick(event, path) || search) return
        event.preventDefault()
        onClose?.()
        requestHomeRefresh()
      }
    : undefined
  return (
    <>
      <Link
        href={entry.href}
        className={active ? 'item active' : 'item'}
        aria-current={active ? 'page' : undefined}
        aria-describedby={chord ? descId : undefined}
        onClick={onClick}
      >
        <entry.Icon size={24} filled={active} />
        <span className='label'>{entry.label}</span>
        {chord && showKeycaps ? <Keycaps keys={chord.keys} dataHint={chord.shortcut} class='guide-kbd' /> : undefined}
      </Link>
      {chord ? <span id={descId} className='sr-only'>Shortcut: {spokenShortcut(chord.keys)}</span> : undefined}
    </>
  )
}

const GUIDE_PAGE_SIZE = 7
const DIRECTORY_ENTRY: GuideEntry = { label: 'All subscriptions', href: '/feed/channels', Icon: List, match: '/feed/channels' }

const UpdateBadge = ({ count }: { count?: number }) => {
  if (!count) return <span className='sub-new-dot' role='img' aria-label='New content' title='New content' />
  const label = `New content, ${count} loaded ${count === 1 ? 'upload' : 'uploads'} in Subscriptions`
  return <span className='sub-new-count' role='img' aria-label={label} title={label}>{count > 99 ? '99+' : count}</span>
}

/** YouTube's subscriptions, or the channels followed in FTube while signed out of it. */
const SubscriptionRail = ({ follows }: { follows?: readonly Follow[] }) => {
  const { ready, signedIn, accounts, handle } = useSession()
  const [path] = useLocation()
  const [expanded, setExpanded] = useState(true)
  const [filter, setFilter] = useState('')
  const listId = useId()
  const account = accounts.find(entry => entry.selected)
  const counts = useLoadedUploadCounts(signedIn ? account ? channelKey(account) : handle : undefined)
  const seen = useSeenSubscriptions()
  const [{ data }] = useQuery({ query: GUIDE_SUBSCRIPTIONS_QUERY, pause: !signedIn })
  const channels: (Pick<Subscription, 'id' | 'name'> & Partial<Subscription>)[] = follows ? byName(follows) : data?.subscribedChannels ?? []

  useEffect(() => {
    if (ready && !signedIn) clearSeenSubscriptions()
  }, [ready, signedIn])

  useEffect(() => {
    const channelId = channelIdFromPath(path)
    if (signedIn && channelId) markSubscriptionSeen(channelId)
  }, [path, signedIn])

  useEffect(() => {
    if (data?.subscribedChannels) reconcileSeenSubscriptions(data.subscribedChannels)
  }, [data])

  const kbNav = useSetting('keyboardNavigation')
  const subDescId = useId()
  const subChord = kbNav ? chordForRoute('/feed/subscriptions') : undefined
  const needle = filter.trim().toLowerCase()
  const matching = needle ? channels.filter(channel => channel.name.toLowerCase().includes(needle)) : channels
  const { rows, controls } = useChannelPages(sortGuideSubscriptions(matching), GUIDE_PAGE_SIZE, 'guide subscriptions', needle)
  const subscriptionsActive = isActive('/feed/subscriptions', path, '')

  return (
    <div className='section'>
      <div className='subscriptions-heading'>
        <Link
          href='/feed/subscriptions'
          className={[
            'section-title',
            'section-link',
            subChord ? 'with-kb-hints' : undefined,
            subscriptionsActive ? 'active' : undefined,
          ].filter(Boolean).join(' ')}
          aria-current={subscriptionsActive ? 'page' : undefined}
          aria-describedby={subChord ? subDescId : undefined}
        >
          Subscriptions
          {subChord ? <Keycaps keys={subChord.keys} dataHint={subChord.shortcut} class='guide-kbd' /> : undefined}
        </Link>
        {subChord ? <span id={subDescId} className='sr-only'>Shortcut: {spokenShortcut(subChord.keys)}</span> : undefined}
        <button
          type='button'
          className='folder-toggle'
          aria-label='Subscription shortcuts'
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? <ExpandLess size={20} /> : <ExpandMore size={20} />}
        </button>
      </div>
      <GuideLink entry={DIRECTORY_ENTRY} showKeycaps />
      <div id={listId} hidden={!expanded}>
        {(channels.length > GUIDE_PAGE_SIZE || filter) && (
          <input
            type='search'
            value={filter}
            className='filter-subscriptions'
            aria-label='Filter guide subscriptions'
            placeholder='Filter channels'
            onInput={(event: TargetedEvent<HTMLInputElement>) => setFilter(event.currentTarget.value)}
          />
        )}
        {controls}
        {needle && !rows.length && <p className='no-shortcuts' role='status'>No matching channels</p>}
        {rows.map(channel => {
          const channelHref = `/channel/${channel.id}`
          const href = channel.isLive && channel.liveVideoId
            ? `/watch?v=${encodeURIComponent(channel.liveVideoId)}`
            : channel.isLive
              ? `${channelHref}/live`
              : channelHref
          const active = isActive(channelHref, path, '')
          return (
            <CreatorLink
              key={channel.id}
              channel={{ ...channel, isSubscribed: true }}
              href={href}
              className={active ? 'item active' : 'item'}
              aria-current={active ? 'page' : undefined}
              onClick={() => { if (signedIn) markSubscriptionSeen(channel.id) }}
            >
              {channel.avatar
                ? <img className='avatar' loading='lazy' src={channel.avatar} alt='' referrerpolicy='no-referrer' />
                : <ChannelLetter channel={channel} className='avatar fallback' />}
              <span className='label channel-name'>{channel.name}</span>
              {channel.isLive
                ? (
                  <span className='sub-live-icon' role='img' aria-label='Live' title='Live'>
                    <Live size={16} />
                  </span>
                )
                : channel.hasNewContent && !seen.has(channel.id)
                  ? <UpdateBadge count={counts.get(channel.id)} />
                  : undefined}
            </CreatorLink>
          )
        })}
      </div>
    </div>
  )
}

const GroupsSection = () => {
  const groups = useGroups()
  const sync = useGroupSyncStatus()
  const [path] = useLocation()
  const [expanded, setExpanded] = useState(false)
  const [collapsed, setCollapsed] = useState<string[]>([])

  if (groups.length === 0 && sync.state !== 'locked') return null

  const collapsedSet = new Set(collapsed)
  const tree = groupTreeOrder(groups)
  const visible: typeof tree = []
  let hiddenBelow: number | undefined
  for (const node of tree) {
    if (hiddenBelow !== undefined) {
      if (node.depth > hiddenBelow) continue
      hiddenBelow = undefined
    }
    visible.push(node)
    if (node.hasChildren && collapsedSet.has(node.group.id)) hiddenBelow = node.depth
  }

  const toggleCollapse = (id: string) => {
    setCollapsed(current => current.includes(id) ? current.filter(kept => kept !== id) : [...current, id])
  }

  return (
    <div className='section'>
      <button
        type='button'
        className='section-title section-link section-toggle'
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        Groups
        {expanded ? <ExpandLess size={20} /> : <ExpandMore size={20} />}
      </button>
      {expanded
        ? (
          <>
            {visible.map(({ group, depth, hasChildren }) => {
              const href = groupHrefFor(group.id)
              const active = path === href
              const isCollapsed = collapsedSet.has(group.id)
              return (
                <div
                  key={group.id}
                  className={depth > 0 ? 'group-row nested' : 'group-row'}
                  data-depth={depth}
                  style={depth > 0 ? { paddingLeft: `${Math.min(depth, 4) * 1.6}rem` } : undefined}
                >
                  <Link
                    href={href}
                    className={active ? 'item active' : 'item'}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span className='emoji' aria-hidden='true'>{group.emoji}</span>
                    <span className='label channel-name'>{group.name}</span>
                  </Link>
                  {hasChildren
                    ? (
                      <button
                        type='button'
                        className='folder-toggle'
                        aria-label={isCollapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleCollapse(group.id)}
                      >
                        {isCollapsed ? <ChevronRight size={16} /> : <ExpandMore size={16} />}
                      </button>
                    )
                    : undefined}
                </div>
              )
            })}
            {sync.state === 'locked' && sync.lib
              ? (
                <button
                  type='button'
                  className='item'
                  onClick={() => void sync.lib!.fs.unlock().then(() => void checkGroups().catch(() => {}), () => {})}
                >
                  <Unlock size={24} />
                  <span className='label'>Unlock to sync groups</span>
                </button>
              )
              : undefined}
          </>
        )
        : undefined}
    </div>
  )
}

type YouGuideEntry = GuideEntry & { collapsible: boolean }

const PlaylistSection = ({ viewer }: { viewer?: string }) => {
  const [expanded, setExpanded] = useState(false)
  const shortcutsId = useId()
  return (
    <>
      <div className='group-row playlists-heading'>
        <GuideLink entry={PLAYLISTS_ENTRY} showKeycaps />
        <button
          type='button'
          className='folder-toggle'
          aria-label='Playlist shortcuts'
          aria-expanded={expanded}
          aria-controls={shortcutsId}
          disabled={!viewer}
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? <ExpandLess size={20} /> : <ExpandMore size={20} />}
        </button>
      </div>
      <div className='playlist-shortcuts' id={shortcutsId} hidden={!expanded}>
        {expanded && viewer && <PlaylistShortcuts />}
      </div>
    </>
  )
}

const YouSection = ({ handle, viewer }: { handle?: string, viewer?: string }) => {
  const [path] = useLocation()
  const [expanded, setExpanded] = useState(false)
  const kbNav = useSetting('keyboardNavigation')
  const youDescId = useId()
  const youChord = kbNav ? chordForRoute(YOU_ENTRY.href) : undefined
  const active = isActive(YOU_ENTRY.match, path, '')
  const channelBase = handle ? `/channel/${atHandle(handle)}` : '/account'
  const entries: YouGuideEntry[] = [
    { ...HISTORY_ENTRY, collapsible: false },
    { ...WATCH_LATER_ENTRY, collapsible: false },
    { label: 'Liked videos', href: playlistHrefFor(LIKED_VIDEOS_ID), Icon: Like, match: playlistHrefFor(LIKED_VIDEOS_ID), collapsible: false },
    { ...PLAYLISTS_ENTRY, collapsible: false },
    { label: 'Groups', href: '/feed/groups', Icon: Groups, match: '/feed/groups', collapsible: false },
    { ...DOWNLOADS_ENTRY, collapsible: false },
    { label: 'Your channel', href: channelBase, Icon: Channel, match: channelBase, exact: true, collapsible: true },
    { label: 'Your videos', href: handle ? `${channelBase}/videos` : '/account', Icon: Videos, match: handle ? `${channelBase}/videos` : '/account', collapsible: true },
    { label: 'Clips', href: '/feed/clips', Icon: Clips, match: '/feed/clips', collapsible: true },
  ]
  const visible = expanded ? entries : entries.filter(entry => !entry.collapsible)

  return (
    <div className='section'>
      <Link
        href={YOU_ENTRY.href}
        className={[
          'section-title',
          'section-link',
          youChord ? 'with-kb-hints' : undefined,
          active ? 'active' : undefined,
        ].filter(Boolean).join(' ')}
        aria-current={active ? 'page' : undefined}
        aria-describedby={youChord ? youDescId : undefined}
      >
        You
        <ChevronRight size={20} />
        {youChord ? <Keycaps keys={youChord.keys} dataHint={youChord.shortcut} class='guide-kbd' /> : undefined}
      </Link>
      {youChord ? <span id={youDescId} className='sr-only'>Shortcut: {spokenShortcut(youChord.keys)}</span> : undefined}
      {visible.map(entry => entry.href === PLAYLISTS_ENTRY.href
        ? <PlaylistSection key={viewer ?? 'pending'} viewer={viewer} />
        : <GuideLink key={entry.label} entry={entry} showKeycaps />)}
      <button
        type='button'
        className='item show-toggle'
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        {expanded
          ? <ExpandLess size={20} />
          : <ExpandMore size={20} />}
        <span className='label'>{expanded ? 'Show less' : 'Show more'}</span>
      </button>
    </div>
  )
}

const sectionsStyle = css`
  .section {
    padding-bottom: 1.2rem;
  }

  .section + .section {
    border-top: 1px solid var(--border-subtle);
    margin-top: 1.2rem;
    padding-top: 1.2rem;
  }

  .section-title {
    padding: 0.6rem 1.2rem;
    font-size: 1.6rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .section-link {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    width: fit-content;
    border-radius: 1rem;
    transition: background 0.15s ease;
  }

  .section-link.with-kb-hints {
    width: 100%;
  }

  .guide-kbd {
    margin-left: auto;
  }

  .section-toggle {
    border: none;
    background: transparent;
    font-family: inherit;
    cursor: pointer;
  }

  .section-link:hover {
    background: var(--bg-hover);
  }

  .section-link.active {
    background: var(--bg-selected);
  }

  .item {
    display: flex;
    align-items: center;
    gap: 2.4rem;
    height: 4rem;
    padding: 0 1.2rem;
    border-radius: 1rem;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 400;
    white-space: nowrap;
    transition: background 0.15s ease;
  }

  button.item {
    width: 100%;
    border: none;
    background: transparent;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }

  .item svg {
    flex: none;
  }

  .item .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .emoji {
    flex: none;
    width: 2.4rem;
    font-size: 2rem;
    line-height: 2.4rem;
    text-align: center;
  }

  .item:hover {
    background: var(--bg-hover);
  }

  .item.active {
    background: var(--bg-selected);
    font-weight: 500;
  }

  .group-row {
    display: flex;
    align-items: center;
  }

  .group-row .item {
    flex: 1;
    min-width: 0;
  }

  .group-row.nested .item {
    gap: 1.2rem;
    height: 3.6rem;
  }

  .folder-toggle {
    flex: none;
    width: 2.8rem;
    height: 2.8rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .folder-toggle:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .avatar {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-chip);
  }

  .avatar.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.2rem;
    font-weight: 500;
  }

  .channel-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sub-live-icon {
    flex: none;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    color: #ff4e45;
  }

  .subscriptions-heading {
    display: flex;
    align-items: center;
  }

  .subscriptions-heading .section-link {
    flex: 1;
    min-width: 0;
  }

  .subscriptions-heading .folder-toggle, .playlists-heading .folder-toggle {
    width: 3.6rem;
    height: 3.6rem;
  }

  .playlist-shortcuts { padding-left: 2.4rem; }
  .playlist-shortcuts .item { height: 3.6rem; }

  .filter-subscriptions {
    width: 100%;
    min-width: 0;
    height: 3.6rem;
    margin: 0.4rem 0;
    padding: 0 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
  }

  .no-shortcuts {
    color: var(--text-secondary);
    padding: 1.2rem;
  }

  .sub-new-count {
    flex: none;
    margin-left: auto;
    padding: 0 0.5rem;
    min-width: 2rem;
    border-radius: 1rem;
    color: var(--text-inverse);
    background: var(--accent);
    text-align: center;
    font-size: 1.2rem;
    line-height: 2rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .sub-new-dot {
    flex: none;
    margin-left: auto;
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: var(--accent);
  }

  .show-toggle {
    width: 100%;
    border: none;
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
  }

  .footer {
    border-top: 1px solid var(--border-subtle);
    margin-top: 1.2rem;
    padding: 1.6rem 1.2rem;
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.8rem;
  }

  .footer-links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 0.8rem;
    font-weight: 500;
    margin-bottom: 1.2rem;
  }

  .footer-links a {
    display: inline-flex;
    min-height: 2.4rem;
    align-items: center;
    gap: 0.4rem;
  }

  .copyright {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.8rem;
  }

  .version {
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    color: inherit;
    font: inherit;
    font-variant-numeric: tabular-nums;
    cursor: default;
    appearance: none;
  }

  .version:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
    border-radius: 0.2rem;
  }
`

const FTUBE_REPO_URL = 'https://github.com/banou26/ftube'
const DISCORD_URL = 'https://discord.gg/ng6MtBRjUV'

const GitHubIcon = () => (
  <svg width='14' height='14' viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>
    <path d='M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12' />
  </svg>
)

const GuideSections = ({ onActivateEasterEgg, onClose }: { onActivateEasterEgg?: () => void, onClose?: () => void } = {}) => {
  const session = useSession()
  const { handle, ready, signedIn } = session
  const follows = useFollows()
  const hideShorts = useSetting('hideShorts')
  const mainEntries = hideShorts ? MAIN_ENTRIES.filter(entry => entry.href !== '/shorts') : MAIN_ENTRIES
  // until the session answers, keep the signed-in layout, so a signed-in guide never rearranges itself on load
  const signedOut = ready && !signedIn
  const viewer = playlistViewer(session)
  const following = Boolean(follows?.length)
  const signedOutEntries = following ? SIGNED_OUT_ENTRIES.filter(entry => entry !== SUBSCRIPTIONS_ENTRY) : SIGNED_OUT_ENTRIES
  return (
    <div css={sectionsStyle}>
      <div className='section'>
        {mainEntries.map(entry => <GuideLink key={entry.label} entry={entry} showKeycaps onClose={onClose} />)}
        {signedOut
          ? signedOutEntries.map(entry => entry === PLAYLISTS_ENTRY
            ? <PlaylistSection key={entry.label} viewer={viewer} />
            : <GuideLink key={entry.label} entry={entry} showKeycaps onClose={onClose} />)
          : undefined}
      </div>
      {signedOut ? undefined : <YouSection handle={handle} viewer={viewer} />}
      <GroupsSection />
      {(!signedOut || following) && <SubscriptionRail follows={follows} />}
      <div className='footer'>
        <div className='footer-links'>
          <Link href='/privacy'>Privacy</Link>
          <a href={FTUBE_REPO_URL} target='_blank' rel='noopener noreferrer'>
            <GitHubIcon />
            GitHub
          </a>
          <a href={DISCORD_URL} target='_blank' rel='noopener noreferrer' title='The Orange Room on Discord'>
            <svg width='14' height='14' viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>
              <path d='M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z' />
            </svg>
            Discord
          </a>
        </div>
        <div className='copyright'>
          <span>© 2026 FTube</span>
          <button
            type='button'
            className='version'
            data-app-version={APP_COMMIT_HASH}
            data-app-commit={APP_COMMIT_HASH}
            onClick={() => {
              if (!recordVersionClick()) return
              openEasterEggOverlay()
              onActivateEasterEgg?.()
            }}
          >
            {APP_COMMIT_HASH}
          </button>
        </div>
      </div>
    </div>
  )
}

const expandedStyle = css`
  position: fixed;
  top: var(--header-bottom);
  bottom: 0;
  left: 0;
  width: var(--guide-width);
  padding: 1.2rem;
  overflow-y: auto;
  background: var(--bg-base);
  transition: background 0.2s ease;
  z-index: var(--z-guide);

  html[data-page-backdrop='true'] &:not(.transparent) {
    background: ${PAGE_BACKDROP_GUIDE_BG};
    backdrop-filter: blur(10px);
  }

  &.transparent {
    background: transparent;
  }

  &.transparent .item,
  &.transparent .section-title {
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &.transparent .item svg {
    filter: var(--ambient-glass-icon-shadow, drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5)));
  }

  &.transparent .item.active,
  &.transparent .section-link.active {
    background: var(--ambient-guide-active-bg, rgba(255, 255, 255, 0.14));
  }

  &.transparent .item.active:hover,
  &.transparent .section-link.active:hover {
    background: var(--ambient-guide-active-hover-bg, rgba(255, 255, 255, 0.2));
  }
`

const miniStyle = css`
  position: fixed;
  top: var(--header-bottom);
  bottom: 0;
  left: 0;
  width: var(--guide-mini-width);
  padding: 0 0.4rem;
  overflow-y: auto;
  background: var(--bg-base);
  transition: background 0.2s ease;
  z-index: var(--z-guide);

  html[data-page-backdrop='true'] &:not(.transparent) {
    background: ${PAGE_BACKDROP_GUIDE_BG};
    backdrop-filter: blur(10px);
  }

  &.transparent {
    background: transparent;
  }

  &.transparent .item {
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &.transparent .item svg {
    filter: var(--ambient-glass-icon-shadow, drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5)));
  }

  .item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.6rem;
    padding: 1.6rem 0;
    border-radius: 1rem;
    color: var(--text-primary);
    transition: background 0.15s ease;
  }

  .item:hover {
    background: var(--bg-hover);
  }

  .item:focus-visible {
    outline: 2px solid var(--accent-focus, var(--accent));
    outline-offset: -2px;
  }

  .item .label {
    font-size: 1rem;
  }

  .item.active,
  .item.active:hover {
    background: var(--bg-selected);
  }

  &.transparent .item.active {
    background: var(--ambient-guide-active-bg, rgba(255, 255, 255, 0.14));
  }

  &.transparent .item.active:hover {
    background: var(--ambient-guide-active-hover-bg, rgba(255, 255, 255, 0.2));
  }

  .item.active .label {
    font-weight: 600;
  }
`

const drawerStyle = css`
  position: fixed;
  inset: var(--fkn-inset-top, 0px) 0 0;
  z-index: var(--z-drawer);

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--bg-scrim);
  }

  .panel {
    position: absolute;
    top: 0;
    left: 0;
    bottom: 0;
    width: calc(var(--guide-width) + env(safe-area-inset-left, 0px));
    padding: 0 0 env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
    overflow-y: auto;
    background: var(--bg-base);
    animation: guide-slide-in 0.2s ease;
  }

  @keyframes guide-slide-in {
    from {
      transform: translateX(-100%);
    }

    to {
      transform: translateX(0);
    }
  }

  .panel-header {
    position: sticky;
    top: 0;
    display: flex;
    align-items: center;
    gap: 1.6rem;
    height: var(--header-height);
    padding: 0 1.6rem;
    background: var(--bg-base);
    z-index: 1;
  }

  .icon-button {
    flex: none;
    width: 4rem;
    height: 4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .icon-button:hover {
    background: var(--bg-hover);
  }

  .panel-sections {
    padding: 1.2rem;
  }

  /* Match header.tsx narrow breakpoints so the drawer's Close button and logo align with the header. */
  @media (max-width: 656px) {
    .panel-header {
      padding: 0 0.8rem;
    }
  }

  @media (max-width: 399px) {
    .panel-header {
      padding: 0 0.4rem;
      gap: 0.4rem;
    }

    .icon-button {
      width: 3.2rem;
      height: 3.2rem;
    }
  }

  @media (max-width: 340px) {
    .panel-header {
      padding: 0 0.2rem;
      gap: 0.2rem;
    }

    .icon-button {
      width: 2.8rem;
      height: 2.8rem;
    }
  }
`

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const getVisibleFocusable = (container: HTMLElement): HTMLElement[] =>
  [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
  )

const markBackgroundInert = (drawerRoot: HTMLElement): (() => void) => {
  const saved: { el: HTMLElement, inert: boolean, addedHidden: boolean }[] = []
  let current: HTMLElement | null = drawerRoot
  while (current && current !== document.body) {
    const parent: HTMLElement | null = current.parentElement
    if (!parent) break
    for (const sibling of parent.children) {
      if (sibling === current || !(sibling instanceof HTMLElement)) continue
      // The player can change its own aria-hidden while a drawer link navigates.
      // Inert blocks interaction without overwriting that live state.
      const addedHidden = !sibling.hasAttribute('aria-hidden')
      saved.push({ el: sibling, inert: sibling.inert, addedHidden })
      sibling.inert = true
      if (addedHidden) sibling.setAttribute('aria-hidden', 'true')
    }
    current = parent
  }
  return () => {
    for (const entry of saved) {
      entry.el.inert = entry.inert
      if (entry.addedHidden) entry.el.removeAttribute('aria-hidden')
    }
  }
}

export const Guide = (
  { variant, onClose, transparent, focusExplore = false }:
  { variant: 'expanded' | 'mini' | 'drawer', onClose?: () => void, transparent?: boolean, focusExplore?: boolean }
) => {
  const [location] = useLocation()
  const hideShorts = useSetting('hideShorts')
  const ambientMode = useSetting('ambientMode')
  const ambientArea = useSetting('ambientArea')
  const isShortsRoute = location.startsWith('/shorts/')
  const isTransparent = variant !== 'drawer' && (transparent ?? (!hideShorts && isShortsRoute && ambientMode && ambientArea === 'full-page'))
  const miniEntries = hideShorts ? MINI_ENTRIES.filter(entry => entry.href !== '/shorts') : MINI_ENTRIES
  const drawerRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useBackCloses(variant === 'drawer', () => onClose?.())

  // Move focus into the modal drawer before paint, trap Tab/Shift+Tab, block background AT/keyboard, and restore opener focus on close.
  useLayoutEffect(() => {
    if (variant !== 'drawer') return
    const drawer = drawerRef.current
    const panel = panelRef.current
    if (!drawer || !panel) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restoreBackground = markBackgroundInert(drawer)
    const explore = focusExplore ? panel.querySelector<HTMLElement>(`a[href="${EXPLORE_ENTRY.href}"]`) : null
    const initial = explore ?? getVisibleFocusable(panel)[0] ?? panel
    initial.focus()

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current?.()
        return
      }
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      const focusable = getVisibleFocusable(panel)
      if (focusable.length === 0) {
        panel.focus()
        return
      }
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const index = active ? focusable.indexOf(active) : -1
      const nextIndex = index === -1
        ? (event.shiftKey ? focusable.length - 1 : 0)
        : (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length
      focusable[nextIndex]!.focus()
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.body.style.overflow = previousOverflow
      restoreBackground()
      if (previous?.isConnected) previous.focus()
    }
  }, [variant, focusExplore])

  return (
    variant === 'mini'
      ? (
        <nav css={miniStyle} className={isTransparent ? 'transparent' : undefined} aria-label='Guide'>
          {miniEntries.map(entry => <GuideLink key={entry.label} entry={entry} />)}
        </nav>
      )
      : variant === 'drawer'
        ? (
          <div ref={drawerRef} css={drawerStyle}>
            <div className='scrim' onClick={onClose} />
            <nav ref={panelRef} className='panel' role='dialog' aria-modal='true' aria-label='Guide' tabIndex={-1}>
              <div className='panel-header'>
                <button type='button' className='icon-button' aria-label='Close guide' onClick={onClose}>
                  <Menu size={24} />
                </button>
                <Logo />
              </div>
              <div className='panel-sections'>
                <GuideSections onActivateEasterEgg={onClose} onClose={onClose} />
              </div>
            </nav>
          </div>
        )
        : (
          <nav css={expandedStyle} className={isTransparent ? 'transparent' : undefined} aria-label='Guide'>
            <GuideSections />
          </nav>
        )
  )
}

export default Guide
