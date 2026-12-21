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

/** Replays on the list `target` the entries added, removed and changed from `base` to `current`, each known by its `idOf`. */
export const mergeList = <T>(target: readonly T[], base: readonly T[], current: readonly T[], idOf: (entry: T) => string): T[] => {
  // unchanged elsewhere, so the order chosen here counts too
  if (same(target, base)) return [...current]
  const [there, before, now] = [target, base, current]
    .map(list => new Map(list.map(entry => [idOf(entry), entry]))) as [Map<string, T>, Map<string, T>, Map<string, T>]
  return [
    ...target.filter(entry => now.has(idOf(entry)) || !before.has(idOf(entry))).map((entry) => {
      const id = idOf(entry)
      return now.has(id) && before.has(id) && !same(before.get(id), now.get(id)) ? now.get(id)! : entry
    }),
    ...current.filter(entry => !before.has(idOf(entry)) && !there.has(idOf(entry))),
  ]
}

/**
 * `next` as the JSON to store in place of `raw`, with the options in `raw` that this build does not know: a tab running
 * a newer build saved them. `read` is how this build reads `raw`.
 */
export const keepUnknown = <T extends object>(raw: string | null | undefined, read: (raw: string) => T, next: T): string => {
  try {
    const stored: unknown = JSON.parse(raw ?? '')
    if (raw && record(stored)) return JSON.stringify({ ...next, ...merge(stored, read(raw), next) as object })
  } catch {
    // nothing readable to keep
  }
  return JSON.stringify(next)
}
