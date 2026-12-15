import { describe, expect, it } from 'vite-plus/test'

import { coerceSegmentRules, CATEGORY_IDS, segmentAction, segmentColor, type SegmentRules } from '../../../src/player/segment-options'
import { offeredSegment, parseSegments, skipTarget, type SkipSegment } from '../../../src/player/sponsorblock'

const rules: SegmentRules = {
  intro: { action: 'prompt', color: '#2244ff' },
  outro: { action: 'auto' },
  interaction: { action: 'timeline' },
}
const sponsor = { start: 5, end: 8, category: 'sponsor' } as const
const intro = { start: 8, end: 10, category: 'intro' } as const
const outro = { start: 10, end: 12, category: 'outro' } as const
const reminder = { start: 12, end: 16, category: 'interaction' } as const
const filler = { start: 16, end: 20, category: 'filler' } as const
const parts = [sponsor, intro, outro, reminder, filler]
const excused = new Set<SkipSegment>()

describe('segment preferences', () => {
  it('keeps legacy sponsor colors and skips no other category by default', () => {
    expect(CATEGORY_IDS.filter(id => segmentAction({}, id) !== 'ignore')).toEqual(['sponsor'])
    expect(segmentAction({}, 'sponsor')).toBe('auto')
    const settings = { sponsorColor: '#ee7788', sponsorRules: rules }
    expect(segmentColor(settings, 'sponsor')).toBe('#ee7788')
    expect(segmentColor(settings, 'intro')).toBe('#2244ff')
    expect(new Set(CATEGORY_IDS.map(id => segmentColor(settings, id))).size).toBe(CATEGORY_IDS.length)
  })

  it('round-trips only recognized overrides and drops defaults', () => {
    const stored = {
      sponsor: { action: 'auto', color: '#444' },
      intro: { action: 'prompt', color: '#24F' },
      interaction: { action: 'timeline', color: 'invalid' },
      outro: { action: 'auto' },
      filler: { action: 'ignore' },
      hook: { action: 'constructor' },
      preview: null,
      chapter: { action: 'auto' },
    }
    expect(coerceSegmentRules(stored)).toEqual(rules)
    for (const input of [null, undefined, 3, []]) expect(coerceSegmentRules(input)).toEqual({})
    expect(coerceSegmentRules({ sponsor: { action: 'ignore' } })).toEqual({ sponsor: { action: 'ignore' } })
  })

  it('filters bucket neighbors, malformed values, unrequested categories and other action types', () => {
    const answer = [
      { videoID: 'second', segments: [{ category: 'intro', actionType: 'skip', segment: [1, 5] }] },
      { videoID: 'first', segments: [
        { category: 'interaction', actionType: 'skip', segment: [12, 16] },
        { category: 'intro', actionType: 'skip', segment: [8, 10] },
        { category: 'intro', actionType: 'mute', segment: [15, 18] },
        { category: 'intro', actionType: 'skip', segment: [18, Infinity] },
        { category: 'filler', actionType: 'skip', segment: [16, 20] },
        { category: 'chapter', actionType: 'chapter', segment: [1, 8] },
      ] },
    ]
    expect(parseSegments(answer, 'first', ['intro', 'interaction'])).toEqual([intro, reminder])
    expect(parseSegments(answer, 'first', [])).toEqual([])
  })

  it('skips only automatic ranges and stops before a prompt or timeline marker', () => {
    expect(skipTarget(parts, 5, excused, rules)).toBe(8)
    expect(skipTarget(parts, 8, excused, rules)).toBeUndefined()
    expect(skipTarget(parts, 10.1, excused, rules)).toBe(12)
    expect(skipTarget(parts, 13, excused, rules)).toBeUndefined()
    expect(skipTarget(parts, 17, excused, rules)).toBeUndefined()
    expect(skipTarget(parts, 5, excused, { ...rules, intro: { action: 'auto' } })).toBe(12)
    expect(skipTarget(parts, 5, new Set([sponsor]), rules)).toBeUndefined()
  })

  it('offers the current prompt over a future jump, respects Undo and leaves markers quiet', () => {
    expect(offeredSegment(parts, 1, excused, rules, 5)).toBe(sponsor)
    expect(offeredSegment(parts, 8.5, excused, rules, 5)).toBe(intro)
    expect(offeredSegment(parts, 8.5, new Set([intro, outro]), rules, 5)).toBeUndefined()
    expect(offeredSegment(parts, 14, excused, rules, 5)).toBeUndefined()
    expect(offeredSegment(parts, 17, excused, rules, 5)).toBeUndefined()
    expect(offeredSegment([intro], 5, excused, rules, 5)).toBeUndefined()
    expect(offeredSegment([intro], 10, excused, rules, 5)).toBeUndefined()
  })
})
