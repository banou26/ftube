import { describe, expect, it, vi } from 'vite-plus/test'
import {
  MOBILE_SEARCH_MAX_WIDTH,
  focusHeaderSearch,
  getMobileSearchOpen,
  registerHeaderSearchFocus,
  setMobileSearchOpen,
  shouldCollapseMiniplayer,
  subscribeMobileSearchOpen,
} from '../../../src/components/mobile-search'

describe('mobile search state and miniplayer collapse helper', () => {
  it('routes focusHeaderSearch through the registered Header handler until unregistered', () => {
    const focusHandler = vi.fn(() => true)
    const unregister = registerHeaderSearchFocus(focusHandler)

    expect(focusHeaderSearch()).toBe(true)
    expect(focusHandler).toHaveBeenCalledTimes(1)

    unregister()
    expect(focusHeaderSearch()).toBe(false)
    expect(focusHandler).toHaveBeenCalledTimes(1)
  })

  it('tracks and notifies listeners only when mobile search state changes', () => {
    setMobileSearchOpen(false)
    expect(getMobileSearchOpen()).toBe(false)

    const listener = vi.fn()
    const unsubscribe = subscribeMobileSearchOpen(listener)

    setMobileSearchOpen(false)
    expect(listener).not.toHaveBeenCalled()

    setMobileSearchOpen(true)
    expect(getMobileSearchOpen()).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)

    setMobileSearchOpen(false)
    expect(getMobileSearchOpen()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)

    unsubscribe()
    setMobileSearchOpen(true)
    expect(listener).toHaveBeenCalledTimes(2)
    setMobileSearchOpen(false)
  })

  it('keeps Watch compact on phones through rotation and Search, without collapsing desktop or claimed playback', () => {
    const watch = { docked: true, phone: true, isShort: false, viewportWidth: 390, mobileSearchOpen: false }
    expect(shouldCollapseMiniplayer(watch)).toBe(true)
    expect(shouldCollapseMiniplayer({ ...watch, mobileSearchOpen: true })).toBe(true)
    expect(shouldCollapseMiniplayer({ ...watch, viewportWidth: 844 })).toBe(true)
    expect(shouldCollapseMiniplayer({ ...watch, viewportWidth: 844, phone: false })).toBe(false)
    expect(shouldCollapseMiniplayer({ ...watch, docked: false })).toBe(false)
  })

  it('collapses a vertical Shorts dock only at mobile width while Search is open', () => {
    const short = { docked: true, phone: true, isShort: true, viewportWidth: 390, mobileSearchOpen: true }
    expect(MOBILE_SEARCH_MAX_WIDTH).toBe(656)
    expect(shouldCollapseMiniplayer(short)).toBe(true)
    expect(shouldCollapseMiniplayer({ ...short, viewportWidth: 656 })).toBe(true)
    expect(shouldCollapseMiniplayer({ ...short, viewportWidth: 657 })).toBe(false)
    expect(shouldCollapseMiniplayer({ ...short, mobileSearchOpen: false })).toBe(false)
    expect(shouldCollapseMiniplayer({ ...short, docked: false })).toBe(false)
  })
})
