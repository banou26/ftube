import { describe, expect, it } from 'vite-plus/test'

import {
  createPinnedQualityGuard,
  pickFallbackFormat,
  PINNED_FALLBACK_COOLDOWN_MS,
  PINNED_REPEAT_STALL_MIN_MS,
  PINNED_REPEAT_WINDOW_MS,
  PINNED_SEEK_STALL_MS,
  PINNED_STALL_MS,
} from '../../../src/player/pinned-quality'

const formats = [
  { key: '313:', height: 2_160, bitrate: 18_000_000 },
  { key: '401:', height: 2_160, bitrate: 14_000_000 },
  { key: '271:', height: 1_440, bitrate: 9_000_000 },
  { key: '137:', height: 1_080, bitrate: 4_500_000 },
  { key: '399:', height: 1_080, bitrate: 2_000_000 },
  { key: '136:', height: 720, bitrate: 2_200_000 },
  { key: '398:', height: 720, bitrate: 900_000 },
  { key: '135:', height: 480, bitrate: 600_000 },
  { key: '134:', height: 360, bitrate: 350_000 },
]

describe('pickFallbackFormat', () => {
  it('picks the highest sustainable lower tier using lowest bitrate per height when bandwidth is measured', () => {
    expect(pickFallbackFormat(formats, 2_160, 3_500_000)?.key).toBe('399:')
    expect(pickFallbackFormat(formats, 2_160, 1_500_000)?.key).toBe('398:')
    expect(pickFallbackFormat(formats, 2_160, 100_000)?.key).toBe('134:')
  })

  it('drops meaningfully below current height bitrate at cold start before a sample arrives', () => {
    expect(pickFallbackFormat(formats, 2_160)?.key).toBe('399:')
    expect(pickFallbackFormat([{ key: '313:', height: 2_160, bitrate: 0 }, { key: '271:', height: 1_440, bitrate: 0 }], 2_160)?.key).toBe('271:')
    expect(pickFallbackFormat(formats, 360, 200_000)).toBeUndefined()
  })

  it('never picks another format from the same canonical non-16:9 tier as fallback', () => {
    const ultrawide = [
      { key: '313:', width: 3_840, height: 1_920, qualityLabel: '2160p', bitrate: 18_000_000 },
      { key: '401:', width: 3_840, height: 1_920, qualityLabel: '2160p', bitrate: 14_000_000 },
      { key: '271:', width: 2_560, height: 1_280, qualityLabel: '1440p', bitrate: 9_000_000 },
      { key: '248:', width: 1_920, height: 960, qualityLabel: '1080p', bitrate: 4_000_000 },
      { key: '247:', width: 1_280, height: 640, qualityLabel: '720p', bitrate: 1_800_000 },
    ]
    expect(pickFallbackFormat(ultrawide, 2_160, 5_000_000)?.key).toBe('247:')
    expect(pickFallbackFormat(ultrawide, 2_160)?.key).toBe('248:')
  })
})

