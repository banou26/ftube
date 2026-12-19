import { describe, expect, it } from 'vite-plus/test'

import { coerceMaxRate, integerRatesFor, MAX_RATE, MAX_RATE_OPTIONS, RATE_CHIPS, rateChipsFor, rateDetail, snapSliderRate, stepRate, toRate } from '../../../src/player/rates'

describe('the < and > speed keys', () => {
  it('step 0.25 from the speed, as youtube.com does from one the chips do not offer', () => {
    expect(stepRate(1, 1)).toBe(1.25)
    expect(stepRate(1.25, -1)).toBe(1)
    expect(stepRate(1.1, 1)).toBe(1.35)
    expect(stepRate(1.1, -1)).toBe(0.85)
    expect(stepRate(2, 1)).toBe(2.25)
  })

  it('hold at 0.25 and 3', () => {
    expect(MAX_RATE).toBe(3)
    expect(RATE_CHIPS).toContain(3)
    expect(stepRate(3, 1)).toBe(3)
    expect(stepRate(2.9, 1)).toBe(3)
    expect(stepRate(0.25, -1)).toBe(0.25)
    expect(stepRate(0.4, -1)).toBe(0.25)
  })
})

describe('a speed', () => {
  it('is held to the slider\'s steps of 0.05, so a sum of steps reads as typed', () => {
    expect(toRate(1.1 + 0.05)).toBe(1.15)
    expect(toRate(1.12)).toBe(1.1)
    expect(toRate(3.2)).toBe(3)
  })

  it('reads as youtube.com\'s Settings row does', () => {
    expect(rateDetail(1)).toBe('Normal')
    expect(rateDetail(toRate(1.1 + 0.05))).toBe('1.15')
    expect(rateDetail(2)).toBe('2')
    expect(rateDetail(3)).toBe('3')
  })

  it('enforces custom maxPlaybackRate presets across toRate, stepRate, and quick-select chips', () => {
    expect(MAX_RATE_OPTIONS).toEqual([1.5, 2, 2.5, 3])
    expect(coerceMaxRate(2)).toBe(2)
    expect(coerceMaxRate(1.5)).toBe(1.5)
    expect(coerceMaxRate(4)).toBe(3)
    expect(coerceMaxRate('2')).toBe(3)

    expect(toRate(2.8, 2)).toBe(2)
    expect(toRate(2.4, 2.5)).toBe(2.4)
    expect(stepRate(1.9, 1, 2)).toBe(2)
    expect(stepRate(1.4, 1, 1.5)).toBe(1.5)
    expect(rateChipsFor(3)).toEqual([1, 1.25, 1.5, 2, 3])
    expect(rateChipsFor(2)).toEqual([1, 1.25, 1.5, 2])
    expect(rateChipsFor(1.5)).toEqual([1, 1.25, 1.5])
  })

  it('lists integer marker rates inside the active range', () => {
    expect(integerRatesFor(3)).toEqual([1, 2, 3])
    expect(integerRatesFor(2.5)).toEqual([1, 2])
    expect(integerRatesFor(2)).toEqual([1, 2])
    expect(integerRatesFor(1.5)).toEqual([1])
    expect(integerRatesFor(Number.NaN)).toEqual([1, 2, 3])
    expect(integerRatesFor(4)).toEqual([1, 2, 3])
  })

  it('auto-snaps slider pointer rates within 0.05 of an integer within maxRate', () => {
    expect(snapSliderRate(0.95, 3)).toBe(1)
    expect(snapSliderRate(1.05, 3)).toBe(1)
    expect(snapSliderRate(0.9, 3)).toBe(0.9)
    expect(snapSliderRate(1.1, 3)).toBe(1.1)

    expect(snapSliderRate(1.95, 3)).toBe(2)
    expect(snapSliderRate(2.05, 3)).toBe(2)
    expect(snapSliderRate(1.9, 3)).toBe(1.9)
    expect(snapSliderRate(2.1, 3)).toBe(2.1)

    expect(snapSliderRate(2.95, 3)).toBe(3)
    expect(snapSliderRate(2.9, 3)).toBe(2.9)

    expect(snapSliderRate(1.5, 1.5)).toBe(1.5)
    expect(snapSliderRate(2.5, 2.5)).toBe(2.5)
    expect(snapSliderRate(1.95, 2)).toBe(2)
    expect(snapSliderRate(2.05, 2)).toBe(2)

    expect(snapSliderRate(0.25, 3)).toBe(0.25)
    expect(snapSliderRate(0.5, 3)).toBe(0.5)
    expect(snapSliderRate(0.85, 3)).toBe(0.85)
  })
})
