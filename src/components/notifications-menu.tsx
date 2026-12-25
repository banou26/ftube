import type { NotificationsQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMutation, useQuery } from 'urql'

import { Bell } from './symbols'
import { gql } from '../generated'
import {
  clearDismissedNotifications,
  dismissNotificationIds,
  useDismissedNotifications,
} from '../notifications/dismissed'
import { includesNotification } from '../notifications/filters'
import { useInboxPreferences } from '../notifications/preferences'
import { playlistViewer } from '../player/playlist-data'
import { useSession } from '../session'
import { NotificationActions } from './notification-actions'
import { lineFor, MenuDataFailure } from './data-failure'
import { FAILED_LINE } from './ui/error-boundary'
import { Menu, MenuItem } from './ui/menu'
import { showToast } from './ui/toast'
import { useInfiniteFeed } from './use-infinite-feed'
import { watchHrefFor } from './video-card'

type NotificationPage = NotificationsQuery['notifications']

const NOTIFICATIONS_QUERY = gql(`
  query Notifications($cursor: String) {
    notifications(cursor: $cursor) {
      items {
        id
        message
        sentText
        avatar
        thumbnail
        videoId
        channelId
        contentType
        read
      }
      cursor
    }
  }
`)

const UNSEEN_COUNT_QUERY = gql(`
  query UnseenNotificationCount {
    unseenNotificationCount
  }
`)

const MARK_READ = gql(`
  mutation MarkNotificationRead($id: ID!) {
    markNotificationRead(id: $id)
  }
`)

const DISMISS_NOTIFICATIONS = gql(`
  mutation DismissNotifications($ids: [ID!]!) {
    dismissNotifications(ids: $ids)
  }
`)

// Every poll is a tunneled round trip on EVERY page, so this is deliberately slow
const POLL_MS = 5 * 60_000
const FOCUS_REPOLL_MIN_MS = 60_000

/** Returns true only while the page is visible and focused so unfocused background tabs skip polling. */
export const shouldPollNotifications = (doc: { hidden?: boolean, hasFocus?: () => boolean } | undefined): boolean =>
  !doc?.hidden && (typeof doc?.hasFocus !== 'function' || doc.hasFocus())

const style = css`
  .bell {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 4rem;
    height: 4rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .bell:hover {
    background: var(--bg-hover);
  }

  .badge {
    position: absolute;
    top: 0.4rem;
    right: 0.4rem;
    min-width: 1.6rem;
    height: 1.6rem;
    padding: 0 0.4rem;
    border-radius: 0.8rem;
    background: var(--brand);
    color: var(--brand-ink);
    font-size: 1.1rem;
    line-height: 1.6rem;
    text-align: center;
  }
`

const panelStyle = css`
  &,
  &.anchored {
    width: min(48rem, calc(100vw - 2.4rem));
    max-height: min(64rem, calc(100vh - var(--header-bottom) - 2.4rem));
  }

  .panel-header {
    position: sticky;
    top: -0.8rem;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-top: -0.8rem;
    margin-bottom: 0.4rem;
    padding: 1rem 1.6rem;
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-menu);
  }

  .panel-title {
    font-size: 1.5rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .dismiss-all,
  .panel-header [role='menuitem'].dismiss-all {
    width: auto;
    height: auto;
    padding: 0.4rem 1rem;
    border: none;
    border-radius: 1.6rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .dismiss-all:hover:not([aria-disabled='true']),
  .panel-header [role='menuitem'].dismiss-all:hover:not([aria-disabled='true']),
  .dismiss-all:focus-visible,
  .panel-header [role='menuitem'].dismiss-all:focus-visible {
    background: var(--bg-hover);
  }

  .dismiss-all[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }

  [role='menuitem'] {
    height: auto;
    padding: 1rem 1.6rem;
    white-space: normal;
    line-height: 1.4;
  }

  .notification-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    padding: 0 1.6rem 0.8rem clamp(2.8rem, 14vw, 6.8rem);
  }

  .notification-actions button {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 3.2rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    padding: 0.6rem 1.2rem;
    cursor: pointer;
  }

  .notification-actions button:hover { background: var(--bg-chip-hover); }
  .notification-actions button[aria-disabled='true'] { cursor: default; color: var(--text-secondary); }

  .row {
    display: flex;
    align-items: flex-start;
    gap: 1.2rem;
    width: 100%;
    text-align: left;
  }

  .row-avatar {
    flex: none;
    width: 4rem;
    height: 4rem;
    margin-top: 0.2rem;
    border-radius: 50%;
    object-fit: cover;
    background: var(--bg-chip);
  }

  .row-body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .row-message {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    padding: 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-primary);
    word-break: break-word;
  }

  .row-time {
    display: block;
    font-size: 1.2rem;
    line-height: 1.6rem;
    color: var(--text-secondary);
  }

  .row-thumb {
    flex: none;
    width: 8.6rem;
    aspect-ratio: 16 / 9;
    height: auto;
    border-radius: 0.6rem;
    object-fit: cover;
    background: var(--bg-chip);
  }

  /* An unread row is marked by a dot rather than a background wash: the panel
     is a menu, and a filled row would fight the focus highlight. */
  .unread {
    position: relative;
    padding-left: 1.2rem;
  }

  .unread::before {
    content: '';
    position: absolute;
    left: 0;
    top: 1.7rem;
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 50%;
    background: var(--accent);
  }
`