describe('createPinnedQualityGuard', () => {
  it('stays quiet on fast playback and brief single hiccups below threshold', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)

    expect(guard.check(0, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(PINNED_STALL_MS - 1_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 1 })).toBe(false)
    expect(guard.check(PINNED_STALL_MS + 3_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 4 })).toBe(false)
  })

  it('fires on a sustained startup stall or mid-playback stall reaching 8 seconds', () => {
    const startup = createPinnedQualityGuard()
    startup.arm(2_160, 1_000)
    expect(startup.check(1_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(startup.check(1_000 + PINNED_STALL_MS - 1, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(startup.check(1_000 + PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(true)

    const mid = createPinnedQualityGuard()
    mid.arm(2_160, 0)
    expect(mid.check(2_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 2 })).toBe(false)
    expect(mid.check(3_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 2.1 })).toBe(false)
    expect(mid.check(3_000 + PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 2.1 })).toBe(true)
  })

  it('uses the 12 second seek budget when a stall starts or includes seeking', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)
    expect(guard.check(1_000, { paused: false, ended: false, seeking: true, stalled: true, currentTime: 50 })).toBe(false)
    expect(guard.check(1_000 + PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 50 })).toBe(false)
    expect(guard.check(1_000 + PINNED_SEEK_STALL_MS - 1, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 50 })).toBe(false)
    expect(guard.check(1_000 + PINNED_SEEK_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 50 })).toBe(true)
  })

  it('fires on repeated mid-playback stalls totaling >= 6s in 45s while ignoring aged stalls', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)
    expect(guard.check(1_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 2 })).toBe(false)

    // First stall: 3s (1_500..4_500)
    expect(guard.check(1_500, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 2 })).toBe(false)
    expect(guard.check(4_500, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 3 })).toBe(false)

    // Old stall expires after window; a second stall after expiry alone does not trip
    const afterWindow = 4_500 + PINNED_REPEAT_WINDOW_MS + 1_000
    expect(guard.check(afterWindow, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 20 })).toBe(false)
    expect(guard.check(afterWindow + 3_500, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 21 })).toBe(false)

    // Second recent stall pushes count >= 2 and total >= 6_000 ms
    const secondStart = afterWindow + 5_000
    expect(guard.check(secondStart, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 24 })).toBe(false)
    expect(guard.check(secondStart + PINNED_REPEAT_STALL_MIN_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 24 })).toBe(false)
    expect(guard.check(secondStart + 2_500, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 24 })).toBe(true)
  })

  it('resets stall timers when paused or ended, supports cooldown + cascading step-down, and filters tiny samples', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)
    expect(guard.check(1_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(6_000, { paused: true, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(9_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(9_000 + PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(true)

    guard.noteFallback(1_080, 20_000)
    expect(guard.activeHeight).toBe(1_080)
    expect(guard.check(20_000 + PINNED_FALLBACK_COOLDOWN_MS - 1, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(20_000 + PINNED_FALLBACK_COOLDOWN_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(20_000 + PINNED_FALLBACK_COOLDOWN_MS + PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(true)

    guard.recordSample(1_000_000, 5)
    expect(guard.measuredBps).toBeUndefined()
    guard.recordSample(500_000, 1_000) // 4_000_000 bps
    expect(guard.measuredBps).toBe(4_000_000)
    guard.recordSample(1_000_000, 1_000) // 8_000_000 bps -> 0.6*4M + 0.4*8M = 5_600_000
    expect(guard.measuredBps).toBe(5_600_000)
  })

  it('does not count a t=0 cold-start buffering stretch as a mid-playback repeated stall once playback jumps in', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)
    expect(guard.check(0, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    expect(guard.check(4_500, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 1 })).toBe(false)

    // Only one mid-playback stall of 3s later -> total count is 1 (cold-start 4.5s was not counted), so it does not fire
    expect(guard.check(7_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 2 })).toBe(false)
    expect(guard.check(10_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 2 })).toBe(false)
  })

  it('clears in-flight stalls and re-anchors lastTime on backward seeks without false triggers', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)
    expect(guard.check(1_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 60 })).toBe(false)
    expect(guard.check(5_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 60 })).toBe(false)

    // Backward seek to t=10s clears the pre-seek stall and updates lastTime so advancing from 10->10.5 clears any new stall
    expect(guard.check(10_000, { paused: false, ended: false, seeking: true, stalled: true, currentTime: 10 })).toBe(false)
    expect(guard.check(13_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 10 })).toBe(false)
    expect(guard.check(14_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 10.5 })).toBe(false)

    // A fresh stall at 11s starts its own 8s budget from 15_000 rather than carrying over 5_000
    expect(guard.check(15_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 11 })).toBe(false)
    expect(guard.check(15_000 + PINNED_STALL_MS - 1, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 11 })).toBe(false)
    expect(guard.check(15_000 + PINNED_STALL_MS, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 11 })).toBe(true)
  })

  it('does not treat a startup forward seek jump as played playback until >= 0.5s plays post-seek', () => {
    const guard = createPinnedQualityGuard()
    guard.arm(2_160, 0)
    expect(guard.check(0, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 0 })).toBe(false)
    // User seeks to 120s during initial stall: jump from 0->120 while seeking must not set hasPlayed
    expect(guard.check(2_000, { paused: false, ended: false, seeking: true, stalled: true, currentTime: 120 })).toBe(false)
    expect(guard.check(4_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 120 })).toBe(false)

    // Only one mid-playback 3s stall after playing 0.2s (< 0.5s) does not count as repeated stall
    expect(guard.check(5_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 120.2 })).toBe(false)
    expect(guard.check(7_500, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 120.4 })).toBe(false)
    expect(guard.check(9_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 120.4 })).toBe(false)
    expect(guard.check(12_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 120.4 })).toBe(false)

    // Backward seek between ticks while !hasPlayed re-anchors playBaselineTime to the post-seek time
    expect(guard.check(13_000, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 10 })).toBe(false)
    expect(guard.check(14_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 10.2 })).toBe(false)
    expect(guard.check(16_500, { paused: false, ended: false, seeking: false, stalled: false, currentTime: 10.3 })).toBe(false)
    expect(guard.check(18_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 10.3 })).toBe(false)
    expect(guard.check(22_000, { paused: false, ended: false, seeking: false, stalled: true, currentTime: 10.3 })).toBe(false)
  })
})
