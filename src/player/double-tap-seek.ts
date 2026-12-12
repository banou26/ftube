/** Seconds one double tap moves, as youtube.com's touch player does by default. */
export const DOUBLE_TAP_STEP = 10

/** Longest gap between the two taps of a double tap. */
export const DOUBLE_TAP_MS = 350

/** Longest gap after a seeking tap during which one more tap seeks again. */
export const SEEK_RUN_MS = 700

export type TapSide = 'back' | 'forward'

/**
 * The taps so far: when the last one landed, on which half of the video, how
 * many steps the run has sought on that half (0 for a lone tap), and whether
 * the controls showed before its first tap.
 */
export type TapRun = { at: number, side: TapSide, steps: number, activeBefore: boolean }

export type TapOutcome = {
  run: TapRun
  /** Set when this tap seeks: the seconds to move now, and the total of the run on this side. */
  seek?: { delta: number, total: number }
}

/** The left half of the video seeks back and the right half forward. */
export const tapSide = (x: number, width: number): TapSide => x < width / 2 ? 'back' : 'forward'

/**
 * youtube.com's double tap on touch: a second tap on the same half within
 * DOUBLE_TAP_MS seeks DOUBLE_TAP_STEP seconds toward that half, and each
 * further tap within SEEK_RUN_MS of the last seeks one more step. A tap on the
 * other half during a run turns it around and starts its count again. Any
 * other tap is a lone tap that starts a new run.
 */
export const nextTap = (run: TapRun | undefined, tap: { at: number, side: TapSide, active: boolean }): TapOutcome => {
  if (run) {
    const gap = tap.at - run.at
    const seeking = run.steps > 0 ? gap >= 0 && gap < SEEK_RUN_MS : gap >= 0 && gap < DOUBLE_TAP_MS && tap.side === run.side
    if (seeking) {
      const steps = tap.side === run.side ? run.steps + 1 : 1
      const sign = tap.side === 'back' ? -1 : 1
      return {
        run: { at: tap.at, side: tap.side, steps, activeBefore: run.activeBefore },
        seek: { delta: sign * DOUBLE_TAP_STEP, total: steps * DOUBLE_TAP_STEP },
      }
    }
  }
  return { run: { at: tap.at, side: tap.side, steps: 0, activeBefore: tap.active } }
}
