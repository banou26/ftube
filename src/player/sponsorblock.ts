import { useEffect, useState } from 'preact/hooks'

import { useSetting } from '../settings'
import { CATEGORY_IDS, segmentAction, type SegmentCategory, type SegmentRules } from './segment-options'

/** A time range in seconds. Unlabelled ranges from older callers are sponsors. */
export type SkipSegment = { start: number, end: number, category?: SegmentCategory }

/** SponsorBlock's home page, which every place that credits it links. */
export const SPONSORBLOCK_URL = 'https://sponsor.ajay.app'

const SKIP_SEGMENTS = 'https://sponsor.ajay.app/api/skipSegments/'
const NONE: readonly SkipSegment[] = []

/** Chrome keeps whole microseconds, so a seek to 8.123456789 can read back as 8.123456. */
export const CLOCK_SLACK = 0.001

/** The first four hexadecimal digits of a video's SHA-256 identify a bucket without disclosing its ID. */
export const hashPrefix = async (videoId: string) => {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(videoId)))
  return Array.from(digest.subarray(0, 2), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Keep only requested skip ranges belonging to this exact video in the prefix response. */
export const parseSegments = (
  answer: unknown, videoId: string, requested: readonly SegmentCategory[] = ['sponsor'],
): SkipSegment[] => {
  if (!Array.isArray(answer)) return []
  const video = (answer as ({ videoID?: unknown, segments?: unknown } | null)[]).find(item => item?.videoID === videoId)
  if (!Array.isArray(video?.segments)) return []
  return (video.segments as ({ category?: unknown, actionType?: unknown, segment?: unknown } | null)[])
    .flatMap((item) => {
      if (item?.actionType !== 'skip' || !Array.isArray(item.segment)) return []
      const category = requested.find(id => id === item.category)
      if (!category) return []
      const [start, end] = item.segment as unknown[]
      return typeof start === 'number' && typeof end === 'number' && start >= 0 && end > start && Number.isFinite(end)
        ? [{ start, end, category }]
        : []
    })
    .sort((a, b) => a.start - b.start)
}

/** Chain touching automatic skips. A prompt, a timeline marker or an excused range cannot extend a jump. */
export const skipTarget = (
  segments: readonly SkipSegment[], time: number, excused: ReadonlySet<SkipSegment>, rules: SegmentRules = {},
) => {
  let target: number | undefined
  for (const segment of segments) {
    const at = target ?? time
    if (segment.start > at) break
    if (at < segment.end - CLOCK_SLACK && !excused.has(segment) && segmentAction(rules, segment.category ?? 'sponsor') === 'auto') {
      target = segment.end
    }
  }
  return target
}

/** An active prompt takes precedence over the early skip button for an upcoming automatic range. */
export const offeredSegment = (
  segments: readonly SkipSegment[], time: number, excused: ReadonlySet<SkipSegment>, rules: SegmentRules, lead: number,
) => {
  for (const part of segments) {
    if (part.start > time + lead) break
    if (excused.has(part) || time >= part.end - CLOCK_SLACK) continue
    const action = segmentAction(rules, part.category ?? 'sponsor')
    if ((action === 'prompt' && part.start <= time) || (action === 'auto' && part.start > time)) return part
  }
}

/** Fetch only enabled categories by hash prefix. Opt-in embeds retain sponsor-only behavior. */
export const useSponsorSegments = (videoId: string | undefined, enabledOverride?: boolean) => {
  const enabled = useSetting('skipSponsors')
  const rules = useSetting('sponsorRules')
  const categories = enabledOverride === undefined
    ? CATEGORY_IDS.filter(id => segmentAction(rules, id) !== 'ignore').join(',')
    : 'sponsor'
  const active = (enabledOverride ?? enabled) && categories ? videoId : undefined
  const [result, setResult] = useState<{ id: string, categories: string, segments: SkipSegment[] }>()

  useEffect(() => {
    setResult(undefined)
    if (!active) return
    const abort = new AbortController()
    void (async () => {
      const prefix = await hashPrefix(active)
      const requested = categories.split(',') as SegmentCategory[]
      const query = new URLSearchParams({ categories: JSON.stringify(requested), actionTypes: '["skip"]' })
      const response = await fetch(`${SKIP_SEGMENTS}${prefix}?${query}`, { signal: abort.signal })
      if (!response.ok) return
      const segments = parseSegments(await response.json(), active, requested)
      if (!abort.signal.aborted) setResult({ id: active, categories, segments })
    })().catch(() => {})
    return () => abort.abort()
  }, [active, categories])

  return result && result.id === active && result.categories === categories ? result.segments : NONE
}
