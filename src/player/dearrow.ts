import type { RefObject } from 'preact'

import { useCallback, useEffect, useState } from 'preact/hooks'

import { getSettings, subscribeSettings } from '../settings'
import { hashPrefix } from './sponsorblock'

/** DeArrow's home page, which every place that credits it links. */
export const DEARROW_URL = 'https://dearrow.ajay.app'

const BRANDING_ENDPOINT = 'https://sponsor.ajay.app/api/branding/'
const THUMBNAIL_ENDPOINT = 'https://dearrow-thumb.ajay.app/api/v1/getThumbnail'

const MAX_PREFIX_CACHE = 512
const MAX_CONCURRENT_FETCHES = 6
const ERROR_BACKOFF_MS = 30_000

export type DeArrowBranding = {
  title?: string
  thumbnailTimestamp?: number
  thumbnailUrl?: string
}

export type UseDeArrowOptions = {
  title: string
  thumbnail?: string | null
  containerRef?: RefObject<HTMLElement | null>
  eager?: boolean
  allowThumbnail?: boolean
}

export type UseDeArrowResult = {
  title: string
  thumbnail: string | undefined
  isDeArrowTitle: boolean
  isDeArrowThumbnail: boolean
  hasDeArrow: boolean
  showingOriginal: boolean
  toggleOriginal: () => void
}

type RawTitleEntry = {
  title?: unknown
  original?: unknown
  votes?: unknown
  locked?: unknown
}

type RawThumbnailEntry = {
  timestamp?: unknown
  original?: unknown
  votes?: unknown
  locked?: unknown
}

const prefixCache = new Map<string, Record<string, unknown>>()
const inFlightPrefixes = new Map<string, Promise<Record<string, unknown> | null>>()
const failedPrefixes = new Map<string, number>()
const originalOverrides = new Set<string>()
const overrideListeners = new Map<string, Set<() => void>>()
const visibilityCallbacks = new WeakMap<Element, () => void>()
let sharedVisibilityObserver: IntersectionObserver | undefined

const getSharedVisibilityObserver = (): IntersectionObserver | undefined => {
  if (typeof IntersectionObserver === 'undefined') return undefined
  if (!sharedVisibilityObserver) {
    sharedVisibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const notify = visibilityCallbacks.get(entry.target)
          visibilityCallbacks.delete(entry.target)
          sharedVisibilityObserver?.unobserve(entry.target)
          notify?.()
        }
      },
      { rootMargin: '300px' },
    )
  }
  return sharedVisibilityObserver
}

const observeDeArrowTarget = (target: Element, onVisible: () => void): (() => void) | undefined => {
  const observer = getSharedVisibilityObserver()
  if (!observer) return undefined
  visibilityCallbacks.set(target, onVisible)
  observer.observe(target)
  return () => {
    visibilityCallbacks.delete(target)
    observer.unobserve(target)
  }
}

let activeFetches = 0
const waitQueue: (() => void)[] = []

const acquireFetchSlot = (): Promise<void> => {
  if (activeFetches < MAX_CONCURRENT_FETCHES) {
    activeFetches += 1
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeFetches += 1
      resolve()
    })
  })
}

const releaseFetchSlot = () => {
  activeFetches = Math.max(0, activeFetches - 1)
  const next = waitQueue.shift()
  if (next) next()
}

/** Strips DeArrow `>word` formatting markers while leaving inner `>` comparisons untouched. */
export const cleanDeArrowTitle = (raw: string): string =>
  raw.replace(/(^|\s)>(\S)/g, '$1$2').trim()

/** Builds the DeArrow thumbnail server URL for a video ID and timestamp in seconds. */
export const deArrowThumbnailUrl = (videoId: string, timestamp: number): string =>
  `${THUMBNAIL_ENDPOINT}?videoID=${encodeURIComponent(videoId)}&time=${encodeURIComponent(String(timestamp))}`

const isEligibleEntry = (entry: { locked?: unknown, votes?: unknown } | null | undefined): boolean =>
  Boolean(
    entry
      && typeof entry === 'object'
      && (entry.locked === true || (typeof entry.votes === 'number' && Number.isFinite(entry.votes) && entry.votes >= 0)),
  )

const pickBestEntry = <T extends { locked?: unknown, votes?: unknown }>(entries: unknown): T | undefined => {
  if (!Array.isArray(entries)) return undefined
  const eligible = entries.filter((entry): entry is T => isEligibleEntry(entry as T))
  if (eligible.length === 0) return undefined
  return eligible.find(entry => entry.locked === true) ?? eligible[0]
}

