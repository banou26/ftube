import type { ComponentChildren, TargetedFocusEvent, TargetedKeyboardEvent, TargetedPointerEvent } from 'preact'
import type { CommentProfileAuthor } from './comment-profile-card'

import { Suspense } from 'preact/compat'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { lazyRoute } from './lazy-route'
import { ErrorBoundary } from './ui/error-boundary'

const CreatorCard = lazyRoute(() => import('./comment-profile-card').then(module => ({ default: module.CommentProfileCard })))

type Preview = { id: string, anchor: HTMLAnchorElement, mode: 'hover' | 'focus' | 'touch' | 'keyboard' }

/** A real channel or live link. Hover or focus previews it, ArrowDown enters the card and a touch hold opens it without navigation. */
export const CreatorLink = (
  { channel, href = `/channel/${channel.id}`, onClick, children, ...attrs }: {
    channel: CommentProfileAuthor
    href?: string
    onClick?: () => void
    className?: string
    id?: string
    tabIndex?: number
    'aria-label'?: string
    'aria-current'?: 'page'
    children: ComponentChildren
  },
) => {
  const [active, setActive] = useState<Preview>()
  const preview = active?.id === channel.id ? active : undefined
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const touch = useRef<{ x: number, y: number, held: boolean }>(undefined)
  const cancel = () => clearTimeout(timer.current)
  const close = () => {
    cancel()
    setActive(undefined)
  }
  useLayoutEffect(() => cancel, [channel.id])

  const open = (anchor: HTMLAnchorElement, mode: Preview['mode']) => {
    cancel()
    if (anchor.isConnected) setActive({ id: channel.id, anchor, mode })
  }
  const hover = (anchor: HTMLAnchorElement) => {
    cancel()
    if (!preview) timer.current = setTimeout(() => open(anchor, 'hover'), 350)
  }
  const leave = () => {
    cancel()
    if (preview?.mode === 'hover') timer.current = setTimeout(close, 220)
  }
  const press = (event: TargetedPointerEvent<HTMLAnchorElement>) => {
    cancel()
    touch.current = undefined
    if (event.pointerType !== 'touch' || !event.isPrimary) return
    const anchor = event.currentTarget
    touch.current = { x: event.clientX, y: event.clientY, held: false }
    timer.current = setTimeout(() => {
      if (!touch.current) return
      touch.current.held = true
      open(anchor, 'touch')
    }, 450)
  }

  return (
    <>
      <Link
        {...attrs}
        href={href}
        aria-haspopup='dialog'
        aria-expanded={Boolean(preview)}
        aria-keyshortcuts='ArrowDown'
        onPointerEnter={(event: TargetedPointerEvent<HTMLAnchorElement>) => { if (event.pointerType === 'mouse') hover(event.currentTarget) }}
        onPointerLeave={(event: PointerEvent) => { if (event.pointerType === 'mouse') leave() }}
        onPointerDown={press}
        onPointerMove={(event: PointerEvent) => {
          const start = touch.current
          if (start && !start.held && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel()
        }}
        onPointerUp={cancel}
        onPointerCancel={cancel}
        onContextMenu={(event: MouseEvent) => { if (touch.current?.held) event.preventDefault() }}
        onFocus={(event: TargetedFocusEvent<HTMLAnchorElement>) => {
          const anchor = event.currentTarget
          if (preview || !anchor.matches(':focus-visible')) return
          cancel()
          timer.current = setTimeout(() => open(anchor, 'focus'), 300)
        }}
        onBlur={cancel}
        onKeyDown={(event: TargetedKeyboardEvent<HTMLAnchorElement>) => {
          if (event.key === 'Escape') cancel()
          if (event.key !== 'ArrowDown' || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          event.stopPropagation()
          open(event.currentTarget, 'keyboard')
        }}
        onClick={(event: MouseEvent) => {
          if (touch.current?.held && event.detail !== 0) {
            touch.current = undefined
            event.preventDefault()
            event.stopPropagation()
            return
          }
          close()
          onClick?.()
        }}
      >
        {children}
      </Link>
      {preview && (
        <ErrorBoundary place={() => null}>
          <Suspense fallback={null}>
            <CreatorCard
              key={preview.id}
              author={channel}
              anchor={preview.anchor}
              focusOnOpen={preview.mode === 'keyboard'}
              onEnter={cancel}
              onLeave={leave}
              onClose={close}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </>
  )
}
