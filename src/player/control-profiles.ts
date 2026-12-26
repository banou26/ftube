import type { PlayerBarLayout, PlayerSettingsMenuItemId } from './control-layout'
import type { MenuLayout } from './menu-layout'
import type { RepeatBarAction } from './repeat'

import { normalizeHexColor } from '../theme/palette'
import { coerceActionLayout, type ActionLayout } from './action-layout'
import { coercePlayerBarLayout, coercePlayerMenuHidden, coercePlayerMenuOrder } from './control-layout'
import { coerceMenuLayout, menuItemOrder } from './menu-layout'
import { coerceRepeatBarAction } from './repeat'
import { coerceSegmentRules, SEGMENT_CATEGORIES, type SegmentRules } from './segment-options'

/** The choices reset together by Player customization. Playback and account preferences stay outside profiles. */
export type PlayerCustomization = {
  playerBarLayout: PlayerBarLayout
  playerMenuHidden: PlayerSettingsMenuItemId[]
  // Retain hidden entries so they return to their old positions when shown again.
  playerMenuOrder: PlayerSettingsMenuItemId[]
  playerMenuLayout?: MenuLayout
  showPlayerCustomizeShortcut: boolean
  seekBarColor?: string
  showMostReplayed: boolean
  showFullscreenActions: boolean
  fullscreenActionLayout: ActionLayout
  repeatBarAction: RepeatBarAction
  showRepeatStartMarker: boolean
  sponsorColor: string
  sponsorRules: SegmentRules
  frameGeneration: boolean
}

type PlayerProfile = { id: string, name: string, snapshot?: PlayerCustomization }

/**
 * The active setup lives in the original flat settings, so changes made outside the
 * editor also follow their profile. Only inactive entries carry a saved snapshot.
 */
export type PlayerProfileDraft = PlayerCustomization & {
  playerProfiles: { activeId: string, items: PlayerProfile[] }
}

/** The original setup survives creating, switching and deleting named profiles. */
export const DEFAULT_PLAYER_PROFILE_ID = 'default'
/** Maximum name length in the editor and persisted data. */
export const MAX_PLAYER_PROFILE_NAME_LENGTH = 48
/** Marker color for a fresh player setup. */
export const DEFAULT_SPONSOR_COLOR = SEGMENT_CATEGORIES.sponsor.color

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Copy only the allowed player fields, repairing legacy layouts and incomplete snapshots. */
export const playerCustomization = (value?: unknown): PlayerCustomization => {
  const stored = record(value) ? value : {}
  const playerMenuLayout = coerceMenuLayout(stored.playerMenuLayout)
  return {
    playerBarLayout: coercePlayerBarLayout(stored.playerBarLayout),
    playerMenuHidden: coercePlayerMenuHidden(stored.playerMenuHidden, stored.playerMenuOrder),
    playerMenuOrder: playerMenuLayout ? menuItemOrder(playerMenuLayout) : coercePlayerMenuOrder(stored.playerMenuOrder),
    playerMenuLayout,
    showPlayerCustomizeShortcut: typeof stored.showPlayerCustomizeShortcut === 'boolean' ? stored.showPlayerCustomizeShortcut : true,
    seekBarColor: normalizeHexColor(stored.seekBarColor),
    showMostReplayed: typeof stored.showMostReplayed === 'boolean' ? stored.showMostReplayed : true,
    fullscreenActionLayout: coerceActionLayout(stored.fullscreenActionLayout),
    showFullscreenActions: typeof stored.showFullscreenActions === 'boolean' ? stored.showFullscreenActions : true,
    repeatBarAction: coerceRepeatBarAction(stored.repeatBarAction),
    showRepeatStartMarker: typeof stored.showRepeatStartMarker === 'boolean' ? stored.showRepeatStartMarker : true,
    sponsorColor: normalizeHexColor(stored.sponsorColor) ?? DEFAULT_SPONSOR_COLOR,
    sponsorRules: coerceSegmentRules(stored.sponsorRules),
    frameGeneration: stored.frameGeneration === true,
  }
}

const cleanName = (name: string) => name.trim().replace(/\s+/gu, ' ').normalize()
const nameKey = (name: string) => cleanName(name).normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase()
const invalidName = (name: string) => {
  if (!/[^\s\p{Cf}]/u.test(name)) return 'Enter a profile name.'
  if (/[\p{Cc}\p{Bidi_Control}]/u.test(name)) return 'Remove control characters from the name.'
  if (name.length > MAX_PLAYER_PROFILE_NAME_LENGTH) return `Use up to ${MAX_PLAYER_PROFILE_NAME_LENGTH} characters.`
}

/** Validate a new name or exclude the profile being renamed from the uniqueness check. */
export const playerProfileNameError = (draft: PlayerProfileDraft, name: string, exceptId?: string): string | undefined => {
  const error = invalidName(cleanName(name))
  if (error) return error
  const key = nameKey(name)
  if (draft.playerProfiles.items.some(item => item.id !== exceptId && nameKey(item.name) === key)) {
    return 'A profile with this name already exists.'
  }
}

