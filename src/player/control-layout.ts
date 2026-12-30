import { FRAME_GEN_TARGET_FPS } from './frame-gen'

/** Ordered list of all customizable entries shown in the player settings popup menu. */
export const PLAYER_SETTINGS_MENU_ITEMS = [
  { id: 'stableVolume', label: 'Stable Volume' },
  { id: 'ambientMode', label: 'Ambient mode' },
  { id: 'frameGeneration', label: `Interpolate to ${FRAME_GEN_TARGET_FPS} fps` },
  { id: 'annotations', label: 'Annotations' },
  { id: 'stickyOnScroll', label: 'Sticky on scroll' },
  { id: 'timedComments', label: 'Timed comments' },
  { id: 'pip', label: 'Picture in picture' },
  { id: 'repeat', label: 'Repeat' },
  { id: 'subtitles', label: 'Subtitles' },
  { id: 'audioTrack', label: 'Audio track' },
  { id: 'audioChannel', label: 'Audio Channel' },
  { id: 'sleepTimer', label: 'Sleep timer' },
  { id: 'playbackSpeed', label: 'Playback speed' },
  { id: 'quality', label: 'Quality' },
] as const

export type PlayerSettingsMenuItemId = typeof PLAYER_SETTINGS_MENU_ITEMS[number]['id']

/** Identifier of a customizable control item in the main player bar. */
export type PlayerBarControlId =
  | Exclude<PlayerSettingsMenuItemId, 'playbackSpeed'>
  | 'profile'
  | 'editLayout'
  | 'play'
  | 'next'
  | 'volume'
  | 'time'
  | 'chapter'
  | 'autoplay'
  | 'identifySong'
  | 'captions'
  | 'settings'
  | 'miniplayer'
  | 'theater'
  | 'fullscreen'
  | 'back10'
  | 'forward10'
  | 'back15'
  | 'forward15'
  | 'speed'
  | 'spacer'
  | 'divider'
  | 'title'

/** Side of the main player control bar where a control is placed. */
export type PlayerBarSide = 'left' | 'center' | 'right'

/** Persisted order and visibility of main player bar controls. */
export type PlayerBarLayout = {
  left: PlayerBarControlId[]
  center?: PlayerBarControlId[]
  right: PlayerBarControlId[]
  hidden: PlayerBarControlId[]
}

/** Retain the original speed identifier in saved layouts. All other menu entries use their own keys. */
export const barControlForSetting = (id: PlayerSettingsMenuItemId): PlayerBarControlId =>
  id === 'playbackSpeed' ? 'speed' : id

const optionalSetting = (id: PlayerSettingsMenuItemId) => ({
  label: PLAYER_SETTINGS_MENU_ITEMS.find(item => item.id === id)!.label,
  defaultSide: 'right' as const,
  optional: true,
})

