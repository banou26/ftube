import type { FunctionComponent } from 'preact'

import { css } from '@emotion/react'
import { ChevronDown, ChevronRight, ChevronUp, CircleUserRound, Clapperboard, Clock, Download, Gamepad2, History, House, Layers, ListVideo, LockKeyholeOpen, Menu, Music2, Newspaper, Radio, Scissors, SquarePlay, SquareUser, ThumbsUp, Trophy, TvMinimalPlay } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { gql } from '../generated'
import { groupHrefFor, groupTreeOrder, useGroups } from '../groups/store'
import { checkGroups, useGroupSyncStatus } from '../groups/sync-live'
import Keycaps from '../navigation/keycaps'
import { chordForRoute, spokenShortcut } from '../navigation/spatial'
import { warmShaka } from '../player/prefetch'
import { atHandle, useSession } from '../session'
import { useSetting } from '../settings'
import { openEasterEggOverlay, recordVersionClick } from '../easter-egg/header-bridge'
import { signIn } from '../sign-in'
import { sortGuideSubscriptions } from '../sources/youtube/normalize'
import {
  channelIdFromPath,
  clearSeenSubscriptions,
  markSubscriptionSeen,
  reconcileSeenSubscriptions,
  useSeenSubscriptions,
} from '../subscriptions/seen'
import { APP_VERSION } from '../version'
import { Logo } from './header'
import { PAGE_BACKDROP_GUIDE_BG } from './page-backdrop'
import { LIKED_VIDEOS_ID, playlistHrefFor, WATCH_LATER_ID } from './playlist'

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

type GuideEntry = {
  label: string
  href: string
  Icon: FunctionComponent<{ size?: number, strokeWidth?: number }>
  match?: string
  exact?: boolean
}

const HOME_ENTRY: GuideEntry = { label: 'Home', href: '/', Icon: House, match: '/', exact: true }
const SHORTS_ENTRY: GuideEntry = { label: 'Shorts', href: '/shorts', Icon: Clapperboard, match: '/shorts' }
const SUBSCRIPTIONS_ENTRY: GuideEntry = { label: 'Subscriptions', href: '/feed/subscriptions', Icon: TvMinimalPlay, match: '/feed/subscriptions' }

const MAIN_ENTRIES: GuideEntry[] = [HOME_ENTRY, SHORTS_ENTRY, SUBSCRIPTIONS_ENTRY]

const YOU_ENTRY: GuideEntry = { label: 'You', href: '/feed/you', Icon: CircleUserRound, match: '/feed/you' }

const HISTORY_ENTRY: GuideEntry = { label: 'History', href: '/feed/history', Icon: History, match: '/feed/history' }

const DOWNLOADS_ENTRY: GuideEntry = { label: 'Downloads', href: '/downloads', Icon: Download, match: '/downloads' }

// youtube.com signed out keeps these two in its first section and puts a Sign in button where the rest of You would be
const SIGNED_OUT_ENTRIES: GuideEntry[] = [YOU_ENTRY, HISTORY_ENTRY, DOWNLOADS_ENTRY]

const topicEntry = (label: string, channelId: string, Icon: GuideEntry['Icon']): GuideEntry =>
  ({ label, href: `/channel/${channelId}`, Icon, match: `/channel/${channelId}` })

// youtube.com's topic channels
const EXPLORE_ENTRIES: GuideEntry[] = [
  topicEntry('Music', 'UC-9-kyTW8ZkZNDHQJ6FgpwQ', Music2),
  topicEntry('Live', 'UC4R8DWoMoI7CAwX8_LjQHig', Radio),
  topicEntry('Gaming', 'UCOpNcN46UbXVtpKMrmU4Abg', Gamepad2),
  topicEntry('News', 'UCYfdidRxbB8Qhf0Nx7ioOYw', Newspaper),
  topicEntry('Sports', 'UCEgdi0XIXXZ-qJOFPf4JSKw', Trophy),
]

const MINI_ENTRIES: GuideEntry[] = [...MAIN_ENTRIES, YOU_ENTRY]

// prefix rather than equality, so a nested route keeps its entry lit; Home's prefix is every path, so it only ever matches exactly
const isActive = (match: string | undefined, path: string, search: string, exact = false) => {
  if (match === undefined) return false
  // wouter's useSearch keeps the leading '?', so it is stripped before joining or the result is '/results??search_query=...' and never matches
  const query = search.startsWith('?') ? search.slice(1) : search
  const current = match.includes('?') && query ? `${path}?${query}` : path
  return exact ? current === match : current === match || current.startsWith(`${match}/`)
}