/** Extracts the highest-ranked non-original DeArrow title and thumbnail for `videoId` from a prefix branding payload. */
export const parseDeArrowBranding = (answer: unknown, videoId: string): DeArrowBranding | null => {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null
  const record = (answer as Record<string, unknown>)[videoId]
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null

  const raw = record as { titles?: unknown, thumbnails?: unknown }
  const pickedTitle = pickBestEntry<RawTitleEntry>(raw.titles)
  const pickedThumb = pickBestEntry<RawThumbnailEntry>(raw.thumbnails)

  let title: string | undefined
  if (pickedTitle && pickedTitle.original !== true && typeof pickedTitle.title === 'string') {
    const cleaned = cleanDeArrowTitle(pickedTitle.title)
    if (cleaned) title = cleaned
  }

  let thumbnailTimestamp: number | undefined
  let thumbnailUrl: string | undefined
  if (
    pickedThumb
    && pickedThumb.original !== true
    && typeof pickedThumb.timestamp === 'number'
    && Number.isFinite(pickedThumb.timestamp)
    && pickedThumb.timestamp >= 0
  ) {
    thumbnailTimestamp = pickedThumb.timestamp
    thumbnailUrl = deArrowThumbnailUrl(videoId, pickedThumb.timestamp)
  }

  if (title === undefined && thumbnailUrl === undefined) return null
  return {
    ...(title !== undefined ? { title } : {}),
    ...(thumbnailTimestamp !== undefined ? { thumbnailTimestamp } : {}),
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
  }
}

const touchPrefixCache = (prefix: string, payload: Record<string, unknown>) => {
  if (prefixCache.has(prefix)) prefixCache.delete(prefix)
  else if (prefixCache.size >= MAX_PREFIX_CACHE) {
    const oldest = prefixCache.keys().next().value
    if (oldest !== undefined) prefixCache.delete(oldest)
  }
  prefixCache.set(prefix, payload)
}

/** Resets DeArrow prefix caches and per-video original overrides (intended for tests). */
export const clearDeArrowCache = () => {
  prefixCache.clear()
  inFlightPrefixes.clear()
  failedPrefixes.clear()
  originalOverrides.clear()
  for (const listeners of overrideListeners.values()) {
    for (const listener of listeners) listener()
  }
}

/** Whether the viewer temporarily toggled back to YouTube's original title/thumbnail for `videoId`. */
export const isDeArrowShowingOriginal = (videoId: string): boolean => originalOverrides.has(videoId)

/** Toggles per-video original vs DeArrow display for the current session and notifies subscribers. */
export const toggleDeArrowOriginal = (videoId: string): boolean => {
  if (!videoId) return false
  const next = !originalOverrides.has(videoId)
  if (next) originalOverrides.add(videoId)
  else originalOverrides.delete(videoId)
  const listeners = overrideListeners.get(videoId)
  if (listeners) {
    for (const listener of listeners) listener()
  }
  return next
}

const subscribeOriginalOverride = (videoId: string, listener: () => void) => {
  let set = overrideListeners.get(videoId)
  if (!set) {
    set = new Set()
    overrideListeners.set(videoId, set)
  }
  set.add(listener)
  return () => {
    const current = overrideListeners.get(videoId)
    if (!current) return
    current.delete(listener)
    if (current.size === 0) overrideListeners.delete(videoId)
  }
}

/** Fetches and caches DeArrow branding for one `videoId` via 4-char SHA-256 hash prefix lookup. */
export const fetchDeArrowBranding = async (videoId: string): Promise<DeArrowBranding | null> => {
  const prefix = await hashPrefix(videoId)
  const cached = prefixCache.get(prefix)
  if (cached) {
    touchPrefixCache(prefix, cached)
    return parseDeArrowBranding(cached, videoId)
  }
  const failedUntil = failedPrefixes.get(prefix)
  if (failedUntil !== undefined) {
    if (Date.now() < failedUntil) return null
    failedPrefixes.delete(prefix)
  }

  let pending = inFlightPrefixes.get(prefix)
  if (!pending) {
    pending = (async (): Promise<Record<string, unknown> | null> => {
      await acquireFetchSlot()
      try {
        const response = await fetch(`${BRANDING_ENDPOINT}${prefix}`)
        if (response.status === 404) {
          const empty: Record<string, unknown> = {}
          failedPrefixes.delete(prefix)
          touchPrefixCache(prefix, empty)
          return empty
        }
        if (!response.ok) {
          failedPrefixes.set(prefix, Date.now() + ERROR_BACKOFF_MS)
          return null
        }
        const json: unknown = await response.json()
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          failedPrefixes.set(prefix, Date.now() + ERROR_BACKOFF_MS)
          return null
        }
        const payload = json as Record<string, unknown>
        failedPrefixes.delete(prefix)
        touchPrefixCache(prefix, payload)
        return payload
      } catch {
        failedPrefixes.set(prefix, Date.now() + ERROR_BACKOFF_MS)
        return null
      } finally {
        releaseFetchSlot()
        inFlightPrefixes.delete(prefix)
      }
    })()
    inFlightPrefixes.set(prefix, pending)
  }

  const payload = await pending
  return payload ? parseDeArrowBranding(payload, videoId) : null
}

