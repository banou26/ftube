import type { VNode } from 'preact'

import type { VideoPool } from './video-pool'

import { render } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

/** The player resets its state on every new video. Preact's first render into a host adopts
 * the matching video already inside it, keeping the element's permission for sound. */
export const PlaybackVideo = ({ videos, children }: { videos?: VideoPool, children: VNode }) => {
  const host = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const slot = host.current
    if (!slot || !videos) return
    slot.append(videos.take())
    return () => {
      // Remove the old listeners before another player can adopt the element.
      render(<video />, slot)
      render(null, slot)
    }
  }, [videos])
  useLayoutEffect(() => {
    if (host.current) render(children, host.current)
  })
  return videos ? <span style={{ display: 'contents' }} ref={host} /> : children
}
