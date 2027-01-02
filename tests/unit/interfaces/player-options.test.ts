import type { PlayerCommand } from '../../../src/interfaces/protocol'
import type { PlayerOptionSource } from '../../../src/interfaces/player-options'

import { describe, expect, it, vi } from 'vite-plus/test'

import { createPlayerOptions } from '../../../src/interfaces/player-options'

const setup = () => {
  const video = { playbackRate: 1, defaultPlaybackRate: 1, videoWidth: 0, videoHeight: 0 }
  const chooseCaption = vi.fn(() => true)
  const choose = vi.fn()
  const source: PlayerOptionSource = {
    video, chooseCaption,
    captionTracks: [{ id: 'private', label: 'English', languageCode: 'en', auto: false, translatable: true, recommended: true }],
    caption: { trackId: 'private', translateTo: 'ja', withOriginal: true },
    quality: { heights: [1080, 480], selected: 720, metadata: [{ height: 1080, fps: 60, hdr: true }], choose },
  }
  const read = vi.fn<() => PlayerOptionSource | null>(() => source)
  const limit = vi.fn(() => 2)
  return { ...createPlayerOptions(read, limit), read, limit, source, video, chooseCaption, choose }
}

describe('video-only playback choices', () => {
  it('shares bounded choices without the underlying IDs, translation settings or stream metadata', () => {
    const { snapshot, read, source, limit } = setup()
    const first = snapshot()!
    const ref = first.captions.tracks[0]!.ref
    expect(first).toEqual({
      maxRate: 2, captions: { selected: ref, tracks: [{ ref, label: 'English' }] },
      quality: { selected: 480, options: [{ height: 1080, label: '1080p60 HDR' }, { height: 480, label: '480p' }] },
    })
    expect(ref).not.toBe('private')
    expect(snapshot()).toEqual(first)
    expect(createPlayerOptions(read, limit).snapshot()!.captions.selected).not.toBe(ref)
    source.captionTracks = Array.from({ length: 100 }, (_, i) => ({ ...source.captionTracks[0]!, id: String(i), label: 'x'.repeat(500) }))
    source.quality!.heights = Array.from({ length: 100 }, (_, i) => 10 + i)
    const more = snapshot()!
    expect(more.captions.tracks).toHaveLength(64)
    expect(more.captions.tracks[0]!.label).toHaveLength(160)
    expect(more.captions.selected).toBeNull()
    expect(more.quality!.options).toHaveLength(32)
  })

  it('keeps the selected caption and quality in long menus without changing other track references', () => {
    const { source, snapshot, command, chooseCaption } = setup()
    source.captionTracks = Array.from({ length: 80 }, (_, i) => ({
      ...source.captionTracks[0]!, id: 't' + i, label: 'Language ' + i,
    }))
    source.caption = { trackId: 't77' }
    source.quality!.heights = Array.from({ length: 35 }, (_, i) => 100 + i)
    source.quality!.selected = 134
    const first = snapshot()!
    expect(first.captions.tracks).toHaveLength(64)
    const selected = first.captions.selected
    expect(first.captions.tracks.find(track => track.ref === selected)?.label).toBe('Language 77')
    expect(command({ player: 'p', action: 'caption', track: selected })).toBe('ok')
    expect(chooseCaption).toHaveBeenCalledExactlyOnceWith('t77')
    expect(first.quality!.options).toHaveLength(32)
    expect(first.quality!.selected).toBe(134)
    expect(first.quality!.options.map(item => item.height)).toContain(134)
    expect(command({ player: 'p', action: 'quality', height: 134 })).toBe('ok')
    source.caption = { trackId: 't0' }
    const next = snapshot()!
    expect(next.captions.selected).toBe(first.captions.tracks[0]!.ref)
    expect(next.captions.tracks[0]).toEqual(first.captions.tracks[0])
    expect(command({ player: 'p', action: 'caption', track: selected })).toBe('denied')
  })

  it('checks the current maximum speed and accepts only exact slider steps', () => {
    const { command, limit, video, snapshot } = setup()
    const set = (rate: number) => command({ action: 'rate', player: 'p', rate })
    for (const bad of [NaN, Infinity, -1, 0, 0.24, 1.06, 2.05, 3]) expect(set(bad)).toBe('denied')
    expect(video.playbackRate).toBe(1)
    expect(set(0.25)).toBe('ok')
    expect(set(1.15)).toBe('ok')
    expect(set(2)).toBe('ok')
    expect(video).toMatchObject({ playbackRate: 2, defaultPlaybackRate: 2 })
    limit.mockReturnValue(1.5)
    expect(snapshot()?.maxRate).toBe(1.5)
    expect(set(2)).toBe('denied')
    expect(set(1.5)).toBe('ok')
  })

  it('rejects stale and raw tracks and accepts Off', () => {
    const { command, snapshot, source, chooseCaption } = setup()
    const set = (track: string | null) => command({ player: 'p', action: 'caption', track })
    const ref = snapshot()!.captions.selected!
    expect(set('private')).toBe('denied')
    expect(set(ref)).toBe('ok')
    expect(chooseCaption).toHaveBeenCalledExactlyOnceWith('private')
    source.captionTracks = [...source.captionTracks]
    expect(set(ref)).toBe('denied')
    expect(set(null)).toBe('ok')
    expect(chooseCaption).toHaveBeenLastCalledWith(undefined)
    chooseCaption.mockReturnValue(false)
    expect(set(snapshot()!.captions.selected!)).toBe('unavailable')
  })

  it('accepts only advertised tiers and hides the quality picker for sources without one', () => {
    const { command, snapshot, source, choose, video } = setup()
    video.videoHeight = 1080
    video.videoWidth = 1920
    expect(snapshot()?.quality?.selected).toBe(1080)
    const set = (height: number | 'auto') => command({ action: 'quality', player: 'p', height })
    expect(set(720)).toBe('denied')
    expect(set(1080)).toBe('ok')
    expect(set('auto')).toBe('ok')
    expect(choose.mock.calls).toEqual([[1080], ['auto']])
    source.quality!.heights = []
    expect(snapshot()).not.toHaveProperty('quality')
    expect(set(1080)).toBe('denied')
    source.quality = undefined
    expect(set('auto')).toBe('denied')
    expect(choose).toHaveBeenCalledTimes(2)
  })

  it('rejects extra fields, type coercions and selections after teardown', () => {
    const { command, read, video, chooseCaption, choose } = setup()
    for (const input of [
      { action: 'rate', rate: '1.5' }, { action: 'rate', rate: 1.5, save: true },
      { action: 'caption', track: null, translateTo: 'ja' }, { action: 'caption' },
      { action: 'quality', height: 1080, save: true }, { action: 'quality', height: '1080' },
    ]) expect(command({ player: 'p', ...input } as PlayerCommand)).toBe('denied')
    read.mockReturnValue(null)
    expect(command({ action: 'rate', player: 'p', rate: 1.5 })).toBe('unavailable')
    expect(video.playbackRate).toBe(1)
    expect(chooseCaption).not.toHaveBeenCalled()
    expect(choose).not.toHaveBeenCalled()
  })
})
