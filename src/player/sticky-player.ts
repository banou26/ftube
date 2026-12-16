import type { RefObject } from 'preact'

import { css } from '@emotion/react'
import { useLayoutEffect } from 'preact/hooks'

import { useSetting } from '../settings'
import { isPlayerFullscreen, subscribeFullscreen } from './fullscreen'
import { subscribeFknInsetTop } from './miniplayer-size'
import { isVideoInPip } from './pip'

/** The slot keeps its natural grid height while only the mounted player follows the header. */
export const stickyPlayerStyle = css`
  .stage[data-sticky-player] > .player-slot {
    aspect-ratio: 16 / 9;
  }

  &.theater .stage[data-sticky-player] > .player-slot {
    max-height: calc(100vh - 113px - var(--header-bottom));
    min-height: 480px;
  }

  /* The ambient canvas stays behind the page, anchored to the original video box. */
  .stage[data-sticky-player] :is(.player-mount, .player-host) {
    height: 100%;
  }

  .stage[data-sticky-player] .player-mount [data-player-root]:not(:fullscreen) {
    position: fixed;
    z-index: 10;
    top: var(--header-bottom);
    left: var(--sticky-player-left);
    width: var(--sticky-player-width);
    height: var(--sticky-player-height);
    min-height: 0;
    max-height: none;
    aspect-ratio: auto;
    box-shadow: var(--shadow-menu);
  }

  .stage[data-sticky-player] [data-player-surface][data-ambient-seamless='true'] {
    background: #000;
  }

  &:has(> .stage[data-sticky-player]) :is(.primary, .comments-slot) :focus-visible {
    scroll-margin-top: calc(var(--header-bottom) + min(288px, (100vh - var(--header-bottom)) / 3) + 1.2rem);
  }
`

const presentationEvents = [
  'enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged', 'webkitbeginfullscreen', 'webkitendfullscreen',
]

/**
 * Keep the same frame, captions, controls and keyboard focus as the Watch grid scrolls.
 * Measuring the reserved slot keeps the scroll position stable as the frame shrinks.
 */
export const useStickyPlayer = (stageRef: RefObject<HTMLElement | null>, eligible: boolean) => {
  const enabled = useSetting('stickyOnScroll')
  useLayoutEffect(() => {
    const stage = stageRef.current
    const column = stage?.parentElement?.querySelector<HTMLElement>('.primary')
    if (!enabled || !eligible || !stage || !column) return
    const header = document.querySelector('header')
    let frame = 0
    const reset = () => {
      if (!stage.hasAttribute('data-sticky-player')) return
      stage.removeAttribute('data-sticky-player')
      stage.style.removeProperty('--sticky-player-left')
      stage.style.removeProperty('--sticky-player-width')
      stage.style.removeProperty('--sticky-player-height')
    }
    const measure = () => {
      frame = 0
      const video = stage.querySelector('video')
      const slot = stage.getBoundingClientRect()
      const top = header?.getBoundingClientRect().bottom ?? 0
      const minimum = Math.min(288, (window.innerHeight - top) / 3)
      if (slot.top >= top || slot.height <= minimum || minimum < 96 || isPlayerFullscreen(video) || isVideoInPip(video)) {
        reset()
        return
      }

      // Theater starts edge to edge. Reach the discussion column before the suggestions pass under the frame.
      const discussion = column.getBoundingClientRect()
      const height = Math.max(minimum, slot.bottom - top)
      const shrink = (slot.height - height) / (slot.height - minimum)
      const left = slot.left + (discussion.left - slot.left) * shrink
      const width = slot.width + (discussion.width - slot.width) * shrink
      stage.style.setProperty('--sticky-player-left', `${left}px`)
      stage.style.setProperty('--sticky-player-width', `${width}px`)
      stage.style.setProperty('--sticky-player-height', `${height}px`)
      stage.toggleAttribute('data-sticky-player', true)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(stage)
    observer.observe(column)
    if (header) observer.observe(header)
    const stopInset = subscribeFknInsetTop(schedule)
    const stopFullscreen = subscribeFullscreen(schedule)
    // The persistent video can arrive after Watch mounts. Capture its non-bubbling presentation events on the slot.
    for (const event of presentationEvents) stage.addEventListener(event, schedule, true)
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    measure()
    return () => {
      observer.disconnect()
      stopInset()
      stopFullscreen()
      for (const event of presentationEvents) stage.removeEventListener(event, schedule, true)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) cancelAnimationFrame(frame)
      reset()
    }
  }, [enabled, eligible, stageRef])
}
