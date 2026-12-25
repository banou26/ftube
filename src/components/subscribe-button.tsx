import { css } from '@emotion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMutation } from 'urql'

import { pillStyle } from './ui/choice-styles'
import { Bell, BellOff, BellRing, ExpandMore, Unsubscribe } from './symbols'
import type { NotificationLevel } from '../generated/graphql'
import type { ChannelLike } from '../groups/store'

import { gql } from '../generated'
import { bellState, INBOX_TYPES } from '../notifications/filters'
import { useInboxPreferences } from '../notifications/preferences'
import { lineFor } from './data-failure'
import { FollowButton } from './follow-button'
import { MenuDivider, MenuItem, Popup, useDismiss } from './ui/popup'
import { showToast } from './ui/toast'
import { askToSignIn } from '../sign-in'
import { useFollows } from '../subscriptions/follows'
import { showUndoableToast } from '../undo'

// The mutation does not refetch the channel, so anything else would come back null
export const SET_SUBSCRIBED = gql(`
  mutation SetSubscribed($channelId: ID!, $subscribed: Boolean!) {
    setSubscribed(channelId: $channelId, subscribed: $subscribed) {
      id
      isSubscribed
    }
  }
`)

export const SET_NOTIFICATION_LEVEL = gql(`
  mutation SetNotificationLevel($channelId: ID!, $level: NotificationLevel!) {
    setNotificationLevel(channelId: $channelId, level: $level) {
      id
      notificationLevel
    }
  }
`)

/** Sparks positioned along the button perimeter so particles radiate cleanly around the label. */
const BURST_SPARKS = [
  { sx: '12%', sy: '14%', tx: '-1.5rem', ty: '-1.6rem', delay: '0s', color: 'var(--brand-red, #ff0033)' },
  { sx: '36%', sy: '0%', tx: '-0.5rem', ty: '-1.9rem', delay: '0.03s', color: '#ffd600' },
  { sx: '64%', sy: '0%', tx: '0.5rem', ty: '-1.9rem', delay: '0.05s', color: 'var(--accent, #3ea6ff)' },
  { sx: '90%', sy: '18%', tx: '1.6rem', ty: '-1.5rem', delay: '0.02s', color: 'var(--brand-red, #ff0033)' },
  { sx: '92%', sy: '82%', tx: '1.6rem', ty: '1.5rem', delay: '0.04s', color: '#ffd600' },
  { sx: '64%', sy: '100%', tx: '0.5rem', ty: '1.9rem', delay: '0.01s', color: 'var(--brand-red, #ff0033)' },
  { sx: '34%', sy: '100%', tx: '-0.5rem', ty: '1.9rem', delay: '0.05s', color: 'var(--accent, #3ea6ff)' },
  { sx: '10%', sy: '82%', tx: '-1.5rem', ty: '1.5rem', delay: '0.03s', color: '#ffd600' },
] as const

const BURST_DURATION_MS = 750