type Sharing = { Dialog: typeof import('./share-dialog').ShareDialog, videoId: string, live: boolean }

const Inbox = ({ ready, viewer }: { ready: boolean, viewer?: string }) => {
  const signedIn = Boolean(viewer)
  const inbox = useInboxPreferences()
  const [open, setOpen] = useState(false)
  const [sharing, setSharing] = useState<Sharing>()
  const closeShare = useCallback(() => setSharing(undefined), [])
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const headerRef = useRef<HTMLDivElement>(null)
  const dismissAllRef = useRef<HTMLButtonElement>(null)
  const focusFirstOnChangeRef = useRef(false)
  const [loaded, setLoaded] = useState<NotificationPage[]>([])
  const [dismissing, setDismissing] = useState(false)
  const dismissedIds = useDismissedNotifications()
  const [, markRead] = useMutation(MARK_READ)
  const [, dismissNotifications] = useMutation(DISMISS_NOTIFICATIONS)

  const [{ data: countData }, refetchCount] = useQuery({
    query: UNSEEN_COUNT_QUERY,
    requestPolicy: 'network-only',
    pause: !ready || !signedIn,
  })

  useEffect(() => {
    if (!ready || !signedIn) return
    let lastPolledAt = Date.now()
    const poll = () => {
      if (!shouldPollNotifications(document)) return
      lastPolledAt = Date.now()
      refetchCount({ requestPolicy: 'network-only' })
    }
    const onWake = () => {
      if (Date.now() - lastPolledAt >= FOCUS_REPOLL_MIN_MS) poll()
    }
    const timer = setInterval(poll, POLL_MS)
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [ready, signedIn, refetchCount])

  const [{ data, error, fetching }, reexecute] = useQuery({
    query: NOTIFICATIONS_QUERY,
    requestPolicy: 'network-only',
    variables: { cursor: loaded[loaded.length - 1]?.cursor },
    pause: !open || !ready || !signedIn || dismissing,
  })
  const page = data?.notifications
  const { items, cursor } = useInfiniteFeed({
    pages: page ? [...loaded, page] : loaded,
    key: notification => notification.id,
  })
  const remaining = items.filter(notification => !dismissedIds.has(notification.id))
  const visibleItems = remaining.filter(notification => includesNotification(inbox?.filters, notification))
  const filtered = visibleItems.length < remaining.length
  const hasVisibleItems = visibleItems.length > 0
  const firstVisibleId = visibleItems[0]?.id
  const hasError = Boolean(error)
  const dismissLabel = cursor || filtered ? 'Dismiss shown' : 'Dismiss all'

  // Restore focus to the first notification after Loading... swaps for async items, after a successful bulk dismiss
  // replaces visible rows, or onto any fallback menuitem when empty/error unmounts the active row so Escape returns
  // focus to the bell.
  useLayoutEffect(() => {
    if (!open) {
      focusFirstOnChangeRef.current = false
      return
    }
    if (sharing) return
    const menuPanel = headerRef.current?.closest<HTMLElement>('[role="menu"]')
    if (!menuPanel) return
    const active = document.activeElement
    const disabledRowFocused = active instanceof HTMLElement
      && menuPanel.contains(active)
      && active.getAttribute('aria-disabled') === 'true'
    const shouldMoveFromDismiss = focusFirstOnChangeRef.current
      && hasVisibleItems
      && active === dismissAllRef.current
    if (!menuPanel.contains(active) || (hasVisibleItems && disabledRowFocused) || shouldMoveFromDismiss) {
      focusFirstOnChangeRef.current = false
      const target = menuPanel.querySelector<HTMLElement>('[data-menu-initial-focus="true"]')
        ?? menuPanel.querySelector<HTMLElement>('[role="menuitem"]')
      target?.focus()
    }
  }, [open, fetching, hasVisibleItems, firstVisibleId, hasError, sharing])

  if (ready && !signedIn) return null

  const unseen = countData?.unseenNotificationCount ?? 0

  const share = async (button: HTMLButtonElement, videoId: string, live: boolean) => {
    try {
      const { ShareDialog } = await import('./share-dialog')
      if (!button.isConnected || !mounted.current) return
      button.focus({ preventScroll: true })
      setSharing({ Dialog: ShareDialog, videoId, live })
    } catch {
      if (mounted.current) showToast(FAILED_LINE)
    }
  }

  const onSelect = (id: string) => {
    void markRead({ id }).then((result) => {
      if (result.error) showToast(lineFor(result.error))
    })
  }

  const onDismissAll = () => {
    if (dismissing || visibleItems.length === 0) return
    const ids = visibleItems.map(notification => notification.id)
    setDismissing(true)
    void dismissNotifications({ ids }).then((result) => {
      if (!mounted.current) return
      setDismissing(false)
      if (result.error) {
        focusFirstOnChangeRef.current = false
        showToast(lineFor(result.error))
        return
      }
      const dismissed = result.data?.dismissNotifications ?? ids
      dismissNotificationIds(dismissed)
      if (dismissed.length < ids.length) showToast(FAILED_LINE)
      focusFirstOnChangeRef.current = true
      setLoaded([])
      refetchCount({ requestPolicy: 'network-only' })
    })
  }

  return (
    <div css={style}>
      <Menu
        label='Notifications'
        align='end'
        panelCss={panelStyle}
        onOpenChange={setOpen}
        suspendDismiss={Boolean(sharing)}
        trigger={
          <button type='button' className='bell' aria-label='Notifications'>
            <Bell size={24} filled={open} />
            {unseen > 0 ? <span className='badge' title='Unread on YouTube'>{unseen > 99 ? '99+' : unseen}</span> : undefined}
          </button>
        }
      >
        <div ref={headerRef} className='panel-header'>
          <span className='panel-title'>Notifications</span>
          {visibleItems.length > 0
            ? (
              <button
                ref={dismissAllRef}
                type='button'
                role='menuitem'
                tabIndex={-1}
                className='dismiss-all'
                onClick={onDismissAll}
                aria-disabled={dismissing ? 'true' : undefined}
              >
                {dismissing ? 'Dismissing…' : dismissLabel}
              </button>
            )
            : undefined}
        </div>
        {fetching && visibleItems.length === 0 ? <MenuItem label='Loading…' disabled /> : undefined}
        {!fetching && !error && visibleItems.length === 0
          ? (
            <>
              <MenuItem label={filtered ? 'No matching notifications' : 'No notifications'} disabled />
              <MenuItem label='Manage channel notifications' href='/feed/channels' />
            </>
          )
          : undefined}
        {visibleItems.map((notification, index) => (
          <div key={notification.id} className='notification-entry'>
            <MenuItem
              href={notification.videoId ? watchHrefFor(notification.videoId) : undefined}
              onSelect={() => onSelect(notification.id)}
              ariaLabel={notification.message}
              initialFocus={index === 0}
              label={
                <span className={notification.read ? 'row' : 'row unread'}>
                  {notification.avatar
                    ? <img className='row-avatar' loading='lazy' src={notification.avatar} alt='' />
                    : <span className='row-avatar' aria-hidden='true' />}
                  <span className='row-body'>
                    <span className='row-message'>{notification.message}</span>
                    {notification.sentText ? <span className='row-time'>{notification.sentText}</span> : undefined}
                  </span>
                  {notification.thumbnail
                    ? <img className='row-thumb' loading='lazy' src={notification.thumbnail} alt='' />
                    : undefined}
                </span>
              }
            />
            {viewer && notification.videoId && /^[\w-]{11}$/.test(notification.videoId)
              && notification.contentType !== 'POST' && notification.contentType !== 'OTHER' && (
                <NotificationActions
                  viewer={viewer}
                  videoId={notification.videoId}
                  share={(button: HTMLButtonElement) => void share(button, notification.videoId!, notification.contentType === 'LIVESTREAM')}
                />
              )}
          </div>
        ))}
        {error && !fetching ? <MenuDataFailure error={error} reexecute={reexecute} /> : undefined}
        {cursor && !fetching && !error
          ? (
            <MenuItem
              label='Show more'
              disabled={dismissing}
              closeOnSelect={false}
              onSelect={() => setLoaded(loaded[loaded.length - 1] === page ? loaded : [...loaded, page!])}
            />
          )
          : undefined}
      </Menu>
      {sharing && createPortal(
        <sharing.Dialog videoId={sharing.videoId} isLive={sharing.live} onClose={closeShare} />,
        document.body,
      )}
    </div>
  )
}

/** Account changes discard the open panel, cursors and pending dialog immediately. */
export const NotificationsMenu = () => {
  const session = useSession()
  const viewer = session.ready ? playlistViewer(session) : undefined
  const previous = useRef(viewer)
  useLayoutEffect(() => {
    if (!session.ready) return
    if (!viewer || (previous.current && previous.current !== viewer)) clearDismissedNotifications()
    previous.current = viewer
  }, [viewer, session.ready])
  return <Inbox key={viewer} viewer={viewer} ready={session.ready} />
}

export default NotificationsMenu
