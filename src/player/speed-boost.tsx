import { css } from '@emotion/react'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'

import { createLongPressSpeedController } from './long-press-speed'

export type UseLongPressSpeedOptions = {
  videoRef: { current: HTMLVideoElement | null }
  videoElement?: HTMLVideoElement | null
  resetKey?: string
  enabled: boolean
  isLive?: boolean
  getBehindLiveEdgeSec?: () => number | undefined
  isEligibleTarget: (target: EventTarget | null) => boolean
}

/**
 * React/Preact hook wiring `createLongPressSpeedController` to component lifecycle so disabling, changing video, or
 * unmounting restores any temporary 2x hold cleanly.
 */
export const useLongPressSpeed = ({
  videoRef,
  videoElement,
  resetKey,
  enabled,
  isLive = false,
  getBehindLiveEdgeSec,
  isEligibleTarget,
}: UseLongPressSpeedOptions) => {
  const [boosted, setBoosted] = useState(false)
  const optsRef = useRef({ enabled, isLive, getBehindLiveEdgeSec, isEligibleTarget })
  optsRef.current = { enabled, isLive, getBehindLiveEdgeSec, isEligibleTarget }

  const controller = useMemo(() => createLongPressSpeedController({
    getVideo: () => videoRef.current,
    getState: () => ({
      enabled: optsRef.current.enabled,
      isLive: optsRef.current.isLive,
      behindLiveEdgeSec: optsRef.current.getBehindLiveEdgeSec?.(),
    }),
    isEligibleTarget: (target) => optsRef.current.isEligibleTarget(target),
    onBoostChange: setBoosted,
  }), [videoRef])

  useEffect(() => {
    if (!enabled) controller.cancel({ restore: true })
  }, [enabled, controller])

  useEffect(() => () => {
    controller.cancel({ restore: false })
  }, [videoElement, controller])

  useEffect(() => () => {
    controller.cancel({ restore: true })
  }, [resetKey, controller])

  useEffect(() => () => controller.destroy(), [controller])

  return {
    boosted,
    onPointerDown: controller.onPointerDown,
    consumeSuppressedClick: controller.consumeSuppressedClick,
    suppressesContextMenu: controller.suppressesContextMenu,
    cancel: controller.cancel,
  }
}

const pillStyle = css`
  position: absolute;
  top: 1.6rem;
  left: 50%;
  transform: translateX(-50%);
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.6rem 1.4rem;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: 1.4rem;
  font-weight: 500;
  line-height: 1.8rem;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;

  &[data-placement='shorts'] {
    top: 6.4rem;
  }

  .arrows {
    display: inline-flex;
    align-items: center;
    gap: 0.1rem;
  }

  .arrows svg {
    display: block;
    fill: currentColor;
    animation: speed-boost-chevron 0.8s ease-in-out infinite;
  }

  .arrows svg:nth-of-type(2) {
    animation-delay: 0.2s;
  }

  @keyframes speed-boost-chevron {
    0%, 100% {
      opacity: 0.45;
    }
    50% {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .arrows svg {
      animation: none;
      opacity: 1;
    }
  }
`

/** Transient top-center indicator shown while a long-press 2x speed hold is active. */
export const SpeedBoostPill = ({ placement = 'watch' }: { placement?: 'watch' | 'shorts' }) => (
  <div
    css={pillStyle}
    data-speed-boost='2x'
    data-placement={placement}
    role='status'
    aria-live='polite'
    aria-label='Playing at 2x speed'
  >
    <span>2x</span>
    <span className='arrows' aria-hidden='true'>
      <svg viewBox='0 0 8 12' width='8' height='12'><polygon points='1,1 7,6 1,11' /></svg>
      <svg viewBox='0 0 8 12' width='8' height='12'><polygon points='1,1 7,6 1,11' /></svg>
    </span>
  </div>
)