/** Draws a `.subscribe` button inside it as this one, for a Subscribe that opens something else (a collaboration's). */
export const subscribeStyle = css`
  display: flex;
  align-items: center;
  gap: 0.8rem;

  .subscribe {
    position: relative;
    z-index: 1;
    flex: none;
    ${pillStyle}
    transition: background 0.15s ease, color 0.15s ease;
  }

  .subscribe:not(.subscribed) {
    background: var(--action-fill);
    color: var(--action-ink);
  }

  .subscribe:not(.subscribed):hover:not(:disabled, [aria-disabled='true']) {
    background: color-mix(in srgb, var(--action-fill) 90%, var(--bg-inverse));
  }

  .subscribe:disabled,
  .subscribe[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }

  .subscribe.subscribed.bursting {
    animation: subscribe-pop 0.42s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .bell {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .subscribe-burst {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 0;
  }

  .subscribe-burst::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: calc(var(--action-height, 3.6rem) / 2);
    border: 2px solid var(--brand-red, #ff0033);
    opacity: 0;
    animation: subscribe-ring 0.65s cubic-bezier(0.22, 1, 0.36, 1) forwards;
  }

  .subscribe-spark {
    position: absolute;
    width: 0.6rem;
    height: 0.6rem;
    margin: -0.3rem 0 0 -0.3rem;
    border-radius: 50%;
    opacity: 0;
    animation: subscribe-spark 0.7s cubic-bezier(0.16, 1, 0.3, 1) var(--delay, 0s) forwards;
  }

  @media (prefers-reduced-motion: reduce) {
    .subscribe.subscribed.bursting {
      animation: none;
    }

    .subscribe-burst {
      display: none;
    }
  }

  @keyframes subscribe-pop {
    0% {
      transform: scale(0.95);
    }
    45% {
      transform: scale(1.06);
    }
    100% {
      transform: scale(1);
    }
  }

  @keyframes subscribe-ring {
    0% {
      transform: scale(0.96);
      opacity: 0.7;
    }
    100% {
      transform: scale(1.24, 1.48);
      opacity: 0;
    }
  }

  @keyframes subscribe-spark {
    0% {
      opacity: 1;
      transform: translate(calc(var(--tx) * 0.25), calc(var(--ty) * 0.25)) scale(0.4);
    }
    35% {
      opacity: 1;
      transform: translate(var(--tx), var(--ty)) scale(1.05);
    }
    100% {
      opacity: 0;
      transform: translate(calc(var(--tx) * 1.25), calc(var(--ty) * 1.25)) scale(0);
    }
  }
`

/**
 * Subscribes to a channel or unsubscribes from it and says which in a toast, or the error. `toggle` resolves to whether
 * the account is now subscribed, or undefined on an error. Signing in first is the caller's.
 */
export const useToggleSubscription = () => {
  const [state, setSubscribed] = useMutation(SET_SUBSCRIBED)
  const toggle = async (channelId: string, subscribed: boolean, onUndo?: (restored: boolean) => void) => {
    const result = await setSubscribed({ channelId, subscribed: !subscribed })
    if (result.error) {
      showToast(lineFor(result.error))
      return undefined
    }
    showUndoableToast(subscribed ? 'Unsubscribed' : 'Subscribed', {
      label: subscribed ? 'Unsubscribe' : 'Subscribe',
      undo: async () => {
        const reverted = await setSubscribed({ channelId, subscribed })
        if (reverted.error) throw reverted.error
        onUndo?.(reverted.data?.setSubscribed.isSubscribed === true)
      },
      undoneMessage: subscribed ? 'Subscribed' : 'Unsubscribed',
    })
    return result.data?.setSubscribed.isSubscribed === true
  }
  return { fetching: state.fetching, toggle }
}

const LEVELS: { level: NotificationLevel, label: string, Icon: typeof Bell }[] = [
  { level: 'ALL', label: 'All', Icon: BellRing },
  { level: 'PERSONALIZED', label: 'Personalized', Icon: Bell },
  { level: 'NONE', label: 'None', Icon: BellOff },
]