/** Optional controls can be absent from saved layouts. Their default side is used when adding without a drop target. */
export const PLAYER_BAR_CONTROL_META: Record<PlayerBarControlId, { label: string, defaultSide: PlayerBarSide, optional?: boolean }> = {
  play: { label: 'Play / Pause', defaultSide: 'left' },
  next: { label: 'Next', defaultSide: 'left' },
  volume: { label: 'Volume', defaultSide: 'left' },
  time: { label: 'Time', defaultSide: 'left' },
  chapter: { label: 'Chapter', defaultSide: 'left' },
  autoplay: { label: 'Autoplay', defaultSide: 'right' },
  repeat: { label: 'Repeat', defaultSide: 'right' },
  identifySong: { label: 'Identify song', defaultSide: 'right', optional: true },
  captions: { label: 'Toggle captions', defaultSide: 'right' },
  quality: optionalSetting('quality'),
  settings: { label: 'Settings', defaultSide: 'right' },
  miniplayer: { label: 'Miniplayer', defaultSide: 'right' },
  pip: { label: 'Picture in picture', defaultSide: 'right' },
  theater: { label: 'Theater mode', defaultSide: 'right' },
  fullscreen: { label: 'Full screen', defaultSide: 'right' },
  back10: { label: 'Back 10 seconds', defaultSide: 'left', optional: true },
  forward10: { label: 'Forward 10 seconds', defaultSide: 'left', optional: true },
  back15: { label: 'Back 15 seconds', defaultSide: 'left', optional: true },
  forward15: { label: 'Forward 15 seconds', defaultSide: 'left', optional: true },
  speed: optionalSetting('playbackSpeed'),
  frameGeneration: optionalSetting('frameGeneration'),
  ambientMode: optionalSetting('ambientMode'),
  stableVolume: optionalSetting('stableVolume'),
  stickyOnScroll: optionalSetting('stickyOnScroll'),
  annotations: optionalSetting('annotations'),
  timedComments: optionalSetting('timedComments'),
  sleepTimer: optionalSetting('sleepTimer'),
  audioTrack: optionalSetting('audioTrack'),
  audioChannel: optionalSetting('audioChannel'),
  subtitles: optionalSetting('subtitles'),
  profile: { label: 'Player profile', defaultSide: 'right', optional: true },
  editLayout: { label: 'Edit layout', defaultSide: 'right', optional: true },
  spacer: { label: 'Spacer', defaultSide: 'left', optional: true },
  divider: { label: 'Divider', defaultSide: 'right', optional: true },
  title: { label: 'Video title', defaultSide: 'left', optional: true },
}

const ALL_CONTROL_IDS = Object.keys(PLAYER_BAR_CONTROL_META) as PlayerBarControlId[]
const CONTROL_ID_SET = new Set<string>(ALL_CONTROL_IDS)
const MENU_ITEM_IDS = PLAYER_SETTINGS_MENU_ITEMS.map(item => item.id)
const MENU_ITEM_ID_SET = new Set<string>(MENU_ITEM_IDS)

