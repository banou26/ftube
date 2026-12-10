import { describe, expect, it } from 'vite-plus/test'

import {
  clampRepeatStart,
  coerceRepeatBarAction,
  DEFAULT_REPEAT_BAR_ACTION,
  nextRepeatOnPrimaryClick,
  parseRepeatStartInput,
  repeatButtonTitle,
  repeatRestartTarget,
  repeatStateForStart,
  repeatSummaryLabel,
  shouldPreemptCustomRepeatEnd,
} from '../../../src/player/repeat'

describe('player repeat helpers', () => {
  it('coerces bar click behavior settings with toggle default', () => {
    expect(coerceRepeatBarAction(undefined)).toBe(DEFAULT_REPEAT_BAR_ACTION)
    expect(coerceRepeatBarAction('bogus')).toBe('toggle')
    expect(coerceRepeatBarAction('toggle')).toBe('toggle')
    expect(coerceRepeatBarAction('custom-current')).toBe('custom-current')
    expect(coerceRepeatBarAction('menu')).toBe('menu')
  })

  it('clamps repeat start timestamps inside playable video bounds', () => {
    expect(clampRepeatStart(-5, 120)).toBe(0)
    expect(clampRepeatStart(Number.NaN, 120)).toBe(0)
    expect(clampRepeatStart(42)).toBe(42)
    expect(clampRepeatStart(42, 120)).toBe(42)
    expect(clampRepeatStart(150, 120)).toBe(119.5)
    expect(clampRepeatStart(1, 0.8)).toBeCloseTo(0.6, 5)
  })

  it('parses valid timestamp strings and rejects invalid or at/past-duration values', () => {
    expect(parseRepeatStartInput('0', 120)).toEqual({ ok: true, seconds: 0 })
    expect(parseRepeatStartInput('0:00', 0.5)).toEqual({ ok: true, seconds: 0 })
    expect(parseRepeatStartInput('1:15', 120)).toEqual({ ok: true, seconds: 75 })
    expect(parseRepeatStartInput('1m30s', 120)).toEqual({ ok: true, seconds: 90 })
    expect(parseRepeatStartInput('119.8', 120)).toEqual({ ok: true, seconds: 119.5 })

    expect(parseRepeatStartInput('nope', 120).ok).toBe(false)
    expect(parseRepeatStartInput('-10', 120).ok).toBe(false)
    const past = parseRepeatStartInput('2:00', 120)
    expect(past).toEqual({ ok: false, error: 'Enter a time before 2:00.' })
  })

  it('builds normalized states and restart targets', () => {
    expect(repeatStateForStart(0, 120)).toEqual({ mode: 'simple' })
    expect(repeatStateForStart(35, 120)).toEqual({ mode: 'custom', startAt: 35 })

    expect(repeatRestartTarget({ mode: 'off' }, 120)).toBeUndefined()
    expect(repeatRestartTarget({ mode: 'simple' }, 120)).toBe(0)
    expect(repeatRestartTarget({ mode: 'custom', startAt: 45 }, 120)).toBe(45)
    expect(repeatRestartTarget({ mode: 'custom', startAt: 45 }, 20)).toBe(19.5)
  })

  it('computes primary button transitions per customized click behavior', () => {
    expect(nextRepeatOnPrimaryClick({ mode: 'off' }, 'toggle', 34.8, 120)).toEqual({ mode: 'simple' })
    expect(nextRepeatOnPrimaryClick({ mode: 'simple' }, 'toggle', 34.8, 120)).toEqual({ mode: 'off' })
    expect(nextRepeatOnPrimaryClick({ mode: 'custom', startAt: 15 }, 'toggle', 34.8, 120)).toEqual({ mode: 'off' })

    expect(nextRepeatOnPrimaryClick({ mode: 'off' }, 'custom-current', 0.4, 120)).toEqual({ mode: 'simple' })
    expect(nextRepeatOnPrimaryClick({ mode: 'off' }, 'custom-current', 42.9, 120)).toEqual({ mode: 'custom', startAt: 42 })
    expect(nextRepeatOnPrimaryClick({ mode: 'custom', startAt: 42 }, 'custom-current', 42.9, 120)).toEqual({ mode: 'off' })

    expect(nextRepeatOnPrimaryClick({ mode: 'off' }, 'menu', 12, 120)).toBe('open-menu')
    expect(nextRepeatOnPrimaryClick({ mode: 'simple' }, 'menu', 12, 120)).toBe('open-menu')
    expect(nextRepeatOnPrimaryClick({ mode: 'custom', startAt: 10 }, 'menu', 12, 120)).toBe('open-menu')
  })

  it('preempts custom repeat near EOF without intercepting simple mode, mid-video, or invalid bounds', () => {
    expect(shouldPreemptCustomRepeatEnd(179.5, 180, 45)).toBe(false)
    expect(shouldPreemptCustomRepeatEnd(179.75, 180, 45)).toBe(true)
    expect(shouldPreemptCustomRepeatEnd(179.9, 180, 179.5)).toBe(true)
    expect(shouldPreemptCustomRepeatEnd(179.5, 180, 179.5)).toBe(false)
    expect(shouldPreemptCustomRepeatEnd(0.76, 0.8, 0.6)).toBe(true)
    expect(shouldPreemptCustomRepeatEnd(179.9, 180, 0)).toBe(false)
    expect(shouldPreemptCustomRepeatEnd(Number.NaN, 180, 45)).toBe(false)
    expect(shouldPreemptCustomRepeatEnd(179.9, 0, 45)).toBe(false)
  })

  it('formats menu summary labels and concise primary button tooltips', () => {
    expect(repeatSummaryLabel({ mode: 'off' })).toBe('Off')
    expect(repeatSummaryLabel({ mode: 'simple' })).toBe('On')
    expect(repeatSummaryLabel({ mode: 'custom', startAt: 75 })).toBe('1:15')

    expect(repeatButtonTitle({ mode: 'off' }, 'toggle')).toBe('Repeat')
    expect(repeatButtonTitle({ mode: 'off' }, 'custom-current')).toBe('Repeat from current time')
    expect(repeatButtonTitle({ mode: 'simple' }, 'toggle')).toBe('Repeat: On')
    expect(repeatButtonTitle({ mode: 'custom', startAt: 75 }, 'toggle')).toBe('Repeat from 1:15')

    expect(repeatButtonTitle({ mode: 'off' }, 'menu')).toBe('Repeat options')
    expect(repeatButtonTitle({ mode: 'simple' }, 'menu')).toBe('Repeat: On')
    expect(repeatButtonTitle({ mode: 'custom', startAt: 75 }, 'menu')).toBe('Repeat from 1:15')
  })
})
