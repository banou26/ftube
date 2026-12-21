/** Whether two values store as the same JSON. */
export const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Settings whose parts only mean something together, which change as one value. */
export const WHOLE: ReadonlySet<string> = new Set(['seekHandle', 'miniplayerPosition', 'captionPosition'])

/**
 * Replays on `target` just what changed from `base` to `current`, and keeps the rest of `target`, options neither side
 * knows included. A list, such as the ordered player controls, is one choice. An unset option is removed.
 */
export const merge = (target: unknown, base: unknown, current: unknown): unknown => {
  if (same(base, current)) return target
  if (!record(target) || !record(base) || !record(current)) return current
  const next = { ...target }
  for (const key of new Set([...Object.keys(base), ...Object.keys(current)])) {
    if (same(base[key], current[key])) continue
    if (!Object.hasOwn(current, key)) delete next[key]
    else next[key] = WHOLE.has(key) ? current[key] : merge(target[key], base[key], current[key])
  }
  return next
}

/** Adds what `value` lacks from `defaults`, in its groups of options too, and any group that cannot be read as one. */
export const fill = (value: unknown, defaults: unknown): unknown => {
  if (!record(defaults)) return value === undefined ? defaults : value
  if (!record(value)) return defaults
  const next = { ...value }
  for (const key of Object.keys(defaults)) next[key] = fill(value[key], defaults[key])
  return next
}
