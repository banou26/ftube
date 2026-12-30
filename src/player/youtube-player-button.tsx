import type { TargetedEvent, TargetedMouseEvent } from 'preact'

import { css } from '@emotion/react'
import { Play } from 'lucide-react'
import { useSyncExternalStore } from 'preact/compat'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { Dialog } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import { readSignedIn, SIGNED_IN_KEY, subscribeSignedIn, usesAccount } from '../engine/signed-in'
import { isSandboxHostname } from '../origins'
import { isMountedPackageBoot } from './embed-package'

const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com'

const frameStyle = css`
  display: block;
  width: 100%;
  min-width: 200px;
  min-height: 200px;
  max-height: calc(100dvh - 14rem - var(--fkn-inset-top, 0px));
  aspect-ratio: 16 / 9;
  margin-inline: auto;
  border: 0;
  background: #000;

  &.short {
    max-width: max(200px, calc((100dvh - 14rem - var(--fkn-inset-top, 0px)) * 9 / 16));
    aspect-ratio: 9 / 16;
  }
`

type Props = {
  videoId: string
  startAt?: number
  short?: boolean
  className: string
  onOpenChange?: (open: boolean) => void
}

const hasAccount = () => readSignedIn() || usesAccount()

// A different tab can save a sign-in while its engine is still waiting to announce it.
const subscribeAccount = (notify: () => void) => {
  const stop = subscribeSignedIn(notify)
  const storage = (event: StorageEvent) => {
    if (event.key === SIGNED_IN_KEY || event.key === null) notify()
  }
  window.addEventListener('storage', storage)
  return () => {
    stop()
    window.removeEventListener('storage', storage)
  }
}

/** A direct connection is the viewer's choice for one item. Restoring an account also ends that choice. */
export const YouTubePlayerButton = (props: Props) => {
  if (window.top !== window && (!isSandboxHostname(location.hostname) || isMountedPackageBoot())) return null
  return /^[\w-]{11}$/.test(props.videoId) ? <PlayerChoice key={props.videoId} {...props} /> : null
}

const PlayerChoice = ({ videoId, startAt, short, className, onOpenChange }: Props) => {
  const signedIn = useSyncExternalStore(subscribeAccount, hasAccount)
  const [src, setSrc] = useState<string>()
  const retry = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    if (signedIn) {
      setSrc(undefined)
      retry.current?.focus({ preventScroll: true })
      retry.current = null
      return
    }
    if (!src) return
    onOpenChange?.(true)
    // A declined frame host can fire load on an empty iframe.
    const blocked = (event: SecurityPolicyViolationEvent) => {
      if (event.disposition !== 'enforce' || event.effectiveDirective !== 'frame-src') return
      if (event.blockedURI !== PLAYER_ORIGIN && !event.blockedURI.startsWith(PLAYER_ORIGIN + '/')) return
      setSrc(undefined)
      showToast('YouTube player was blocked.')
    }
    document.addEventListener('securitypolicyviolation', blocked)
    return () => {
      document.removeEventListener('securitypolicyviolation', blocked)
      onOpenChange?.(false)
    }
  }, [src, signedIn, onOpenChange])

  if (signedIn) return null
  return (
    <>
      <button
        type='button'
        className={className}
        aria-haspopup='dialog'
        title='Play here using a direct connection to YouTube'
        onFocus={(event: TargetedEvent<HTMLButtonElement>) => {
          retry.current = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-playback-retry]') ?? null
        }}
        onBlur={() => {
          if (!src && !hasAccount()) retry.current = null
        }}
        onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => {
          event.stopPropagation()
          event.currentTarget.focus({ preventScroll: true })
          const url = new URL(`/embed/${videoId}`, PLAYER_ORIGIN)
          url.searchParams.set('autoplay', '1')
          url.searchParams.set('playsinline', '1')
          if (startAt && Number.isFinite(startAt) && startAt >= 1) url.searchParams.set('start', String(Math.floor(startAt)))
          setSrc(url.href)
        }}
      >
        <Play size={15} fill='currentColor' aria-hidden='true' />
        Play with YouTube
      </button>
      {src ? (
        <Dialog title='YouTube player' wide={!short} withFrame onClose={() => setSrc(undefined)}>
          <iframe
            css={frameStyle}
            className={short ? 'short' : undefined}
            title='YouTube video player'
            src={src}
            tabIndex={0}
            referrerPolicy='strict-origin-when-cross-origin'
            allow='autoplay; encrypted-media; picture-in-picture; fullscreen'
            allowFullScreen
          />
        </Dialog>
      ) : undefined}
    </>
  )
}