const GuideLink = ({ entry, showKeycaps = false }: { entry: GuideEntry, showKeycaps?: boolean }) => {
  const [path] = useLocation()
  const search = useSearch()
  const kbNav = useSetting('keyboardNavigation')
  const descId = useId()
  const active = isActive(entry.match, path, search, entry.exact)
  const chord = kbNav ? chordForRoute(entry.href) : undefined
  return (
    <>
      <Link
        href={entry.href}
        className={active ? 'item active' : 'item'}
        aria-current={active ? 'page' : undefined}
        aria-describedby={chord ? descId : undefined}
        onPointerDown={entry.href === '/shorts' ? () => { void warmShaka().catch(() => {}) } : undefined}
      >
        <entry.Icon size={24} strokeWidth={active ? 2.25 : 1.5} />
        <span className='label'>{entry.label}</span>
        {chord && showKeycaps ? <Keycaps keys={chord.keys} dataHint={chord.shortcut} class='guide-kbd' /> : undefined}
      </Link>
      {chord ? <span id={descId} className='sr-only'>Shortcut: {spokenShortcut(chord.keys)}</span> : undefined}
    </>
  )
}

const SUBSCRIPTIONS_COLLAPSED_LIMIT = 7

const SubscriptionRail = () => {
  const { ready, signedIn } = useSession()
  const [path] = useLocation()
  const [expanded, setExpanded] = useState(false)
  const seen = useSeenSubscriptions()
  const [{ data }] = useQuery({ query: GUIDE_SUBSCRIPTIONS_QUERY, pause: !signedIn })
  const channels = data?.subscribedChannels ?? []

  useEffect(() => {
    if (ready && !signedIn) clearSeenSubscriptions()
  }, [ready, signedIn])

  useEffect(() => {
    const channelId = channelIdFromPath(path)
    if (channelId) markSubscriptionSeen(channelId)
  }, [path])

  useEffect(() => {
    if (data?.subscribedChannels) reconcileSeenSubscriptions(data.subscribedChannels)
  }, [data])

  const kbNav = useSetting('keyboardNavigation')
  const subDescId = useId()
  const subChord = kbNav ? chordForRoute('/feed/subscriptions') : undefined
  const sorted = sortGuideSubscriptions(channels)
  const visible = expanded ? sorted : sorted.slice(0, SUBSCRIPTIONS_COLLAPSED_LIMIT)
  const subscriptionsActive = isActive('/feed/subscriptions', path, '')

  return (
    <div className='section'>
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
        <ChevronRight size={20} strokeWidth={1.5} />
        {subChord ? <Keycaps keys={subChord.keys} dataHint={subChord.shortcut} class='guide-kbd' /> : undefined}
      </Link>
      {subChord ? <span id={subDescId} className='sr-only'>Shortcut: {spokenShortcut(subChord.keys)}</span> : undefined}
      {visible.map(channel => {
        const channelHref = `/channel/${channel.id}`
        const href = channel.isLive && channel.liveVideoId
          ? `/watch?v=${encodeURIComponent(channel.liveVideoId)}`
          : channel.isLive
            ? `${channelHref}/live`
            : channelHref
        const active = isActive(channelHref, path, '')
        return (
          <Link
            key={channel.id}
            href={href}
            className={active ? 'item active' : 'item'}
            aria-current={active ? 'page' : undefined}
            onClick={() => markSubscriptionSeen(channel.id)}
          >
            {channel.avatar
              ? <img className='avatar' src={channel.avatar} alt='' loading='lazy' referrerpolicy='no-referrer' />
              : <span className='avatar fallback' aria-hidden='true'>{channel.name.slice(0, 1).toUpperCase()}</span>}
            <span className='label channel-name'>{channel.name}</span>
            {channel.isLive
              ? (
                <span className='sub-live-icon' role='img' aria-label='Live' title='Live'>
                  <Radio size={16} strokeWidth={2} aria-hidden='true' />
                </span>
              )
              : channel.hasNewContent && !seen.has(channel.id)
                ? <span className='sub-new-dot' role='img' aria-label='New content' title='New content' />
                : undefined}
          </Link>
        )
      })}
      {sorted.length > SUBSCRIPTIONS_COLLAPSED_LIMIT
        ? (
          <button
            type='button'
            className='item show-toggle'
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
          >
            {expanded
              ? <ChevronUp size={20} strokeWidth={1.5} aria-hidden='true' />
              : <ChevronDown size={20} strokeWidth={1.5} aria-hidden='true' />}
            <span className='label'>{expanded ? 'Show fewer' : 'Show more'}</span>
          </button>
        )
        : undefined}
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
        {expanded ? <ChevronUp size={20} strokeWidth={1.5} /> : <ChevronDown size={20} strokeWidth={1.5} />}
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
                        {isCollapsed ? <ChevronRight size={16} strokeWidth={1.5} /> : <ChevronDown size={16} strokeWidth={1.5} />}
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
                  <LockKeyholeOpen size={24} strokeWidth={1.5} />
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

const YouSection = ({ handle }: { handle?: string }) => {
  const [path] = useLocation()
  const [expanded, setExpanded] = useState(false)
  const kbNav = useSetting('keyboardNavigation')
  const youDescId = useId()
  const youChord = kbNav ? chordForRoute(YOU_ENTRY.href) : undefined
  const active = isActive(YOU_ENTRY.match, path, '')
  const channelBase = handle ? `/channel/${atHandle(handle)}` : '/account'
  const entries: YouGuideEntry[] = [
    { label: 'Your channel', href: channelBase, Icon: SquareUser, match: channelBase, exact: true, collapsible: true },
    { label: 'Groups', href: '/feed/groups', Icon: Layers, match: '/feed/groups', collapsible: false },
    { label: 'History', href: '/feed/history', Icon: History, match: '/feed/history', collapsible: false },
    { label: 'Playlists', href: '/feed/playlists', Icon: ListVideo, match: '/feed/playlists', collapsible: true },
    { label: 'Watch later', href: playlistHrefFor(WATCH_LATER_ID), Icon: Clock, match: playlistHrefFor(WATCH_LATER_ID), collapsible: false },
    { label: 'Liked videos', href: playlistHrefFor(LIKED_VIDEOS_ID), Icon: ThumbsUp, match: playlistHrefFor(LIKED_VIDEOS_ID), collapsible: true },
    { label: 'Your videos', href: handle ? `${channelBase}/videos` : '/account', Icon: SquarePlay, match: handle ? `${channelBase}/videos` : '/account', collapsible: true },
    { label: 'Downloads', href: '/downloads', Icon: Download, match: '/downloads', collapsible: false },
    { label: 'Clips', href: '/feed/clips', Icon: Scissors, match: '/feed/clips', collapsible: true },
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
        <ChevronRight size={20} strokeWidth={1.5} />
        {youChord ? <Keycaps keys={youChord.keys} dataHint={youChord.shortcut} class='guide-kbd' /> : undefined}
      </Link>
      {youChord ? <span id={youDescId} className='sr-only'>Shortcut: {spokenShortcut(youChord.keys)}</span> : undefined}
      {visible.map(entry => <GuideLink key={entry.label} entry={entry} showKeycaps />)}
      <button
        type='button'
        className='item show-toggle'
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        {expanded
          ? <ChevronUp size={20} strokeWidth={1.5} aria-hidden='true' />
          : <ChevronDown size={20} strokeWidth={1.5} aria-hidden='true' />}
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

  .sub-new-dot {
    flex: none;
    margin-left: auto;
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 50%;
    background: #3ea6ff;
  }

  .show-toggle {
    width: 100%;
    border: none;
    background: transparent;
    text-align: left;
    font: inherit;
    cursor: pointer;
  }

  .sign-in-note {
    margin: 0 1.2rem 1.2rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-primary);
  }

  .sign-in {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    height: 3.6rem;
    margin: 0 1.2rem;
    padding: 0 1.5rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-family: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .sign-in:hover {
    background: var(--accent-hover);
    border-color: transparent;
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
    gap: 0.2rem 0.8rem;
    font-weight: 500;
    margin-bottom: 1.2rem;
  }

  .footer-links a {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .copyright {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.8rem;
    color: var(--text-tertiary);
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

const GitHubIcon = () => (
  <svg width='14' height='14' viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>
    <path d='M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12' />
  </svg>
)

const GuideSections = ({ onActivateEasterEgg }: { onActivateEasterEgg?: () => void } = {}) => {
  const { handle, ready, signedIn } = useSession()
  const hideShorts = useSetting('hideShorts')
  const mainEntries = hideShorts ? MAIN_ENTRIES.filter(entry => entry.href !== '/shorts') : MAIN_ENTRIES
  // until the session answers, keep the signed-in layout, so a signed-in guide never rearranges itself on load
  const signedOut = ready && !signedIn
  const topEntries = signedOut ? mainEntries : mainEntries.filter(entry => entry !== SUBSCRIPTIONS_ENTRY)
  return (
    <div css={sectionsStyle}>
      <div className='section'>
        {topEntries.map(entry => <GuideLink key={entry.label} entry={entry} showKeycaps />)}
        {signedOut ? SIGNED_OUT_ENTRIES.map(entry => <GuideLink key={entry.label} entry={entry} showKeycaps />) : undefined}
      </div>
      {signedOut
        ? (
          <div className='section'>
            <p className='sign-in-note'>Sign in to like videos, comment, and subscribe.</p>
            <button type='button' className='sign-in' onClick={signIn}>
              <CircleUserRound size={24} strokeWidth={1.5} />
              Sign in
            </button>
          </div>
        )
        : <SubscriptionRail />}
      <GroupsSection />
      {signedOut ? undefined : <YouSection handle={handle} />}
      <div className='section'>
        <div className='section-title'>Explore</div>
        {EXPLORE_ENTRIES.map(entry => <GuideLink key={entry.label} entry={entry} />)}
      </div>
      <div className='footer'>
        <div className='footer-links'>
          <Link href='/privacy'>Privacy</Link>
          <a href={FTUBE_REPO_URL} target='_blank' rel='noopener noreferrer'>
            <GitHubIcon />
            GitHub
          </a>
        </div>
        <div className='copyright'>
          <span>© 2026 FTube</span>
          <button
            type='button'
            className='version'
            data-app-version={APP_VERSION}
            onClick={() => {
              if (!recordVersionClick()) return
              openEasterEggOverlay()
              onActivateEasterEgg?.()
            }}
          >
            v{APP_VERSION}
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
    width: var(--guide-width);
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
  const saved: { el: HTMLElement, inert: boolean, ariaHidden: string | null }[] = []
  let current: HTMLElement | null = drawerRoot
  while (current && current !== document.body) {
    const parent: HTMLElement | null = current.parentElement
    if (!parent) break
    for (const sibling of parent.children) {
      if (sibling === current || !(sibling instanceof HTMLElement)) continue
      saved.push({
        el: sibling,
        inert: sibling.inert,
        ariaHidden: sibling.getAttribute('aria-hidden'),
      })
      sibling.inert = true
      sibling.setAttribute('aria-hidden', 'true')
    }
    current = parent
  }
  return () => {
    for (const entry of saved) {
      entry.el.inert = entry.inert
      if (entry.ariaHidden === null) entry.el.removeAttribute('aria-hidden')
      else entry.el.setAttribute('aria-hidden', entry.ariaHidden)
    }
  }
}

export const Guide = (
  { variant, onClose, transparent }:
  { variant: 'expanded' | 'mini' | 'drawer', onClose?: () => void, transparent?: boolean }
) => {
  const [location] = useLocation()
  const hideShorts = useSetting('hideShorts')
  const ambientMode = useSetting('ambientMode')
  const ambientArea = useSetting('ambientArea')
  const isShortsRoute = location === '/shorts' || location.startsWith('/shorts/')
  const isTransparent = variant !== 'drawer' && (transparent ?? (!hideShorts && isShortsRoute && ambientMode && ambientArea === 'full-page'))
  const miniEntries = hideShorts ? MINI_ENTRIES.filter(entry => entry.href !== '/shorts') : MINI_ENTRIES
  const drawerRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Move focus into the modal drawer before paint, trap Tab/Shift+Tab, block background AT/keyboard, and restore opener focus on close.
  useLayoutEffect(() => {
    if (variant !== 'drawer') return
    const drawer = drawerRef.current
    const panel = panelRef.current
    if (!drawer || !panel) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restoreBackground = markBackgroundInert(drawer)
    const first = getVisibleFocusable(panel)[0]
    if (first) first.focus()
    else panel.focus()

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
  }, [variant])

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
                  <Menu size={24} strokeWidth={1.5} />
                </button>
                <Logo />
              </div>
              <div className='panel-sections'>
                <GuideSections onActivateEasterEgg={onClose} />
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
