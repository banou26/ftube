/** Whether two values store as the same JSON. */
export const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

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
    else next[key] = merge(target[key], base[key], current[key])
  }
  return next
}
