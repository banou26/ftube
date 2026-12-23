import type { PrefetchPlaybackOptions } from '../frame/protocol'

import { useRef } from 'preact/hooks'

import { startEngine } from '../engine/client'
import { readLastPlayer } from '../engine/last-player'
import { keptVideos } from '../offline/store'
import { getSettings } from '../settings'
import { placeOf } from './places'
import { estimatedWatchHeight, openingAutoMaxHeight } from './quality'
import { getEffectiveQuality, isSoundOnly } from './tab-playback'

// Keyed by `full:` / `fast:` + `v` param (plus card `playerParams` when present), so hover/pointerDown prefetch and route prefetch share keys.
const prefetched = new Set<string>()

export const warmShaka = () => import('./shaka').then((mod) => {
  mod.warmShakaRuntime?.()
  return mod
})

const rememberPrefetched = (key: string) => {
  prefetched.add(key)
  if (prefetched.size > 128) prefetched.delete(prefetched.values().next().value!)
}

export const prefetchPlayback = (videoId: string, playerParams?: string, options?: PrefetchPlaybackOptions) => {
  // a kept video needs no stream
  if (!videoId || keptVideos.find(videoId)) return
  const baseKey = playerParams ? `${videoId}\0${playerParams}` : videoId
  const fullKey = `full:${baseKey}`
  const fastKey = `fast:${baseKey}`
  if (options?.prewarmSession) {
    rememberPrefetched(fullKey)
    void warmShaka().catch(() => {})
    void startEngine({ warmAgent: true }).then((api) => (
      api.prefetchPlayback(videoId, playerParams, options)
    )).catch(() => {})
    return
  }
  if (options?.fastOnly) {
    if (prefetched.has(fullKey) || prefetched.has(fastKey)) return
    rememberPrefetched(fastKey)
    void warmShaka().catch(() => {})
    void startEngine({ warmAgent: true }).then((api) => (
      api.prefetchPlayback(videoId, playerParams, { fastOnly: true })
    )).catch(() => {})
    return
  }
  if (prefetched.has(fullKey)) return
  rememberPrefetched(fullKey)
  void warmShaka().catch(() => {})
  void startEngine({ warmAgent: true }).then((api) => (
    playerParams ? api.prefetchPlayback(videoId, playerParams) : api.prefetchPlayback(videoId)
  )).catch(() => {})
}

const HOVER_DWELL_MS = 60

const computePrewarmSession = (): NonNullable<PrefetchPlaybackOptions['prewarmSession']> => {
  const settings = getSettings()
  const quality = getEffectiveQuality(settings)
  const cssHeight = typeof window === 'undefined'
    ? 720
    : estimatedWatchHeight(window.innerWidth, window.innerHeight, settings.theater)
  const dpr = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1)
  const elementHeight = Math.max(360, Math.ceil(cssHeight * dpr))
  const maxHeight = quality !== 'auto' ? quality : openingAutoMaxHeight(elementHeight, cssHeight, 0)
  return {
    maxHeight,
    stableVolume: settings.stableVolume,
    ...(quality !== 'auto' ? { pinnedHeight: quality } : {}),
  }
}

export const usePrefetchOnIntent = (videoId: string, playerParams?: string) => {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  return {
    onPointerEnter: () => {
      if (playerParams && !readLastPlayer()) return
      clearTimeout(timer.current)
      timer.current = setTimeout(
        () => (playerParams
          ? prefetchPlayback(videoId, playerParams, { fastOnly: true })
          : prefetchPlayback(videoId)),
        HOVER_DWELL_MS,
      )
    },
    onPointerLeave: () => clearTimeout(timer.current),
    onPointerDown: (event?: PointerEvent) => {
      clearTimeout(timer.current)
      if (event && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return
      // a prewarmed session plays from the beginning only, and with the picture
      const prewarms = placeOf(videoId) === undefined && !isSoundOnly()
      prefetchPlayback(videoId, playerParams, prewarms ? { prewarmSession: computePrewarmSession() } : undefined)
    },
  }
}