const menuItemsOf = (panel: HTMLElement | null) =>
  [...(panel?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]

const inboxHeading = css`
  display: flex;
  gap: 1.2rem;
  justify-content: space-between;
  padding: 0.6rem 1.6rem;
  font-size: 1.3rem;
  font-weight: 500;
  white-space: nowrap;
  color: var(--text-secondary);
`

type SubscribeProps = {
  subscribed?: boolean | null
  notificationLevel?: NotificationLevel | null
  /** Renders a single compact bell trigger pill when subscribed, putting notification levels and Unsubscribe inside its popup. */
  compact?: boolean
  tabIndex?: number
  active?: boolean
  onOpenChange?: (open: boolean) => void
}

/** Subscribe on YouTube, or Follow in FTube itself while signed out of it. */
export const SubscribeButton = ({ channel, ...props }: SubscribeProps & { channel?: ChannelLike | null }) => {
  const follows = useFollows()
  return follows
    ? <div css={subscribeStyle}><FollowButton className='subscribe' channel={channel} tabIndex={props.tabIndex} /></div>
    : <YouTubeSubscribe channelId={channel?.id} {...props} />
}

const YouTubeSubscribe = (
  { channelId, subscribed, notificationLevel, compact = false, tabIndex, active = true, onOpenChange }: SubscribeProps & { channelId?: string },
) => {
  const { fetching: subscribing, toggle } = useToggleSubscription()
  const [levelState, setLevel] = useMutation(SET_NOTIFICATION_LEVEL)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const openRef = useRef(false)
  openRef.current = open
  const notifyRef = useRef(onOpenChange)
  notifyRef.current = onOpenChange

  const changeOpen = useCallback((next: boolean) => {
    if (openRef.current === next) return
    openRef.current = next
    setOpen(next)
    notifyRef.current?.(next)
  }, [])

  const onClose = useCallback(() => changeOpen(false), [changeOpen])
  useDismiss({ open, onClose, rootRef, panelRef, triggerRef })

  const pending = subscribing || levelState.fetching
  const isSubscribed = subscribed === true
  const level = LEVELS.find(entry => entry.level === notificationLevel)
  const inbox = useInboxPreferences()
  const muted = (channelId ? inbox?.filters.get(channelId) : undefined) ?? []
  const summary = !muted.length ? 'All' : muted.length === INBOX_TYPES.length ? 'None' : 'Some'
  const status = bellState(notificationLevel, muted.length)
  const BellIcon = status === 'none' ? BellOff : status === 'all' ? BellRing : Bell
  const detail = [level?.label, muted.length ? `FTube inbox: ${summary}` : undefined].filter(Boolean).join(' · ')
  const suffix = detail ? `: ${detail}` : ''
  const [burstKey, setBurstKey] = useState(0)
  const [bursting, setBursting] = useState(false)
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)
  const currentChannelRef = useRef(channelId)
  currentChannelRef.current = channelId
  const prevSubscribedRef = useRef(isSubscribed)
  const prevChannelRef = useRef(channelId)

  const clearBurst = useCallback(() => {
    clearTimeout(burstTimerRef.current)
    burstTimerRef.current = undefined
    setBursting(false)
  }, [])

  const triggerBurst = useCallback(() => {
    const prefersReduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReduced) return
    clearTimeout(burstTimerRef.current)
    setBurstKey(n => n + 1)
    setBursting(true)
    burstTimerRef.current = setTimeout(() => {
      burstTimerRef.current = undefined
      setBursting(false)
    }, BURST_DURATION_MS)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimeout(burstTimerRef.current)
      if (openRef.current) notifyRef.current?.(false)
    }
  }, [])

  useEffect(() => {
    if (prevChannelRef.current !== channelId) {
      prevChannelRef.current = channelId
      prevSubscribedRef.current = isSubscribed
      clearBurst()
      return
    }
    if (prevSubscribedRef.current && !isSubscribed) clearBurst()
    prevSubscribedRef.current = isSubscribed
  }, [channelId, isSubscribed, clearBurst])

  useEffect(() => {
    if ((!active || !isSubscribed) && open) changeOpen(false)
  }, [active, isSubscribed, open, changeOpen])

  useLayoutEffect(() => {
    if (!open) return
    menuItemsOf(panelRef.current)[0]?.focus({ preventScroll: true })
  }, [open])

  const onMenuKeyDown = (event: KeyboardEvent) => {
    const items = menuItemsOf(panelRef.current)
    if (items.length === 0) return
    const from = items.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const next = from === -1 ? (delta > 0 ? 0 : items.length - 1) : (from + delta + items.length) % items.length
      items[next]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      items[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      items[items.length - 1]?.focus()
    } else if (event.key === 'Tab') {
      event.preventDefault()
      const delta = event.shiftKey ? -1 : 1
      const next = from === -1 ? (delta > 0 ? 0 : items.length - 1) : (from + delta + items.length) % items.length
      items[next]?.focus()
    }
  }

  const onToggle = () => {
    if (!channelId) return
    // a read that did not know the viewer leaves isSubscribed absent
    if (subscribed === undefined || subscribed === null) {
      askToSignIn('Subscribing')
      return
    }
    const targetChannelId = channelId
    const wasSubscribed = isSubscribed
    void toggle(targetChannelId, wasSubscribed).then((nowSubscribed) => {
      if (!mountedRef.current || currentChannelRef.current !== targetChannelId) return
      if (nowSubscribed === true && !wasSubscribed) triggerBurst()
    })
  }

  const onLevel = (next: NotificationLevel) => {
    changeOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
    if (!channelId || next === notificationLevel) return
    void setLevel({ channelId, level: next }).then((result) => {
      if (result.error) showToast(lineFor(result.error))
    })
  }

  const onUnsubscribe = () => {
    changeOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
    if (!channelId) return
    void toggle(channelId, true)
  }

  if (isSubscribed) {
    return (
      <div css={subscribeStyle} ref={rootRef}>
        <div className='bell'>
          {bursting
            ? (
              <span key={burstKey} className='subscribe-burst' data-subscribe-burst='true' aria-hidden='true'>
                {BURST_SPARKS.map((spark, index) => (
                  <span
                    key={index}
                    className='subscribe-spark'
                    style={{
                      left: spark.sx,
                      top: spark.sy,
                      background: spark.color,
                      '--tx': spark.tx,
                      '--ty': spark.ty,
                      '--delay': spark.delay,
                    }}
                  />
                ))}
              </span>
            )
            : undefined}
          <button
            ref={triggerRef}
            type='button'
            className={bursting ? 'subscribe subscribed bursting' : 'subscribe subscribed'}
            aria-label={compact ? `Subscribed, notifications${suffix}` : undefined}
            title={compact ? undefined : `Notifications${suffix}`}
            data-bell-state={status}
            aria-haspopup='menu'
            aria-expanded={open}
            tabIndex={tabIndex}
            aria-disabled={pending || undefined}
            onClick={() => { if (!pending) changeOpen(!open) }}
          >
            <BellIcon size={20} filled={status === 'all'} />
            {compact ? undefined : 'Subscribed'}
            <ExpandMore size={14} />
          </button>
          {open
            ? (
              <Popup label='Notifications' align='start' anchor={triggerRef} panelRef={panelRef} onKeyDown={onMenuKeyDown}>
                {inbox && <div css={inboxHeading}>YouTube notifications</div>}
                {LEVELS.map(entry => (
                  <MenuItem
                    key={entry.level}
                    icon={entry.Icon}
                    selected={entry.level === notificationLevel}
                    onSelect={() => onLevel(entry.level)}
                  >
                    {entry.label}
                  </MenuItem>
                ))}
                {inbox && channelId && (
                  <div role='group' aria-label='FTube inbox filters'>
                    <MenuDivider />
                    <div css={inboxHeading}>FTube inbox <span>{summary}</span></div>
                    {INBOX_TYPES.map(({ type, label }) => (
                      <MenuItem
                        key={type}
                        role='menuitemcheckbox'
                        selected={!muted.includes(type)}
                        toggle
                        onSelect={() => inbox.toggle(channelId, type)}
                      >
                        {label}
                      </MenuItem>
                    ))}
                  </div>
                )}
                <MenuDivider />
                <MenuItem icon={Unsubscribe} onSelect={onUnsubscribe}>
                  Unsubscribe
                </MenuItem>
              </Popup>
            )
            : undefined}
        </div>
      </div>
    )
  }

  return (
    <div css={subscribeStyle} ref={rootRef}>
      <button
        ref={triggerRef}
        type='button'
        className='subscribe'
        tabIndex={tabIndex}
        disabled={pending || !channelId}
        aria-pressed={false}
        onClick={onToggle}
      >
        Subscribe
      </button>
    </div>
  )
}

export default SubscribeButton
