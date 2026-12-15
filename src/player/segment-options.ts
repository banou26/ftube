import { normalizeHexColor } from '../theme/palette'

/** Only SponsorBlock categories with actual start and end times can be skipped. */
export const SEGMENT_CATEGORIES = {
  sponsor: { name: 'Sponsor', color: '#00d400' },
  selfpromo: { name: 'Self-promotion', color: '#ffff00' },
  interaction: { name: 'Interaction reminder', color: '#cc00ff' },
  intro: { name: 'Intro', color: '#00ffff' },
  outro: { name: 'Outro', color: '#0202ed' },
  preview: { name: 'Preview or recap', color: '#008fd6' },
  hook: { name: 'Hook', color: '#395699' },
  music_offtopic: { name: 'Non-music section', color: '#ff9900' },
  filler: { name: 'Filler', color: '#7300ff' },
} as const

export type SegmentCategory = keyof typeof SEGMENT_CATEGORIES
export const CATEGORY_IDS = Object.keys(SEGMENT_CATEGORIES) as SegmentCategory[]

/** Timeline entries are visible without a prompt or an automatic seek. */
export const SEGMENT_ACTIONS = {
  auto: 'Auto skip',
  prompt: 'Prompt to skip',
  timeline: 'Show on timeline',
  ignore: 'Ignore',
} as const
export type SegmentAction = keyof typeof SEGMENT_ACTIONS

/** Saved differences from the defaults. The original sponsor color remains in sponsorColor. */
export type SegmentRules = Partial<Record<SegmentCategory, { action?: SegmentAction, color?: string }>>

/** Existing profiles skip sponsors only. Every other category requires an explicit choice. */
export const segmentAction = (rules: SegmentRules, id: SegmentCategory): SegmentAction =>
  rules[id]?.action ?? (id === 'sponsor' ? 'auto' : 'ignore')

/** Resolve the color from either a player profile or the active settings. */
export const segmentColor = (settings: { sponsorColor: string, sponsorRules: SegmentRules }, id: SegmentCategory) =>
  id === 'sponsor' ? settings.sponsorColor : (settings.sponsorRules[id]?.color ?? SEGMENT_CATEGORIES[id].color)

/** Read settings from local or synced profiles without accepting unknown categories or actions. */
export const coerceSegmentRules = (value: unknown): SegmentRules => {
  const rules: SegmentRules = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return rules
  for (const id of CATEGORY_IDS) {
    const entry: unknown = (value as Record<string, unknown>)[id]
    if (!entry || typeof entry !== 'object') continue
    const { action, color } = entry as { action?: unknown, color?: unknown }
    const rule: NonNullable<SegmentRules[SegmentCategory]> = {}
    if (typeof action === 'string' && Object.hasOwn(SEGMENT_ACTIONS, action) && action !== segmentAction({}, id)) {
      rule.action = action as SegmentAction
    }
    const hex = normalizeHexColor(color)
    if (id !== 'sponsor' && hex && hex !== SEGMENT_CATEGORIES[id].color) rule.color = hex
    if (rule.action || rule.color) rules[id] = rule
  }
  return rules
}
