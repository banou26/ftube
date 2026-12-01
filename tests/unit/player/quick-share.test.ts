import { describe, expect, it } from 'vite-plus/test'

import { shareButtonTitle, shouldQuickShare } from '../../../src/player/quick-share'

describe('quick share helpers', () => {
  it('toggles between direct copy and Share dialog with Shift+click', () => {
    expect(shouldQuickShare(false, false)).toBe(false)
    expect(shouldQuickShare(false, true)).toBe(true)
    expect(shouldQuickShare(true, false)).toBe(true)
    expect(shouldQuickShare(true, true)).toBe(false)
  })

  it('describes active quick share and copied states accurately', () => {
    expect(shareButtonTitle(false, false)).toBe('Share (Shift+click to copy link)')
    expect(shareButtonTitle(true, false)).toBe('Quick share (copy link; Shift+click for Share)')
    expect(shareButtonTitle(false, true)).toBe('Link copied')
    expect(shareButtonTitle(true, true)).toBe('Link copied')
  })
})
