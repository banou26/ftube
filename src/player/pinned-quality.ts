import { qualityTierHeight } from '../frame/quality-tier'

/** Sustained playback stall duration before a pinned quality steps down. */
export const PINNED_STALL_MS = 8_000
/** Sustained seek stall duration before a pinned quality steps down. */
export const PINNED_SEEK_STALL_MS = 12_000
/** Sliding window for counting repeated mid-playback stalls on a pinned quality. */
export const PINNED_REPEAT_WINDOW_MS = 45_000
/** Minimum duration for a mid-playback stall to count toward repeated stall fallback. */
export const PINNED_REPEAT_STALL_MIN_MS = 1_500
/** Number of mid-playback stalls within the sliding window required to trigger fallback. */
export const PINNED_REPEAT_STALL_COUNT = 2
/** Cumulative stall duration within the sliding window required to trigger fallback. */
export const PINNED_REPEAT_TOTAL_MS = 6_000
/** Cooldown after a quality fallback before another step-down can fire. */
export const PINNED_FALLBACK_COOLDOWN_MS = 4_000

/**
 * Picks the highest sustainable lower-resolution format below `currentHeight`, preferring the lowest bitrate codec at
 * each height for reliability on constrained links.
 */
export const pickFallbackFormat = <Format extends { height?: number, width?: number, qualityLabel?: string, bitrate: number }>(
  videoPool: readonly Format[],
  currentHeight: number,
  measuredBps?: number,
): Format | undefined => {
  const bestByHeight = new Map<number, Format>()
  for (const format of videoPool) {
    const height = qualityTierHeight(format)
    if (height === undefined || height >= currentHeight) continue
    const prev = bestByHeight.get(height)
    if (!prev || format.bitrate < prev.bitrate) bestByHeight.set(height, format)
  }
  const candidates = [...bestByHeight.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, format]) => format)
  if (candidates.length === 0) return undefined

  if (measuredBps !== undefined && Number.isFinite(measuredBps) && measuredBps > 0) {
    return candidates.find((format) => format.bitrate <= measuredBps * 0.75) ?? candidates[candidates.length - 1]
  }

  let currentBitrate = 0
  for (const format of videoPool) {
    if (qualityTierHeight(format) === currentHeight && format.bitrate > currentBitrate) {
      currentBitrate = format.bitrate
    }
  }
  if (currentBitrate > 0) {
    const step = candidates.find((format) => format.bitrate <= currentBitrate * 0.35)
    if (step) return step
  }
  return candidates[0]
}

export type PinnedQualitySampleState = {
  paused: boolean
  ended: boolean
  seeking: boolean
  stalled: boolean
  currentTime: number
}

/**
 * Monitors playback progress for a pinned manual resolution and signals when sustained buffering or repeated stalls
 * indicate the link cannot carry the pinned tier.
 */
export const createPinnedQualityGuard = () => {
  let armedHeight: number | undefined
  let cooldownUntil = 0
  let hasPlayed = false
  let playBaselineTime: number | undefined
  let stallSince: number | undefined
  let stallSeeking = false
  let stallAfterPlay = false
  let stallRecorded = false
  let recentStalls: Array<{ at: number, durationMs: number }> = []
  let lastTime: number | undefined
  let ewmaBps: number | undefined

  const clearCurrentStall = () => {
    stallSince = undefined
    stallSeeking = false
    stallAfterPlay = false
    stallRecorded = false
  }

  const resetStallTracking = () => {
    hasPlayed = false
    playBaselineTime = undefined
    clearCurrentStall()
    recentStalls = []
    lastTime = undefined
  }

  const recordCompletedStall = (now: number) => {
    if (stallSince === undefined || stallRecorded) return
    const durationMs = now - stallSince
    if (stallAfterPlay && !stallSeeking && durationMs >= PINNED_REPEAT_STALL_MIN_MS) {
      recentStalls.push({ at: now, durationMs })
    }
    stallRecorded = true
  }

  return {
    get activeHeight() {
      return armedHeight
    },
    get measuredBps() {
      return ewmaBps
    },
    arm(height: number | undefined, now: number) {
      armedHeight = height
      cooldownUntil = now
      resetStallTracking()
    },
    noteFallback(nextHeight: number | undefined, now: number) {
      armedHeight = nextHeight
      clearCurrentStall()
      recentStalls = []
      cooldownUntil = now + PINNED_FALLBACK_COOLDOWN_MS
    },
    recordSample(bytes: number, elapsedMs: number) {
      if (bytes <= 0 || elapsedMs < 10) return
      const bps = (bytes * 8 * 1_000) / elapsedMs
      if (!Number.isFinite(bps) || bps <= 0) return
      ewmaBps = ewmaBps === undefined ? bps : ewmaBps * 0.6 + bps * 0.4
    },
    check(now: number, state: PinnedQualitySampleState): boolean {
      if (armedHeight === undefined || now < cooldownUntil) return false
      if (state.paused || state.ended) {
        clearCurrentStall()
        lastTime = state.currentTime
        if (!hasPlayed) playBaselineTime = state.seeking ? undefined : state.currentTime
        return false
      }

      recentStalls = recentStalls.filter((entry) => now - entry.at <= PINNED_REPEAT_WINDOW_MS)
      if (!hasPlayed) {
        if (state.seeking) {
          playBaselineTime = undefined
        } else {
          if (playBaselineTime === undefined) playBaselineTime = state.currentTime
          if (state.currentTime - playBaselineTime >= 0.5) hasPlayed = true
        }
      }

      if (lastTime !== undefined && state.currentTime < lastTime - 0.5) {
        clearCurrentStall()
        lastTime = state.currentTime
        if (!hasPlayed) playBaselineTime = state.seeking ? undefined : state.currentTime
        if (!state.stalled) return false
      } else if (lastTime !== undefined && state.currentTime - lastTime >= 0.25) {
        if (stallSince !== undefined) {
          recordCompletedStall(now)
          clearCurrentStall()
        }
        lastTime = state.currentTime
        if (!state.stalled) return false
      }
      if (lastTime === undefined) lastTime = state.currentTime

      if (!state.stalled) {
        if (stallSince !== undefined) {
          recordCompletedStall(now)
          clearCurrentStall()
        }
        return false
      }

      if (stallSince === undefined) {
        stallSince = now
        stallSeeking = state.seeking
        stallAfterPlay = hasPlayed
        stallRecorded = false
      } else if (state.seeking) {
        stallSeeking = true
      }

      const currentStallMs = now - stallSince
      if (currentStallMs >= (stallSeeking ? PINNED_SEEK_STALL_MS : PINNED_STALL_MS)) {
        return true
      }

      if (stallAfterPlay && !stallSeeking && currentStallMs >= PINNED_REPEAT_STALL_MIN_MS) {
        const count = recentStalls.length + 1
        const totalMs = recentStalls.reduce((sum, entry) => sum + entry.durationMs, 0) + currentStallMs
        if (count >= PINNED_REPEAT_STALL_COUNT && totalMs >= PINNED_REPEAT_TOTAL_MS) {
          return true
        }
      }

      return false
    },
  }
}
