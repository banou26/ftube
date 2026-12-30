import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const load = async (stored: object) => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(stored), setItem: () => {}, removeItem: () => {} })
  const { getSettings, updateSettings } = await import('../../../src/settings')
  const { getEffectivePlaybackRate: speed, updateTabPlayback } = await import('../../../src/player/tab-playback')
  const { keepChannelSpeed } = await import('../../../src/player/channel-speed')
  return { getSettings, updateSettings, speed, keepChannelSpeed, pick: (playbackRate: number) => updateTabPlayback({ playbackRate }) }
}

describe('the speed of each channel', () => {
  beforeEach(() => { vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals() })

  it('leaves the speed alone and remembers nothing until it is turned on', async () => {
    const { getSettings, updateSettings, speed, keepChannelSpeed, pick } = await load({})
    pick(1.5)
    const close = keepChannelSpeed('UCa', {})
    pick(1.75)
    expect([speed(), getSettings().channelSpeeds]).toEqual([1.75, undefined])
    // under the open video, too
    updateSettings({ channelSpeeds: {} })
    pick(2)
    expect(getSettings().channelSpeeds).toEqual({ UCa: 2 })
    close()
    pick(1)
    expect(getSettings().channelSpeeds).toEqual({ UCa: 2 })
  })

  it('plays the default speed until the channel is known, and keeps what was picked by then', async () => {
    const { getSettings, speed, keepChannelSpeed, pick } = await load({ playbackRate: 1.25, channelSpeeds: { UCa: 2, UCb: 1 } })
    const early: { current?: number } = {}
    pick(3)
    keepChannelSpeed(undefined, early)()
    expect(speed()).toBe(1.25)
    keepChannelSpeed('UCa', early)()
    expect(speed()).toBe(2)

    const close = keepChannelSpeed(undefined, early)
    pick(1.75)
    close()
    keepChannelSpeed('UCb', early)()
    expect([speed(), getSettings().channelSpeeds]).toEqual([1.75, { UCa: 2, UCb: 1.75 }])
    // it was for that video only
    keepChannelSpeed('UCa', early)()
    expect([speed(), getSettings().channelSpeeds]).toEqual([2, { UCa: 2, UCb: 1.75 }])
  })

  it('does not save a restored speed for the outgoing Short while both slides are subscribed', async () => {
    const { getSettings, speed, keepChannelSpeed, pick } = await load({ channelSpeeds: { UCa: 1.5 } })
    const leaveB = keepChannelSpeed('UCb', {})
    expect(speed()).toBe(1)
    const leaveA = keepChannelSpeed('UCa', {})
    leaveB()
    expect(speed()).toBe(1.5)
    expect(getSettings().channelSpeeds).toEqual({ UCa: 1.5 })
    pick(2)
    leaveA()
    const back = keepChannelSpeed('UCb', {})
    expect(speed()).toBe(1)
    expect(getSettings().channelSpeeds).toEqual({ UCa: 2 })
    back()
  })
})
