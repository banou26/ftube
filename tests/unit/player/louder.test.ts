import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const contexts: FakeContext[] = []

class FakeContext {
  state = 'suspended'
  routes: unknown[] = []
  destination = 'speakers'
  constructor() { contexts.push(this) }
  createGain() {
    return {
      gain: { value: 1 },
      connect: (next: unknown) => { this.routes.push(next) },
      disconnect: () => { this.routes.length = 0 },
    }
  }
  createMediaElementSource() { return { connect: (next: unknown) => next } }
  resume() { this.state = 'running'; return Promise.resolve() }
  suspend() { this.state = 'suspended'; return Promise.resolve() }
}

const openVideo = () => Object.assign(new EventTarget(), { volume: 1, muted: false })

describe('a video louder than it is', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('AudioContext', FakeContext)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    contexts.length = 0
  })

  const load = async () => ({ ...await import('../../../src/player/louder'), ...await import('../../../src/player/volume') })

  it('goes past 100% where a volume asks for it, by steps only from there, and is kept as 100%', async () => {
    const { applyVideoVolume, stepVideoVolume, toggleVideoMute, volumeText } = await load()
    const video = openVideo()
    stepVideoVolume(video, 40)
    expect([volumeText(video), contexts.length]).toEqual(['100%', 0])
    const told = vi.fn()
    video.addEventListener('volumechange', told)
    expect(applyVideoVolume(video, 1.5)).toEqual({ volume: 1, muted: false })
    expect([volumeText(video), told.mock.calls.length]).toEqual(['150%', 1])
    stepVideoVolume(video, 2)
    toggleVideoMute(video)
    toggleVideoMute(video)
    expect(volumeText(video)).toBe('160%')
    stepVideoVolume(video, 40)
    expect(volumeText(video)).toBe('200%')
    stepVideoVolume(video, -21)
    expect([video.volume, volumeText(video)]).toEqual([0.95, '95%'])
    stepVideoVolume(video, 40)
    expect(volumeText(video)).toBe('100%')
  })

  it('lets the computer sleep while the video is paused, and after it closes', async () => {
    const { endLouder, playLouder, timesLouder } = await load()
    const [video, next] = [openVideo(), openVideo()]
    playLouder(video, 1.5)
    const state = () => contexts[0]!.state
    expect([state(), contexts[0]!.routes]).toEqual(['running', ['speakers']])
    video.dispatchEvent(new Event('pause'))
    expect(state()).toBe('suspended')
    video.dispatchEvent(new Event('play'))
    expect(state()).toBe('running')
    endLouder(video)
    expect([state(), contexts[0]!.routes, timesLouder(video)]).toEqual(['suspended', [], 1])
    playLouder(next, 2)
    video.dispatchEvent(new Event('pause'))
    expect([state(), contexts.length]).toEqual(['running', 1])
  })

  it('stays at 100% in Safari', async () => {
    vi.stubGlobal('navigator', { vendor: 'Apple Computer, Inc.' })
    const { applyVideoVolume, volumeText } = await load()
    const video = openVideo()
    for (const volume of [1.2, 1.4]) applyVideoVolume(video, volume)
    expect([volumeText(video), contexts.length, contexts[0]!.state]).toEqual(['100%', 1, 'suspended'])
  })
})
