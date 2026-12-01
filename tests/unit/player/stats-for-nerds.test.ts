import { describe, expect, it } from 'vite-plus/test'

import { collectPlayerStats, formatPlayerStatsText } from '../../../src/player/player-stats'

const fakeVideo = (overrides: Partial<{
  clientWidth: number
  clientHeight: number
  videoWidth: number
  videoHeight: number
  volume: number
  muted: boolean
  playbackRate: number
  currentTime: number
  buffered: { length: number, start: (i: number) => number, end: (i: number) => number }
  droppedVideoFrames: number
  totalVideoFrames: number
}> = {}): HTMLVideoElement => {
  const buffered = overrides.buffered ?? {
    length: 1,
    start: () => 0,
    end: () => 45.25,
  }
  return {
    clientWidth: overrides.clientWidth ?? 1280,
    clientHeight: overrides.clientHeight ?? 720,
    videoWidth: overrides.videoWidth ?? 1920,
    videoHeight: overrides.videoHeight ?? 1080,
    volume: overrides.volume ?? 0.8,
    muted: overrides.muted ?? false,
    playbackRate: overrides.playbackRate ?? 1.25,
    currentTime: overrides.currentTime ?? 10,
    buffered,
    getVideoPlaybackQuality: () => ({
      droppedVideoFrames: overrides.droppedVideoFrames ?? 2,
      totalVideoFrames: overrides.totalVideoFrames ?? 300,
    }),
  } as unknown as HTMLVideoElement
}

describe('collectPlayerStats (APP-1170)', () => {
  it('collects resolution, codecs, bandwidth, buffer ahead, and live latency from Shaka and video', () => {
    const rows = collectPlayerStats({
      video: fakeVideo({ volume: 0.5, muted: true }),
      videoId: 'dQw4w9WgXcQ',
      isLive: true,
      devicePixelRatio: 2,
      now: new Date('2026-12-01T12:00:00Z'),
      shakaPlayer: {
        getVariantTracks: () => [
          {
            active: true,
            width: 1280,
            height: 720,
            frameRate: 60,
            videoCodec: 'vp09.00.51',
            audioCodec: 'opus',
            originalVideoId: '298',
            originalAudioId: '251',
          },
          {
            active: false,
            width: 3840,
            height: 2160,
            frameRate: 60,
          },
        ] as never,
        getStats: () => ({
          estimatedBandwidth: 12_500_000,
          liveLatency: 3.4,
        }) as never,
      },
    })

    const map = Object.fromEntries(rows.map((r) => [r.label, r.value]))
    expect(map['Video ID']).toBe('dQw4w9WgXcQ')
    expect(map['Viewport / Frames']).toBe('1280x720*2.00 / 2 dropped of 300')
    expect(map['Current / Optimal Res']).toBe('1280x720@60 / 3840x2160@60')
    expect(map['Volume / Normalized']).toBe('50% (muted)')
    expect(map['Codecs']).toBe('vp09.00.51 (298) / opus (251)')
    expect(map['Connection Speed']).toBe('12500 Kbps')
    expect(map['Buffer Health']).toBe('35.25 s')
    expect(map['Playback Speed']).toBe('1.25x')
    expect(map['Live Latency']).toBe('3.40 s')
    expect(map['Date']).toContain('Dec 2026')

    const text = formatPlayerStatsText(rows)
    expect(text).toContain('Video ID: dQw4w9WgXcQ')
    expect(text).toContain('Codecs: vp09.00.51 (298) / opus (251)')
  })

  it('falls back cleanly when Shaka stats are unavailable', () => {
    const rows = collectPlayerStats({
      video: fakeVideo({
        clientWidth: 640,
        clientHeight: 360,
        videoWidth: 854,
        videoHeight: 480,
        playbackRate: 1,
        currentTime: 50,
        buffered: { length: 0, start: () => 0, end: () => 0 },
      }),
      videoId: 'offlineVid',
      devicePixelRatio: 1,
      now: new Date('2026-12-01T12:00:00Z'),
    })
    const map = Object.fromEntries(rows.map((r) => [r.label, r.value]))
    expect(map['Viewport / Frames']).toBe('640x360*1.00 / 2 dropped of 300')
    expect(map['Current / Optimal Res']).toBe('854x480 / 854x480')
    expect(map['Buffer Health']).toBe('0.00 s')
    expect(map['Codecs']).toBeUndefined()
    expect(map['Connection Speed']).toBeUndefined()
    expect(map['Live Latency']).toBeUndefined()
  })
})
