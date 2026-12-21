import { describe, expect, it } from 'vite-plus/test'

import { parseStartSeconds, parseWatchStartSeconds } from '../../../src/components/format'

describe('YouTube watch start timestamp parsing', () => {
  it('accepts uppercase H/M/S units and falls back from t to start', () => {
    expect(parseStartSeconds('90')).toBe(90)
    expect(parseStartSeconds('90s')).toBe(90)
    expect(parseStartSeconds('90S')).toBe(90)
    expect(parseStartSeconds('1m30s')).toBe(90)
    expect(parseStartSeconds('1H2M3S')).toBe(3723)
    expect(parseStartSeconds('')).toBeUndefined()
    expect(parseStartSeconds('hms')).toBeUndefined()

    expect(parseWatchStartSeconds(new URLSearchParams('v=abc&t=12&start=30'))).toBe(12)
    expect(parseWatchStartSeconds(new URLSearchParams('v=abc&start=45'))).toBe(45)
    expect(parseWatchStartSeconds(new URLSearchParams('v=abc&start=1m15s'))).toBe(75)
    expect(parseWatchStartSeconds(new URLSearchParams('v=abc&t=bad&start=45'))).toBe(45)
    expect(parseWatchStartSeconds(new URLSearchParams('v=abc'))).toBeUndefined()
  })
})
