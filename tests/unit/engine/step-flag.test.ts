import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { FTUBE_HOSTNAMES } from '../../../src/origins'
import { innertubeAnswers, stepEnabled } from '../../../src/engine/step-flag'

const storage = (values: Record<string, string>) => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => values[key] ?? null })
}

describe('the migration step flags', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the direct lane on unless the flag is 0', () => {
    storage({})
    expect(stepEnabled('direct')).toBe(true)
    storage({ 'yt-client:step:direct': '1' })
    expect(stepEnabled('direct')).toBe(true)
    storage({ 'yt-client:step:direct': 'false' })
    expect(stepEnabled('direct')).toBe(true)
    storage({ 'yt-client:step:direct': '0' })
    expect(stepEnabled('direct')).toBe(false)
  })

  // each name asked of www.youtube.com on 2026-12-25: 200 with this site as Access-Control-Allow-Origin, or 403 with none
  it('knows the sites that InnerTube answers', () => {
    expect([...FTUBE_HOSTNAMES].map(name => [name, innertubeAnswers(name)])).toEqual([['ftube.fkn.app', false], ['youtube.fkn.app', true]])
    expect(innertubeAnswers('17w6qu6cmzioxe4rcja53gvopyfy4673ti3ljucedts57kumfzzoq.sdbx.app')).toBe(false)
    expect(innertubeAnswers('localhost')).toBe(false)
  })

  it('leaves each step on when storage cannot be read', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new DOMException('denied', 'SecurityError') } })
    expect(stepEnabled('direct')).toBe(true)
  })
})
