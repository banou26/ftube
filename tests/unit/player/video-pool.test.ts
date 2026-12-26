import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createVideoPool, keepForOneVideo } from '../../../src/player/video-pool'

describe('the video waiting for the next film', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: () => ({ currentTime: 0, hasAttribute: () => false }) })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('alternates elements after teardown and clears a seek made before metadata', () => {
    const pool = createVideoPool()
    const first = pool.take()
    const second = pool.take()
    expect(second).not.toBe(first)
    first.currentTime = 17
    pool.retire(first)
    const third = pool.take()
    expect(third).toBe(first)
    expect(third.currentTime).toBe(0)
    pool.retire(second)
    expect(pool.take()).toBe(second)
  })

  it.each([
    ['a player still on screen', { isConnected: true }],
    ['a source URL', { hasAttribute: () => true }],
    ['a stream', { srcObject: {} }],
    ['a playback error', { error: {} }],
    ['audio routed to another application', undefined],
  ] as const)('does not reuse an element with %s', (_, state) => {
    const pool = createVideoPool()
    const first = pool.take()
    const next = pool.take()
    if (state) Object.assign(first, state)
    else keepForOneVideo(first)
    pool.retire(first)
    const third = pool.take()
    expect(third).not.toBe(first)
    expect(third).not.toBe(next)
  })
})
