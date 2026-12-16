import { describe, expect, it } from 'vite-plus/test'

import { coerceActionLayout, FULLSCREEN_ACTIONS, moveAction, toggleActionRow, visibleActions } from '../../../src/player/action-layout'
import { createPlayerProfile, playerProfileDraft, resetPlayerProfile, switchPlayerProfile } from '../../../src/player/control-profiles'

describe('fullscreen action preferences', () => {
  it('keeps the original buttons and visibility for profiles saved before the editor', () => {
    const old = playerProfileDraft({ showFullscreenActions: false })
    expect(old.fullscreenActionLayout).toEqual({ order: FULLSCREEN_ACTIONS, hidden: [] })
    expect(old.showFullscreenActions).toBe(false)
    const partial = coerceActionLayout({
      order: ['share', 'like', 'share', null, 'future', 3],
      hidden: ['like', 'like', {}, 'unrecognized'],
    })
    expect(visibleActions(partial)).toEqual(['share', 'dislike', 'suggestions', 'comments', 'save'])
    expect(partial.hidden).toEqual(['like'])
    expect(coerceActionLayout({ hidden: 3, order: 'like' })).toEqual(old.fullscreenActionLayout)
  })

  it('moves only visible actions and restores hidden buttons to their slots', () => {
    const layout = coerceActionLayout({ hidden: ['dislike', 'comments'] })
    const next = moveAction(layout, 'save', 0)
    expect(visibleActions(next)).toEqual(['save', 'like', 'suggestions', 'share'])
    expect(next.order).toEqual(['save', 'dislike', 'like', 'comments', 'suggestions', 'share'])
    expect(moveAction(next, 'save', 3)).toEqual(layout)
    expect(moveAction(layout, 'comments', 2)).toBe(layout)
    expect(moveAction(layout, 'save', -1)).toBe(layout)
    expect(moveAction(layout, 'save', 4)).toBe(layout)
    expect(layout.order).toEqual(FULLSCREEN_ACTIONS)
  })

  it('keeps per-button choices while disabled and can recover from hiding everything', () => {
    const layout = coerceActionLayout({ hidden: ['save'] })
    expect(toggleActionRow(layout, true)).toEqual({ showFullscreenActions: false, fullscreenActionLayout: layout })
    expect(toggleActionRow(layout, false)).toEqual({ showFullscreenActions: true, fullscreenActionLayout: layout })
    const empty = coerceActionLayout({ order: ['comments'], hidden: FULLSCREEN_ACTIONS })
    expect(visibleActions(empty)).toEqual([])
    expect(toggleActionRow(empty, false)).toEqual({ showFullscreenActions: true, fullscreenActionLayout: { ...empty, hidden: [] } })
  })

  it('round trips through profile changes, copies and resets without sharing arrays', () => {
    const original = playerProfileDraft({ fullscreenActionLayout: { order: ['comments'], hidden: ['dislike'] } })
    const second = createPlayerProfile(original, 'Cinema')
    second.fullscreenActionLayout.hidden.push('share')
    second.fullscreenActionLayout.order.reverse()
    const saved = playerProfileDraft(JSON.parse(JSON.stringify(second)))
    const first = switchPlayerProfile(saved, 'default')
    expect(first.fullscreenActionLayout).toEqual(original.fullscreenActionLayout)
    expect(first.fullscreenActionLayout.hidden).toEqual(['dislike'])
    const reset = resetPlayerProfile(first)
    expect(reset.fullscreenActionLayout.order).toEqual(FULLSCREEN_ACTIONS)
    expect(switchPlayerProfile(reset, second.playerProfiles.activeId).fullscreenActionLayout).toEqual(second.fullscreenActionLayout)
  })
})