/** Keep one Default, distinct valid names and IDs, and one active setup even after an invalid restore. */
export const coercePlayerProfiles = (value: unknown): PlayerProfileDraft['playerProfiles'] => {
  const stored = record(value) ? value : {}
  const original: PlayerProfile = { id: DEFAULT_PLAYER_PROFILE_ID, name: 'Default' }
  const items = [original]
  const ids = new Set([original.id])
  const names = new Map([[nameKey(original.name), 1]])
  if (Array.isArray(stored.items)) {
    for (const item of stored.items) {
      if (!record(item) || typeof item.id !== 'string') continue
      const { id } = item
      if (id === original.id) {
        original.snapshot ??= playerCustomization(item.snapshot)
        continue
      }
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || ids.has(id) || typeof item.name !== 'string') continue
      const base = cleanName(item.name)
      if (invalidName(base)) continue
      // Two offline devices can create the same name for different setups. Preserve both.
      const key = nameKey(base)
      let name = base
      let number = names.get(key) ?? 1
      while (names.has(nameKey(name))) {
        const suffix = ` (${++number})`
        name = base.slice(0, MAX_PLAYER_PROFILE_NAME_LENGTH - suffix.length).toWellFormed().trimEnd() + suffix
      }
      names.set(key, number)
      if (name !== base) names.set(nameKey(name), 1)
      ids.add(id)
      items.push({ id, name, snapshot: playerCustomization(item.snapshot) })
    }
  }
  const activeId = typeof stored.activeId === 'string' && ids.has(stored.activeId) ? stored.activeId : original.id
  if (activeId !== original.id) original.snapshot ??= playerCustomization()
  for (const item of items) {
    if (item.id === activeId) delete item.snapshot
  }
  return { activeId, items }
}

/** Start a detached edit or prepare a single, scoped updateSettings patch for Save. */
export const playerProfileDraft = (settings?: Partial<Record<keyof PlayerProfileDraft, unknown>>): PlayerProfileDraft => ({
  ...playerCustomization(settings),
  playerProfiles: coercePlayerProfiles(settings?.playerProfiles),
})

// A full Settings object also satisfies PlayerProfileDraft. Never echo its other fields into a Save patch.
const draftKeys = new Set(Object.keys(playerProfileDraft()))
const unchanged = (draft: PlayerProfileDraft) =>
  Object.keys(draft).every(key => draftKeys.has(key)) ? draft : playerProfileDraft(draft)

/** Activate a copy of the current setup while keeping the source profile intact. */
export const createPlayerProfile = (draft: PlayerProfileDraft, name: string): PlayerProfileDraft => {
  if (playerProfileNameError(draft, name)) return unchanged(draft)
  const next = playerProfileDraft(draft)
  const { playerProfiles } = next
  const current = playerProfiles.items.find(item => item.id === playerProfiles.activeId)!
  current.snapshot = playerCustomization(next)
  playerProfiles.activeId = crypto.randomUUID()
  playerProfiles.items.push({ id: playerProfiles.activeId, name: cleanName(name) })
  return next
}

/** Save the previous setup, including pending edits, and load the selected one in the same draft. */
export const switchPlayerProfile = (draft: PlayerProfileDraft, id: string): PlayerProfileDraft => {
  const { playerProfiles, ...current } = playerProfileDraft(draft)
  const target = playerProfiles.items.find(item => item.id === id)
  if (!target?.snapshot) return unchanged(draft)
  const previous = playerProfiles.items.find(item => item.id === playerProfiles.activeId)!
  previous.snapshot = current
  const next = target.snapshot
  delete target.snapshot
  playerProfiles.activeId = id
  return { ...next, playerProfiles }
}

/** Rename a user profile without changing its identity or the active setup. */
export const renamePlayerProfile = (draft: PlayerProfileDraft, id: string, name: string): PlayerProfileDraft => {
  if (id === DEFAULT_PLAYER_PROFILE_ID || playerProfileNameError(draft, name, id)) return unchanged(draft)
  const next = playerProfileDraft(draft)
  const target = next.playerProfiles.items.find(item => item.id === id)
  if (!target) return unchanged(draft)
  target.name = cleanName(name)
  return next
}

/** Deleting the active profile switches back to Default. Default itself is permanent. */
export const deletePlayerProfile = (draft: PlayerProfileDraft, id: string): PlayerProfileDraft => {
  if (id === DEFAULT_PLAYER_PROFILE_ID || !draft.playerProfiles.items.some(item => item.id === id)) return unchanged(draft)
  const next = draft.playerProfiles.activeId === id
    ? switchPlayerProfile(draft, DEFAULT_PLAYER_PROFILE_ID)
    : playerProfileDraft(draft)
  return { ...next, playerProfiles: { ...next.playerProfiles, items: next.playerProfiles.items.filter(item => item.id !== id) } }
}

/** Restore factory choices only for the profile being edited. */
export const resetPlayerProfile = (draft: PlayerProfileDraft): PlayerProfileDraft =>
  playerProfileDraft({ playerProfiles: draft.playerProfiles })