/** Initial bar, also used when resetting a saved layout. */
export const DEFAULT_PLAYER_BAR_LAYOUT: PlayerBarLayout = {
  left: ['play', 'next', 'volume', 'time', 'chapter'],
  right: ['autoplay', 'repeat', 'identifySong', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'],
  hidden: [],
}

/** Returns a fresh deep clone of `DEFAULT_PLAYER_BAR_LAYOUT` safe to store or pass to callers. */
export const cloneDefaultPlayerBarLayout = (): PlayerBarLayout => ({
  left: [...DEFAULT_PLAYER_BAR_LAYOUT.left],
  right: [...DEFAULT_PLAYER_BAR_LAYOUT.right],
  hidden: [...DEFAULT_PLAYER_BAR_LAYOUT.hidden],
})

const isControlId = (value: unknown): value is PlayerBarControlId =>
  typeof value === 'string' && CONTROL_ID_SET.has(value)

const isMenuItemId = (value: unknown): value is PlayerSettingsMenuItemId =>
  typeof value === 'string' && MENU_ITEM_ID_SET.has(value)

const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

const beforeIdentifySong = DEFAULT_PLAYER_BAR_LAYOUT.right.filter(id => id !== 'identifySong')
const beforeQuality = beforeIdentifySong.filter(id => id !== 'quality')

/** Keeps the first placement of each control and fills in missing standard controls on their default side. */
export const coercePlayerBarLayout = (value: unknown): PlayerBarLayout => {
  if (!value || typeof value !== 'object') return cloneDefaultPlayerBarLayout()
  const raw = value as Partial<Record<keyof PlayerBarLayout, unknown>>
  const seen = new Set<PlayerBarControlId>()
  const readGroup = (entries: unknown) => {
    const group: PlayerBarControlId[] = []
    if (!Array.isArray(entries)) return group
    for (const entry of entries) {
      if (!isControlId(entry) || seen.has(entry)) continue
      seen.add(entry)
      group.push(entry)
    }
    return group
  }
  const groups = { left: readGroup(raw.left), center: readGroup(raw.center), right: readGroup(raw.right) }
  for (const id of ALL_CONTROL_IDS) {
    const { optional, defaultSide } = PLAYER_BAR_CONTROL_META[id]
    if (!optional && !seen.has(id)) groups[defaultSide].push(id)
  }
  const hidden = Array.isArray(raw.hidden) ? [...new Set(raw.hidden.filter(isControlId))] : []
  const { left, center, right } = groups
  // Saving an unrelated preference also stored the default toolbar. Upgrade that
  // exact layout without changing user placements or a deliberate hidden control.
  if (!center.length && !hidden.length && sameList(left, DEFAULT_PLAYER_BAR_LAYOUT.left)
    && (sameList(right, beforeIdentifySong) || sameList(right, beforeQuality))) {
    return cloneDefaultPlayerBarLayout()
  }
  return { left, ...(center.length ? { center } : {}), right, hidden }
}

/** Default hidden entries inside the player settings popup menu. */
export const DEFAULT_PLAYER_MENU_HIDDEN: readonly PlayerSettingsMenuItemId[] = ['annotations', 'timedComments', 'pip', 'repeat']

/** Returns a fresh mutable clone of `DEFAULT_PLAYER_MENU_HIDDEN`. */
export const cloneDefaultPlayerMenuHidden = (): PlayerSettingsMenuItemId[] => [...DEFAULT_PLAYER_MENU_HIDDEN]

const dedupeMenuItemIds = (value: unknown): PlayerSettingsMenuItemId[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<PlayerSettingsMenuItemId>()
  const next: PlayerSettingsMenuItemId[] = []
  for (const entry of value) {
    if (!isMenuItemId(entry) || seen.has(entry)) continue
    seen.add(entry)
    next.push(entry)
  }
  return next
}

const NEW_MENU_ITEMS: readonly PlayerSettingsMenuItemId[] = ['stickyOnScroll', 'audioChannel']
const PREVIOUS_MENU_ORDER = MENU_ITEM_IDS.filter(id => !NEW_MENU_ITEMS.includes(id))

/** A complete older, reordered preset keeps its chosen rows until the owner enables the new ones. */
export const coercePlayerMenuHidden = (value: unknown, storedOrder?: unknown): PlayerSettingsMenuItemId[] => {
  const hidden = Array.isArray(value) ? dedupeMenuItemIds(value) : cloneDefaultPlayerMenuHidden()
  if (!Array.isArray(storedOrder)) return hidden
  const previous = dedupeMenuItemIds(storedOrder)
  const legacy = previous.length === PREVIOUS_MENU_ORDER.length && PREVIOUS_MENU_ORDER.every(id => previous.includes(id))
  if (legacy && (!sameList(previous, PREVIOUS_MENU_ORDER) || previous.every(id => hidden.includes(id)))) {
    for (const id of NEW_MENU_ITEMS) if (!hidden.includes(id)) hidden.push(id)
  }
  return hidden
}

/** Default order of the player settings popup menu entries, the order of `PLAYER_SETTINGS_MENU_ITEMS`. */
export const DEFAULT_PLAYER_MENU_ORDER: readonly PlayerSettingsMenuItemId[] = MENU_ITEM_IDS

const PRIMARY: readonly PlayerSettingsMenuItemId[] = ['sleepTimer', 'subtitles', 'audioTrack', 'playbackSpeed', 'quality']
const MORE_FIRST: readonly PlayerSettingsMenuItemId[] = ['audioChannel', 'stickyOnScroll', 'annotations']

/**
 * Split the stock menu only. Compare the whole saved order before filtering for device or
 * video support, so a custom layout stays flat even when some of its rows are unavailable.
 */
export const playerMenuSections = (
  order: readonly PlayerSettingsMenuItemId[],
  visible: (id: PlayerSettingsMenuItemId) => boolean,
) => {
  const shown = order.filter(visible)
  if (!sameList(order, DEFAULT_PLAYER_MENU_ORDER)) return { primary: shown, more: [] }
  const primary = PRIMARY.filter(id => shown.includes(id))
  const more = [
    ...MORE_FIRST.filter(id => shown.includes(id)),
    ...shown.filter(id => !PRIMARY.includes(id) && !MORE_FIRST.includes(id)),
  ]
  return { primary, more }
}

/**
 * Normalizes a stored menu order into a fresh list holding every entry once: known ids keep their stored order, and
 * missing ones are appended in default order. A missing entry whose two neighbours in the default order stand side
 * by side in the stored order goes in between them instead: an entry added to the menu after a person's order was
 * saved then lands where a new person sees it, unless they moved things around it.
 */
export const coercePlayerMenuOrder = (value: unknown): PlayerSettingsMenuItemId[] => {
  const stored = dedupeMenuItemIds(value)
  const order = [...stored]
  MENU_ITEM_IDS.forEach((id, index) => {
    if (order.includes(id)) return
    const before = MENU_ITEM_IDS[index - 1]
    const after = MENU_ITEM_IDS[index + 1]
    const at = before === undefined ? -1 : stored.indexOf(before)
    if (at >= 0 && after !== undefined && stored[at + 1] === after) order.splice(order.indexOf(before!) + 1, 0, id)
    else order.push(id)
  })
  return order
}

/** Returns a new menu order with `id` at the final position `index`, clamped to the list. */
export const movePlayerMenuItem = (
  order: readonly PlayerSettingsMenuItemId[],
  id: PlayerSettingsMenuItemId,
  index: number,
): PlayerSettingsMenuItemId[] => {
  const next = coercePlayerMenuOrder(order).filter(entry => entry !== id)
  next.splice(Math.max(0, Math.min(next.length, index)), 0, id)
  return next
}

/** Returns the saved group, including hidden items. Palette items have no placement yet. */
export const playerBarSideOf = (layout: PlayerBarLayout, id: PlayerBarControlId): PlayerBarSide | undefined => {
  if (layout.left.includes(id)) return 'left'
  if (layout.center?.includes(id)) return 'center'
  if (layout.right.includes(id)) return 'right'
  return undefined
}

/** A control needs a placement as well as visibility to appear on the bar. */
export const isBarControlVisible = (layout: PlayerBarLayout, id: PlayerBarControlId) =>
  !layout.hidden.includes(id) && playerBarSideOf(layout, id) !== undefined

/** Returns a new layout with the given control's main-bar visibility toggled. */
export const toggleBarControlVisibility = (layout: PlayerBarLayout, id: PlayerBarControlId): PlayerBarLayout => {
  const coerced = coercePlayerBarLayout(layout)
  if (!playerBarSideOf(coerced, id)) return moveVisibleBarControlToSide(coerced, id, PLAYER_BAR_CONTROL_META[id].defaultSide)
  const hidden = coerced.hidden.includes(id)
    ? coerced.hidden.filter(entry => entry !== id)
    : [...coerced.hidden, id]
  return { ...coerced, hidden }
}

/** Moves a control one slot earlier (`-1`) or later (`1`) within its current bar side. */
export const moveBarControlByStep = (layout: PlayerBarLayout, id: PlayerBarControlId, delta: -1 | 1): PlayerBarLayout => {
  const coerced = coercePlayerBarLayout(layout)
  const side = playerBarSideOf(coerced, id)
  if (!side) return coerced
  const list = coerced[side]!
  const index = list.indexOf(id)
  if (index === -1) return coerced
  const nextIndex = index + delta
  if (nextIndex < 0 || nextIndex >= list.length) return coerced
  const [item] = list.splice(index, 1)
  list.splice(nextIndex, 0, item!)
  return {
    ...coerced,
    [side]: list,
  }
}

/**
 * Moves a visible control one visible slot earlier (`-1`) or later (`1`) within its current
 * bar side so hidden controls never consume steps while retaining their stored positions.
 */
export const moveVisibleBarControlByStep = (
  layout: PlayerBarLayout,
  id: PlayerBarControlId,
  delta: -1 | 1,
): PlayerBarLayout => {
  const coerced = coercePlayerBarLayout(layout)
  const hiddenSet = new Set(coerced.hidden)
  if (hiddenSet.has(id)) return coerced
  const side = playerBarSideOf(coerced, id)
  if (!side) return coerced
  const fullList = coerced[side]!
  const visible = fullList.filter(entry => !hiddenSet.has(entry))
  const visibleIndex = visible.indexOf(id)
  if (visibleIndex === -1) return coerced
  const neighborIndex = visibleIndex + delta
  if (neighborIndex < 0 || neighborIndex >= visible.length) return coerced
  const neighborId = visible[neighborIndex]!
  const without = fullList.filter(entry => entry !== id)
  const neighborPos = without.indexOf(neighborId)
  without.splice(delta < 0 ? neighborPos : neighborPos + 1, 0, id)
  return {
    ...coerced,
    [side]: without,
  }
}

// Drop positions refer to gaps in the original group, before lifting the dragged item out.
const placeControl = (
  layout: PlayerBarLayout,
  id: PlayerBarControlId,
  targetSide: PlayerBarSide,
  targetIndex: number | undefined,
  visibleOnly: boolean,
): PlayerBarLayout => {
  const coerced = coercePlayerBarLayout(layout)
  const groups = { left: coerced.left, center: coerced.center ?? [], right: coerced.right }
  const dest = groups[targetSide]
  const slots = visibleOnly ? dest.filter(entry => !coerced.hidden.includes(entry)) : dest
  const before = targetIndex === undefined ? undefined : slots[Math.max(0, targetIndex)]
  let insertAt = before === undefined ? dest.length : dest.indexOf(before)
  const source = playerBarSideOf(coerced, id)
  if (source) {
    const index = groups[source].indexOf(id)
    groups[source].splice(index, 1)
    if (source === targetSide && index < insertAt) insertAt -= 1
  }
  dest.splice(insertAt, 0, id)
  const { left, center, right } = groups
  const hidden = visibleOnly ? coerced.hidden.filter(entry => entry !== id) : coerced.hidden
  return { left, ...(center.length ? { center } : {}), right, hidden }
}

/** Moves a control between groups at the supplied gap, or appends it. Preserves its hidden state. */
export const moveBarControlToSide = (
  layout: PlayerBarLayout,
  id: PlayerBarControlId,
  targetSide: PlayerBarSide,
  targetIndex?: number,
): PlayerBarLayout => placeControl(layout, id, targetSide, targetIndex, false)

/** Places and reveals a control at a gap among visible controls, preserving other hidden placements. */
export const moveVisibleBarControlToSide = (
  layout: PlayerBarLayout,
  id: PlayerBarControlId,
  targetSide: PlayerBarSide,
  targetVisibleIndex?: number,
): PlayerBarLayout => placeControl(layout, id, targetSide, targetVisibleIndex, true)

/** Toggles visibility of a player settings menu item inside `hidden`, returning a new list. */
export const toggleSettingsMenuItem = (
  hidden: readonly PlayerSettingsMenuItemId[],
  id: PlayerSettingsMenuItemId,
): PlayerSettingsMenuItemId[] => {
  const coerced = coercePlayerMenuHidden(hidden)
  return coerced.includes(id)
    ? coerced.filter(entry => entry !== id)
    : [...coerced, id]
}

/** Returns true when `layout` matches `DEFAULT_PLAYER_BAR_LAYOUT` in both order and visibility. */
export const isPlayerBarLayoutDefault = (layout: PlayerBarLayout) =>
  sameList(layout.left, DEFAULT_PLAYER_BAR_LAYOUT.left)
  && !layout.center?.length
  && sameList(layout.right, DEFAULT_PLAYER_BAR_LAYOUT.right)
  && layout.hidden.length === 0

/** Returns true when the hidden player settings menu entries match `DEFAULT_PLAYER_MENU_HIDDEN`. */
export const isPlayerMenuHiddenDefault = (hidden: readonly PlayerSettingsMenuItemId[]) => {
  const normalized = dedupeMenuItemIds(hidden)
  return normalized.length === DEFAULT_PLAYER_MENU_HIDDEN.length
    && DEFAULT_PLAYER_MENU_HIDDEN.every(id => normalized.includes(id))
}
