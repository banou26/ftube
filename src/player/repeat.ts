import { formatClipTime, parseClipSeconds } from './clips'

/** Active repeat configuration for standard player playback. */
export type RepeatState =
  | { mode: 'off' }
  | { mode: 'simple' }
  | { mode: 'custom', startAt: number }

/** Behavior triggered when clicking the main Repeat button on the player bar while inactive. */
export type RepeatBarAction = 'toggle' | 'custom-current' | 'menu'

/** Result of parsing a user-entered repeat timestamp string. */
export type RepeatStartParseResult =
  | { ok: true, seconds: number }
  | { ok: false, error: string }

/** Default action when clicking the primary Repeat bar button while repeat is off. */
export const DEFAULT_REPEAT_BAR_ACTION: RepeatBarAction = 'toggle'

/** Selectable click behaviors for the primary Repeat bar button in Player settings. */
export const REPEAT_BAR_ACTION_OPTIONS: readonly { value: RepeatBarAction, label: string }[] = [
  { value: 'toggle', label: 'Simple repeat' },
  { value: 'custom-current', label: 'Repeat from current time' },
  { value: 'menu', label: 'Choose mode' },
]

const CUSTOM_REPEAT_PREEMPT_SECONDS = 0.25

/** Normalizes untrusted or stored bar-action settings into a valid `RepeatBarAction`. */
export const coerceRepeatBarAction = (value: unknown): RepeatBarAction =>
  value === 'custom-current' || value === 'menu' || value === 'toggle'
    ? value
    : DEFAULT_REPEAT_BAR_ACTION

/** Clamps a repeat start timestamp inside `[0, duration)` so restarting always leaves a playable tail. */
export const clampRepeatStart = (seconds: number, duration?: number): number => {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  if (duration === undefined || !Number.isFinite(duration) || duration <= 0) return seconds
  const margin = duration > 1 ? 0.5 : Math.max(0, duration * 0.25)
  const maxStart = Math.max(0, duration - margin)
  return Math.min(seconds, maxStart)
}

/** Parses timestamps like `30`, `1:15`, or `1m30s` and validates them against optional video duration. */
export const parseRepeatStartInput = (raw: string, duration?: number): RepeatStartParseResult => {
  const parsed = parseClipSeconds(raw)
  if (parsed === undefined) {
    return { ok: false, error: 'Enter a valid timestamp such as 0:30 or 1:15.' }
  }
  if (parsed > 0 && duration !== undefined && Number.isFinite(duration) && duration > 0 && parsed >= duration) {
    return { ok: false, error: `Enter a time before ${formatClipTime(duration)}.` }
  }
  return { ok: true, seconds: clampRepeatStart(parsed, duration) }
}

/** Converts a non-negative start timestamp into `'simple'` (at 0) or `'custom'` repeat state. */
export const repeatStateForStart = (seconds: number, duration?: number): RepeatState => {
  const clamped = clampRepeatStart(seconds, duration)
  return clamped > 0 ? { mode: 'custom', startAt: clamped } : { mode: 'simple' }
}

/** Computes the next repeat state (or `'open-menu'`) for a primary Repeat button click. */
export const nextRepeatOnPrimaryClick = (
  current: RepeatState,
  action: RepeatBarAction,
  currentTime: number,
  duration?: number,
): RepeatState | 'open-menu' => {
  if (action === 'menu') return 'open-menu'
  if (current.mode !== 'off') return { mode: 'off' }
  if (action === 'custom-current') {
    const floored = Number.isFinite(currentTime) ? Math.floor(Math.max(0, currentTime)) : 0
    return repeatStateForStart(floored, duration)
  }
  return { mode: 'simple' }
}

/** Returns the target playback time (in seconds) when a repeating video reaches its end, or undefined when off. */
export const repeatRestartTarget = (repeat: RepeatState, duration?: number): number | undefined => {
  if (repeat.mode === 'off') return undefined
  if (repeat.mode === 'simple') return 0
  return clampRepeatStart(repeat.startAt, duration)
}

/** Returns whether custom repeat playback should jump back to `target` just before `ended` fires. */
export const shouldPreemptCustomRepeatEnd = (
  currentTime: number,
  duration: number,
  target: number,
): boolean => {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return false
  if (!Number.isFinite(target) || target <= 0 || target >= duration) return false
  const lead = Math.min(CUSTOM_REPEAT_PREEMPT_SECONDS, duration * 0.25)
  const threshold = Math.max(target + 0.05, duration - lead)
  return currentTime >= threshold
}

/** Returns compact status copy for the Repeat row in Player settings (`Off`, `On`, or start timestamp). */
export const repeatSummaryLabel = (repeat: RepeatState): string => {
  if (repeat.mode === 'off') return 'Off'
  if (repeat.mode === 'simple') return 'On'
  return formatClipTime(repeat.startAt)
}

/** Returns tooltip/title copy describing the primary Repeat bar button action. */
export const repeatButtonTitle = (repeat: RepeatState, action: RepeatBarAction): string => {
  if (repeat.mode === 'simple') return 'Repeat: On'
  if (repeat.mode === 'custom') return `Repeat from ${formatClipTime(repeat.startAt)}`
  if (action === 'menu') return 'Repeat options'
  if (action === 'custom-current') return 'Repeat from current time'
  return 'Repeat'
}
