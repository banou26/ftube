/** Slider playback speed range: 0.25 to 3 in steps of 0.05. */
export const MIN_RATE = 0.25
export const MAX_RATE = 3
export const RATE_STEP = 0.05

/** Allowed upper bounds for user-configurable maximum playback speed. */
export const MAX_RATE_OPTIONS = [1.5, 2, 2.5, 3] as const

/** Quick-select speed chips under the slider. */
export const RATE_CHIPS = [1, 1.25, 1.5, 2, 3]

/** Normalizes a stored or provided maximum speed cap to an allowed preset, defaulting to 3x. */
export const coerceMaxRate = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MAX_RATE
  return MAX_RATE_OPTIONS.includes(value as (typeof MAX_RATE_OPTIONS)[number]) ? value : MAX_RATE
}

/** Quick-select chips allowed under `maxRate`. */
export const rateChipsFor = (maxRate: number = MAX_RATE): readonly number[] => {
  const limit = coerceMaxRate(maxRate)
  return RATE_CHIPS.filter((chip) => chip <= limit)
}

/** `rate` held to the slider's range and its steps of a twentieth, so a sum such as 1.1 + 0.05 is stored as 1.15. */
export const toRate = (rate: number, maxRate: number = MAX_RATE) =>
  Math.min(coerceMaxRate(maxRate), Math.max(MIN_RATE, Math.round(rate * 20) / 20))

/** Integer playback rates shown as marker ticks on the speed slider for `maxRate`. */
export const integerRatesFor = (maxRate: number = MAX_RATE): readonly number[] => {
  const first = Math.ceil(MIN_RATE)
  const last = Math.floor(coerceMaxRate(maxRate))
  const marks: number[] = []
  for (let rate = first; rate <= last; rate++) marks.push(rate)
  return marks
}

/** Snaps pointer slider input within one step (0.05) of an integer inside `[MIN_RATE, maxRate]`. */
export const snapSliderRate = (rate: number, maxRate: number = MAX_RATE): number => {
  const limit = coerceMaxRate(maxRate)
  const clamped = toRate(rate, limit)
  const steps = Math.round(clamped * 20)
  const nearestInt = Math.round(steps / 20)
  if (nearestInt >= Math.ceil(MIN_RATE) && nearestInt <= limit && Math.abs(steps - nearestInt * 20) <= 1) {
    return nearestInt
  }
  return clamped
}

/** The < and > keys: 0.25 faster (`step` 1) or slower (-1) than `rate`, held at the ends, so 1.1 goes to 1.35. */
export const stepRate = (rate: number, step: 1 | -1, maxRate: number = MAX_RATE) =>
  toRate(rate + step * 0.25, maxRate)

/** A speed as the Settings menu row reads it on youtube.com: Normal, else the bare number, such as 1.1. */
export const rateDetail = (rate: number) => (rate === 1 ? 'Normal' : String(rate))
