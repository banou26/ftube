import { describe, expect, it } from 'vite-plus/test'

import { DOUBLE_TAP_MS, DOUBLE_TAP_STEP, nextTap, SEEK_RUN_MS, tapSide, type TapRun } from '../../../src/player/double-tap-seek'

const taps = (list: { at: number, side: 'back' | 'forward', active?: boolean }[]) => {
  let run: TapRun | undefined
  return list.map((tap) => {
    const outcome = nextTap(run, { at: tap.at, side: tap.side, active: tap.active ?? false })
    run = outcome.run
    return outcome
  })
}

describe('double tap seek (APP-1379)', () => {
  it('splits the video into a back half and a forward half', () => {
    expect(tapSide(0, 400)).toBe('back')
    expect(tapSide(199, 400)).toBe('back')
    expect(tapSide(200, 400)).toBe('forward')
    expect(tapSide(399, 400)).toBe('forward')
  })

  it('leaves a lone tap alone and seeks one step on the second tap of a double tap', () => {
    const [first, second] = taps([{ at: 1000, side: 'forward' }, { at: 1200, side: 'forward' }])
    expect(first!.seek).toBeUndefined()
    expect(second!.seek).toEqual({ delta: DOUBLE_TAP_STEP, total: DOUBLE_TAP_STEP })

    const [, back] = taps([{ at: 1000, side: 'back' }, { at: 1200, side: 'back' }])
    expect(back!.seek).toEqual({ delta: -DOUBLE_TAP_STEP, total: DOUBLE_TAP_STEP })
  })

  it('adds a step for every further tap on the same half, the way repeated taps add up on youtube.com', () => {
    const outcomes = taps([
      { at: 0, side: 'forward' },
      { at: 200, side: 'forward' },
      { at: 600, side: 'forward' },
      { at: 1000, side: 'forward' },
    ])
    expect(outcomes.map(outcome => outcome.seek)).toEqual([
      undefined,
      { delta: 10, total: 10 },
      { delta: 10, total: 20 },
      { delta: 10, total: 30 },
    ])
  })

  it('needs both taps of a double tap on the same half and close enough together', () => {
    expect(taps([{ at: 0, side: 'back' }, { at: 200, side: 'forward' }])[1]!.seek).toBeUndefined()
    expect(taps([{ at: 0, side: 'forward' }, { at: DOUBLE_TAP_MS, side: 'forward' }])[1]!.seek).toBeUndefined()
    expect(taps([{ at: 0, side: 'forward' }, { at: DOUBLE_TAP_MS - 1, side: 'forward' }])[1]!.seek).toBeDefined()
  })

  it('ends a run after SEEK_RUN_MS without a tap, so the next tap is a lone tap again', () => {
    const outcomes = taps([
      { at: 0, side: 'forward' },
      { at: 200, side: 'forward' },
      { at: 200 + SEEK_RUN_MS, side: 'forward' },
      { at: 200 + SEEK_RUN_MS + 200, side: 'forward' },
    ])
    expect(outcomes.map(outcome => outcome.seek?.total)).toEqual([undefined, 10, undefined, 10])
  })

  it('turns a run around when a tap lands on the other half, counting again from one step', () => {
    const outcomes = taps([
      { at: 0, side: 'forward' },
      { at: 200, side: 'forward' },
      { at: 400, side: 'forward' },
      { at: 600, side: 'back' },
      { at: 800, side: 'back' },
    ])
    expect(outcomes.map(outcome => outcome.seek)).toEqual([
      undefined,
      { delta: 10, total: 10 },
      { delta: 10, total: 20 },
      { delta: -10, total: 10 },
      { delta: -10, total: 20 },
    ])
  })

  it('remembers whether the controls showed before the first tap of the run', () => {
    const outcomes = taps([
      { at: 0, side: 'forward', active: false },
      { at: 200, side: 'forward', active: true },
      { at: 400, side: 'forward', active: true },
    ])
    expect(outcomes.map(outcome => outcome.run.activeBefore)).toEqual([false, false, false])
    expect(taps([{ at: 0, side: 'back', active: true }])[0]!.run.activeBefore).toBe(true)
  })

  it('treats a clock that went back as a lone tap', () => {
    expect(taps([{ at: 1000, side: 'forward' }, { at: 900, side: 'forward' }])[1]!.seek).toBeUndefined()
  })
})