const readDeArrowSettings = () => {
  const { deArrow, deArrowTitles, deArrowThumbnails } = getSettings()
  return { deArrow, deArrowTitles, deArrowThumbnails }
}

/**
 * Resolves DeArrow title and thumbnail replacements for `videoId` when DeArrow is enabled in Settings,
 * performing zero requests while disabled and honoring viewport visibility when `containerRef` is provided.
 */
export const useDeArrow = (
  videoId: string | undefined,
  options: UseDeArrowOptions,
): UseDeArrowResult => {
  const allowThumbnail = options.allowThumbnail !== false
  const eager = options.eager === true || !options.containerRef || typeof IntersectionObserver === 'undefined'
  const [settings, setSettings] = useState(readDeArrowSettings)
  const [visible, setVisible] = useState(() => eager)
  const [resolved, setResolved] = useState<{ videoId: string, branding: DeArrowBranding | null } | undefined>(undefined)
  const [showingOriginal, setShowingOriginal] = useState(() => (videoId ? isDeArrowShowingOriginal(videoId) : false))

  useEffect(() => {
    setSettings(readDeArrowSettings())
    return subscribeSettings((next) => {
      setSettings(prev => (
        prev.deArrow === next.deArrow
          && prev.deArrowTitles === next.deArrowTitles
          && prev.deArrowThumbnails === next.deArrowThumbnails
          ? prev
          : { deArrow: next.deArrow, deArrowTitles: next.deArrowTitles, deArrowThumbnails: next.deArrowThumbnails }
      ))
    })
  }, [])

  useEffect(() => {
    if (!videoId) {
      setShowingOriginal(false)
      return
    }
    setShowingOriginal(isDeArrowShowingOriginal(videoId))
    return subscribeOriginalOverride(videoId, () => setShowingOriginal(isDeArrowShowingOriginal(videoId)))
  }, [videoId])

  const activeFeature = settings.deArrow && (settings.deArrowTitles || (settings.deArrowThumbnails && allowThumbnail))
  const shouldFetch = Boolean(videoId && activeFeature)

  useEffect(() => {
    if (!shouldFetch) {
      setVisible(eager)
      return
    }
    if (eager) {
      setVisible(true)
      return
    }
    const target = options.containerRef?.current
    if (!target) {
      setVisible(true)
      return
    }
    let cancelled = false
    const unobserve = observeDeArrowTarget(target, () => {
      if (!cancelled) setVisible(true)
    })
    if (!unobserve) {
      setVisible(true)
      return
    }
    return () => {
      cancelled = true
      unobserve()
    }
  }, [shouldFetch, eager, videoId, options.containerRef])

  useEffect(() => {
    if (!shouldFetch || !visible || !videoId) return
    let cancelled = false
    void fetchDeArrowBranding(videoId).then((branding) => {
      if (!cancelled) setResolved({ videoId, branding })
    })
    return () => {
      cancelled = true
    }
  }, [shouldFetch, visible, videoId])

  const branding = videoId && resolved?.videoId === videoId ? resolved.branding : null
  const hasTitle = Boolean(settings.deArrow && settings.deArrowTitles && branding?.title)
  const hasThumbnail = Boolean(settings.deArrow && settings.deArrowThumbnails && allowThumbnail && branding?.thumbnailUrl)
  const hasDeArrow = hasTitle || hasThumbnail
  const originalActive = Boolean(videoId && showingOriginal && hasDeArrow)
  const isDeArrowTitle = hasTitle && !originalActive
  const isDeArrowThumbnail = hasThumbnail && !originalActive

  const toggleOriginal = useCallback(() => {
    if (!videoId) return
    toggleDeArrowOriginal(videoId)
  }, [videoId])

  return {
    title: isDeArrowTitle ? branding!.title! : options.title,
    thumbnail: isDeArrowThumbnail ? branding!.thumbnailUrl! : (options.thumbnail ?? undefined),
    isDeArrowTitle,
    isDeArrowThumbnail,
    hasDeArrow,
    showingOriginal: originalActive,
    toggleOriginal,
  }
}
