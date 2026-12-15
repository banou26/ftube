import { describe, expect, it } from 'vite-plus/test'

import { creatorPlacement } from '../../../src/components/creator-placement'

describe('creator preview placement', () => {
  const card = { width: 340, height: 260 }
  const desktop = { width: 1280, height: 800, inset: 56 }

  it('uses the right of a subscription row and the left of a right-rail byline', () => {
    expect(creatorPlacement({ left: 12, right: 224, top: 100, bottom: 140 }, card, desktop))
      .toEqual({ left: 236, top: 88 })
    expect(creatorPlacement({ left: 980, right: 1240, top: 740, bottom: 780 }, card, desktop))
      .toEqual({ left: 628, top: 532 })
  })

  it('keeps the toolbar inset and edge clear when the panel nearly fills the viewport', () => {
    expect(creatorPlacement({ left: 30, right: 220, top: 60, bottom: 100 }, { width: 304, height: 268 },
      { width: 320, height: 340, inset: 56 })).toEqual({ left: 8, top: 64 })
  })

  it('chooses above or below on phones without covering the active link when space allows', () => {
    const phone = { width: 390, height: 844, inset: 0 }
    expect(creatorPlacement({ left: 100, right: 360, top: 85, bottom: 115 }, card, phone))
      .toEqual({ left: 42, top: 127 })
    expect(creatorPlacement({ left: 4, right: 300, top: 750, bottom: 780 }, card, phone))
      .toEqual({ left: 8, top: 478 })
  })
})
