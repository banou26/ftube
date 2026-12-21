import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { PlayerSettingsMenuItemId } from '../../src/player/control-layout'

import { createPlayerProfile, playerProfileDraft, switchPlayerProfile } from '../../src/player/control-profiles'

const load = async (stored?: unknown) => {
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: () => (stored === undefined ? null : JSON.stringify(stored)),
    setItem: () => {},
  })
  return import('../../src/settings')
}

describe('saved player profiles', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const withOtherTab = async () => {
    vi.resetModules()
    const events = new EventTarget()
    let raw: string | null = JSON.stringify({ volume: 0.35, quality: 720, theme: 'light' })
    const storage = {
      getItem: () => raw,
      setItem: vi.fn((_key: string, value: string) => { raw = value }),
    }
    vi.stubGlobal('window', events)
    vi.stubGlobal('localStorage', storage)
    const settings = await import('../../src/settings')
    const listener = vi.fn()
    settings.subscribeSettings(listener)
    const change = (value: string | null, key: string | null = 'yt-client:settings', storageArea: unknown = storage) => {
      if (storageArea === storage && (key === null || key === 'yt-client:settings')) raw = value
      events.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: value, storageArea }))
    }
    return { ...settings, change, listener, storage, events }
  }

  it('adopts an edited gear menu across tabs, ignores unknown rows and clears custom pages on reset', async () => {
    const { getSettings, updateSettings, change, storage, resetPlayerCustomization } = await withOtherTab()
    const page = { name: 'Video', id: 'page:video', items: ['quality', 'subtitles'] }
    change(JSON.stringify({ playerMenuLayout: [{ ...page, items: [...page.items, 'quality', 'fake'] }] }))
    expect(getSettings().playerMenuLayout?.[0]).toEqual(page)
    expect(getSettings().playerMenuOrder.slice(0, 2)).toEqual(page.items)
    expect(storage.setItem).not.toHaveBeenCalled()
    updateSettings({ theme: 'dark' })
    expect(JSON.parse(storage.getItem()!).playerMenuLayout[0]).toEqual(page)
    resetPlayerCustomization()
    expect(getSettings().playerMenuLayout).toBeUndefined()
    expect(JSON.parse(storage.getItem()!)).not.toHaveProperty('playerMenuLayout')
    expect(getSettings()).toMatchObject({ theme: 'dark', quality: 720 })
  })

  it('adopts another tab’s player setup once without replacing unrelated preferences or echoing the write', async () => {
    const { change, storage, listener, getSettings, updateSettings } = await withOtherTab()
    const cinema = createPlayerProfile(getSettings(), 'Cinema')
    cinema.showMostReplayed = false
    cinema.playerBarLayout.hidden.push('next')
    change(JSON.stringify({ ...cinema, volume: 1, quality: 'auto', theme: 'dark', shareLiveActivity: true }))
    expect(listener).toHaveBeenCalledExactlyOnceWith(getSettings())
    expect(playerProfileDraft(getSettings())).toEqual(cinema)
    expect(getSettings()).toMatchObject({ volume: 0.35, quality: 720, theme: 'light', shareLiveActivity: false })
    change(JSON.stringify({ ...cinema, volume: 0.8 }))
    expect(listener).toHaveBeenCalledTimes(1)
    change(JSON.stringify({ ...cinema, sponsorColor: '#F60' }))
    expect(getSettings().sponsorColor).toBe('#ff6600')
    expect(listener).toHaveBeenCalledTimes(2)
    expect(storage.setItem).not.toHaveBeenCalled()
    updateSettings({ volume: 0.2 })
    expect(JSON.parse(storage.setItem.mock.calls[0]![1]).playerProfiles).toEqual(cinema.playerProfiles)
  })

  it('ignores invalid or unrelated storage events and observes a profile reset in another tab', async () => {
    const { change, storage, listener, getSettings, events } = await withOtherTab()
    const cinema = createPlayerProfile(getSettings(), 'Cinema')
    change(JSON.stringify(cinema), 'other')
    change(JSON.stringify(cinema), 'yt-client:settings', {})
    expect(listener).not.toHaveBeenCalled()
    change(JSON.stringify(cinema))
    events.dispatchEvent(Object.assign(new Event('storage'), {
      key: 'yt-client:settings', newValue: JSON.stringify(playerProfileDraft()), storageArea: storage,
    }))
    change(JSON.stringify({ volume: 1 }))
    change('{invalid')
    change('[]')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(playerProfileDraft(getSettings())).toEqual(cinema)
    change(null, null)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(playerProfileDraft(getSettings())).toEqual(playerProfileDraft())
    expect(getSettings().volume).toBe(0.35)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('commits one scoped change on save, keeps direct Settings edits and restores them after reload', async () => {
    vi.resetModules()
    const legacy = {
      playerBarLayout: { left: ['time', 'play'], right: ['next'], hidden: ['volume'] },
      sponsorColor: '#abc', volume: 0.4, quality: 1080, captionsLanguage: 'de',
    }
    const write = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(legacy), setItem: write })
    const { getSettings, subscribeSettings, updateSettings } = await import('../../src/settings')
    const original = playerProfileDraft(getSettings())
    const listener = vi.fn()
    const stop = subscribeSettings(listener)
    const draft = createPlayerProfile(original, 'Cinema')
    const id = draft.playerProfiles.activeId
    draft.playerBarLayout.hidden.push('next')
    draft.playerMenuOrder.reverse()
    expect(getSettings().playerBarLayout.hidden).toEqual(['volume'])
    expect(write).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()

    updateSettings(draft)
    expect(write).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(draft))
    stop()
    updateSettings({ sponsorColor: '#e44', frameGeneration: true, volume: 0.8 })
    updateSettings(switchPlayerProfile(getSettings(), 'default'))
    expect(playerProfileDraft(getSettings())).toMatchObject({
      playerBarLayout: original.playerBarLayout, sponsorColor: '#aabbcc', frameGeneration: false,
    })
    expect(getSettings()).toMatchObject({ volume: 0.8, quality: 1080, captionsLanguage: 'de' })
    const saved = JSON.parse(write.mock.calls.at(-1)![1])
    const reloaded = await load(saved)
    const restored = reloaded.updateSettings(switchPlayerProfile(reloaded.getSettings(), id))
    expect(restored).toMatchObject({
      playerBarLayout: draft.playerBarLayout, playerMenuOrder: draft.playerMenuOrder,
      sponsorColor: '#ee4444', frameGeneration: true, volume: 0.8,
    })
    expect(reloaded.resetPlayerCustomization().playerProfiles.activeId).toBe(id)
    expect(switchPlayerProfile(reloaded.getSettings(), 'default').playerBarLayout).toEqual(original.playerBarLayout)
  })
})

describe('automatic Watch later removal', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('requires an explicit boolean opt-in, independent of autoplay and player customization', async () => {
    expect((await load()).getSettings().removeWatchedLater).toBe(false)
    expect((await load({ removeWatchedLater: 'true' })).getSettings().removeWatchedLater).toBe(false)
    const settings = await load({ autoplay: false, removeWatchedLater: true })
    expect(settings.resetPlayerCustomization()).toMatchObject({ autoplay: false, removeWatchedLater: true })
    expect(settings.updateSettings({ removeWatchedLater: false }).removeWatchedLater).toBe(false)
  })
})

describe('the theme setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('follows the device until a theme is chosen', async () => {
    const { getSettings } = await load()
    expect(getSettings().theme).toBe('device')
  })

  it('keeps a theme chosen in Settings', async () => {
    expect((await load({ theme: 'dark', themeChosen: true })).getSettings().theme).toBe('dark')
    expect((await load({ theme: 'light' })).getSettings().theme).toBe('light')
  })

  it('reads a Dark saved without being chosen as the device theme', async () => {
    expect((await load({ theme: 'dark', extensionSeen: true })).getSettings().theme).toBe('device')
  })

  it('marks a theme as chosen when one is picked, so Dark sticks', async () => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ theme: 'dark' })
    const saved = JSON.parse(written.at(-1)!)
    expect(saved).toMatchObject({ theme: 'dark', themeChosen: true })
    expect((await load(saved)).getSettings().theme).toBe('dark')
  })

  it('leaves the mark alone when something other than the theme changes', async () => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ volume: 0.5 })
    expect(JSON.parse(written.at(-1)!).themeChosen).toBeUndefined()
  })

  it('follows the device when the stored value is not a theme', async () => {
    expect((await load({ theme: 'sepia' })).getSettings().theme).toBe('device')
  })
})

describe('the dislike counts setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is on until turned off', async () => {
    expect((await load()).getSettings().showDislikes).toBe(true)
    expect((await load({ theater: true })).getSettings().showDislikes).toBe(true)
    expect((await load({ showDislikes: false })).getSettings().showDislikes).toBe(false)
  })

  it('is on when the stored value is not a boolean', async () => {
    expect((await load({ showDislikes: 'no' })).getSettings().showDislikes).toBe(true)
    expect((await load({ showDislikes: 0 })).getSettings().showDislikes).toBe(true)
  })
})

describe('the Skip sponsors setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is on until turned off', async () => {
    expect((await load()).getSettings().skipSponsors).toBe(true)
    expect((await load({ skipSponsors: 'no' })).getSettings().skipSponsors).toBe(true)
    expect((await load({ skipSponsors: false })).getSettings().skipSponsors).toBe(false)
  })
})

describe('the Ambient mode setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is on until turned off', async () => {
    expect((await load()).getSettings().ambientMode).toBe(true)
    expect((await load({ ambientMode: 'no' })).getSettings().ambientMode).toBe(true)
    expect((await load({ ambientMode: false })).getSettings().ambientMode).toBe(false)
  })
})

describe('the Annotations setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is off until turned on and ignores non-boolean values', async () => {
    expect((await load()).getSettings().annotations).toBe(false)
    expect((await load({ annotations: 'no' })).getSettings().annotations).toBe(false)
    expect((await load({ annotations: 1 })).getSettings().annotations).toBe(false)
    expect((await load({ annotations: true })).getSettings().annotations).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ annotations: true })
    expect(JSON.parse(written.at(-1)!).annotations).toBe(true)
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().annotations).toBe(true)
  })
})

describe('the miniplayer width setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to undefined, clamps valid widths, drops malformed values, and clears on reset', async () => {
    expect((await load()).getSettings().miniplayerWidth).toBeUndefined()
    expect((await load({ miniplayerWidth: '500' })).getSettings().miniplayerWidth).toBeUndefined()
    expect((await load({ miniplayerWidth: Number.NaN })).getSettings().miniplayerWidth).toBeUndefined()
    expect((await load({ miniplayerWidth: 520.4 })).getSettings().miniplayerWidth).toBe(520)
    expect((await load({ miniplayerWidth: 100 })).getSettings().miniplayerWidth).toBe(280)
    expect((await load({ miniplayerWidth: 2500 })).getSettings().miniplayerWidth).toBe(1200)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ miniplayerWidth: 640 })
    expect(JSON.parse(written.at(-1)!).miniplayerWidth).toBe(640)
    updateSettings({ miniplayerWidth: undefined })
    expect(JSON.parse(written.at(-1)!).miniplayerWidth).toBeUndefined()
  })
})

describe('the miniplayer position setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to undefined, clamps valid coordinates, drops malformed values, and clears on reset', async () => {
    expect((await load()).getSettings().miniplayerPosition).toBeUndefined()
    expect((await load({ miniplayerPosition: 'top-left' })).getSettings().miniplayerPosition).toBeUndefined()
    expect((await load({ miniplayerPosition: [0, 0] })).getSettings().miniplayerPosition).toBeUndefined()
    expect((await load({ miniplayerPosition: { x: Number.NaN, y: 0.5 } })).getSettings().miniplayerPosition).toBeUndefined()
    expect((await load({ miniplayerPosition: { x: -1, y: 2 } })).getSettings().miniplayerPosition).toEqual({ x: 0, y: 1 })
    expect((await load({ miniplayerPosition: { x: 0.2, y: 0.4 } })).getSettings().miniplayerPosition).toEqual({ x: 0.2, y: 0.4 })

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ miniplayerPosition: { x: 0.1, y: 0.2 } })
    expect(JSON.parse(written.at(-1)!).miniplayerPosition).toEqual({ x: 0.1, y: 0.2 })
    updateSettings({ miniplayerPosition: undefined })
    expect(JSON.parse(written.at(-1)!).miniplayerPosition).toBeUndefined()
  })
})

describe('the caption size setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is the default size until + or - picks one of their steps', async () => {
    expect((await load()).getSettings().captionSize).toBe(100)
    expect((await load({ captionSize: 150 })).getSettings().captionSize).toBe(150)
    expect((await load({ captionSize: 50 })).getSettings().captionSize).toBe(50)
  })

  it('keeps a size the Options panel picks between the steps of + and -', async () => {
    expect((await load({ captionSize: 75 })).getSettings().captionSize).toBe(75)
    expect((await load({ captionSize: 175 })).getSettings().captionSize).toBe(175)
  })

  it('is the default size when the stored value is not one of the sizes', async () => {
    expect((await load({ captionSize: 60 })).getSettings().captionSize).toBe(100)
    expect((await load({ captionSize: 400 })).getSettings().captionSize).toBe(100)
    expect((await load({ captionSize: '150' })).getSettings().captionSize).toBe(100)
  })
})

describe('the speed setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps every speed on the slider range', async () => {
    for (const rate of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
      expect((await load({ playbackRate: rate })).getSettings().playbackRate).toBe(rate)
    }
  })

  it('reads a speed off the slider\'s range or steps as the nearest one on it', async () => {
    expect((await load({ playbackRate: 1.1 })).getSettings().playbackRate).toBe(1.1)
    expect((await load({ playbackRate: 1.1 + 0.05 })).getSettings().playbackRate).toBe(1.15)
    expect((await load({ playbackRate: 3 })).getSettings().playbackRate).toBe(3)
    expect((await load({ playbackRate: 4 })).getSettings().playbackRate).toBe(3)
    expect((await load({ playbackRate: 0.1 })).getSettings().playbackRate).toBe(0.25)
    expect((await load({ playbackRate: '1.5' })).getSettings().playbackRate).toBe(1)
  })
})

describe('the caption look settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('start at youtube.com\'s defaults', async () => {
    expect((await load()).getSettings()).toMatchObject({
      captionFont: 'Proportional Sans-Serif',
      captionColor: 'White',
      captionSize: 100,
      captionBackground: 'Black',
      captionBackgroundOpacity: 0.75,
      captionEdge: 'None',
      captionOpacity: 1,
    })
  })

  it('keep what the Options panel picked for the next visit', async () => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ captionColor: 'Yellow', captionBackgroundOpacity: 0.25, captionEdge: 'Outline', captionFont: 'Casual', captionOpacity: 0.5 })
    expect((await load(JSON.parse(written.at(-1)!))).getSettings()).toMatchObject({
      captionColor: 'Yellow',
      captionBackgroundOpacity: 0.25,
      captionEdge: 'Outline',
      captionFont: 'Casual',
      captionOpacity: 0.5,
    })
  })

  it('fall back one at a time when a stored value is not a choice', async () => {
    expect((await load({ captionColor: 'Orange', captionBackground: 'Blue', captionOpacity: 0.3, captionEdge: 'Raised' })).getSettings()).toMatchObject({
      captionColor: 'White',
      captionBackground: 'Blue',
      captionOpacity: 1,
      captionEdge: 'Raised',
    })
  })
})

describe('the caption position setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to undefined, clamps valid coordinates, and drops malformed values', async () => {
    expect((await load()).getSettings().captionPosition).toBeUndefined()
    expect((await load({ captionPosition: { x: 0.2, y: 0.8 } })).getSettings().captionPosition).toEqual({ x: 0.2, y: 0.8 })
    expect((await load({ captionPosition: { x: -1, y: 3 } })).getSettings().captionPosition).toEqual({ x: 0, y: 1 })
    expect((await load({ captionPosition: 'top-left' })).getSettings().captionPosition).toBeUndefined()
    expect((await load({ captionPosition: { x: Number.NaN, y: 0.5 } })).getSettings().captionPosition).toBeUndefined()
    expect((await load({ captionPosition: { x: '0.1', y: 0.5 } })).getSettings().captionPosition).toBeUndefined()
  })

  it('persists updates and clears when reset to undefined', async () => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ captionPosition: { x: 0.15, y: 0.25 } })
    expect(JSON.parse(written.at(-1)!).captionPosition).toEqual({ x: 0.15, y: 0.25 })
    updateSettings({ captionPosition: undefined })
    expect(JSON.parse(written.at(-1)!).captionPosition).toBeUndefined()
  })
})

describe('the captions on or off choice', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const saved = async (patch: Record<string, unknown>) => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings(patch)
    return JSON.parse(written.at(-1)!)
  }

  it('is not made until a person turns captions on or off', async () => {
    expect((await load()).getSettings().captionsChosen).toBeUndefined()
    expect((await saved({ volume: 0.5 })).captionsChosen).toBeUndefined()
  })

  it('reads an off stored with every other setting as no choice', async () => {
    expect((await load({ captionsEnabled: false, theater: true })).getSettings().captionsChosen).toBeUndefined()
  })

  it('reads a stored on as a choice', async () => {
    expect((await load({ captionsEnabled: true, captionsLanguage: 'en' })).getSettings()).toMatchObject({ captionsEnabled: true, captionsChosen: true })
  })

  it('keeps captions turned off as a choice for the next visit', async () => {
    const off = await saved({ captionsEnabled: false })
    expect(off).toMatchObject({ captionsEnabled: false, captionsChosen: true })
    expect((await load(off)).getSettings()).toMatchObject({ captionsEnabled: false, captionsChosen: true })
  })
})

describe('the Stable Volume setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to off, persists toggles, and ignores non-boolean values', async () => {
    expect((await load()).getSettings().stableVolume).toBe(false)
    expect((await load({ stableVolume: 'yes' })).getSettings().stableVolume).toBe(false)
    expect((await load({ stableVolume: true })).getSettings().stableVolume).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ stableVolume: true })
    expect(JSON.parse(written.at(-1)!).stableVolume).toBe(true)
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().stableVolume).toBe(true)
  })
})

describe('the Hide Shorts setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to off, persists toggles, and ignores non-boolean values', async () => {
    expect((await load()).getSettings().hideShorts).toBe(false)
    expect((await load({ hideShorts: 'yes' })).getSettings().hideShorts).toBe(false)
    expect((await load({ hideShorts: 1 })).getSettings().hideShorts).toBe(false)
    expect((await load({ hideShorts: true })).getSettings().hideShorts).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ hideShorts: true })
    expect(JSON.parse(written.at(-1)!).hideShorts).toBe(true)
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().hideShorts).toBe(true)
  })
})

describe('custom appearance settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('coerces customThemeColor, seekHandle, and appIcon safely and persists valid choices', async () => {
    expect((await load()).getSettings()).toMatchObject({
      customThemeColor: undefined,
      seekHandle: { kind: 'default' },
      appIcon: 'default',
    })

    const invalid = (await load({
      customThemeColor: 'not-hex',
      seekHandle: { kind: 'icon', value: 'DoesNotExistIcon' },
      appIcon: 'unknown-icon',
    })).getSettings()
    expect(invalid.customThemeColor).toBeUndefined()
    expect(invalid.seekHandle).toEqual({ kind: 'default' })
    expect(invalid.appIcon).toBe('default')

    expect((await load({ customThemeColor: '#ABC', seekHandle: { kind: 'emoji', value: '🚀' }, appIcon: 'theme' })).getSettings()).toMatchObject({
      customThemeColor: '#aabbcc',
      seekHandle: { kind: 'emoji', value: '🚀' },
      appIcon: 'theme',
    })

    expect((await load({ seekHandle: { kind: 'icon', value: 'Star' } })).getSettings().seekHandle).toEqual({
      kind: 'icon',
      value: 'Star',
    })
  })

  it('resetCustomAppearance restores palette, seekHandle, and appIcon while retaining theme mode', async () => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({
        theme: 'light',
        themeChosen: true,
        customThemeColor: '#10b981',
        seekHandle: { kind: 'icon', value: 'Rocket' },
        appIcon: 'dark',
        appIconChosen: true,
      }),
      setItem: (_key: string, value: string) => written.push(value),
    })
    const { getSettings, resetCustomAppearance } = await import('../../src/settings')
    expect(getSettings()).toMatchObject({
      theme: 'light',
      themeChosen: true,
      customThemeColor: '#10b981',
      seekHandle: { kind: 'icon', value: 'Rocket' },
      appIcon: 'dark',
      appIconChosen: true,
    })
    const reset = resetCustomAppearance()
    expect(reset).toMatchObject({
      theme: 'light',
      themeChosen: true,
      customThemeColor: undefined,
      seekHandle: { kind: 'default' },
      appIcon: 'default',
    })
    expect(reset.appIconChosen).toBeUndefined()
    expect(JSON.parse(written.at(-1)!).customThemeColor).toBeUndefined()
  })

  it('auto-selects theme appIcon when picking a custom theme accent and honors explicit Classic override', async () => {
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    const { updateSettings, resetCustomAppearance } = await import('../../src/settings')
    expect(updateSettings({ customThemeColor: '#10b981' }).appIcon).toBe('theme')
    expect(updateSettings({ customThemeColor: undefined }).appIcon).toBe('default')

    // Explicitly choosing Classic sets appIconChosen so a later custom accent does not overwrite it
    expect(updateSettings({ appIcon: 'default' })).toMatchObject({ appIcon: 'default', appIconChosen: true })
    expect(updateSettings({ customThemeColor: '#2563eb' }).appIcon).toBe('default')
    expect(updateSettings({ appIcon: 'theme' }).appIcon).toBe('theme')
    expect(updateSettings({ customThemeColor: undefined }).appIcon).toBe('theme')

    const reset = resetCustomAppearance()
    expect(reset.appIcon).toBe('default')
    expect(reset.appIconChosen).toBeUndefined()
    expect(updateSettings({ customThemeColor: '#10b981' }).appIcon).toBe('theme')
  })

  it('resetPageBackground and resetCustomAppearance reset independently', async () => {
    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({
        theme: 'light',
        themeChosen: true,
        customThemeColor: '#2563eb',
        seekHandle: { kind: 'emoji', value: '🚀' },
        appIcon: 'theme',
        appIconChosen: true,
        pageBackground: {
          kind: 'gradient',
          gradientFrom: '#112233',
          gradientTo: '#445566',
          gradientAngle: 200,
          dimmer: 25,
          applyToBrowsing: true,
          applyToWatch: true,
        },
      }),
      setItem: (_key: string, value: string) => written.push(value),
    })

    const { getSettings, resetCustomAppearance, resetPageBackground } = await import('../../src/settings')
    const afterBgReset = resetPageBackground()
    expect(afterBgReset.pageBackground.kind).toBe('default')
    expect(afterBgReset.pageBackground.applyToBrowsing).toBe(true)
    expect(afterBgReset.pageBackground.applyToWatch).toBe(false)
    expect(afterBgReset.customThemeColor).toBe('#2563eb')
    expect(afterBgReset.seekHandle).toEqual({ kind: 'emoji', value: '🚀' })
    expect(afterBgReset.appIcon).toBe('theme')

    const { updateSettings } = await import('../../src/settings')
    updateSettings({
      customThemeColor: '#10b981',
      seekHandle: { kind: 'icon', value: 'Star' },
      appIcon: 'dark',
      pageBackground: {
        kind: 'solid',
        solidColor: '#123456',
        gradientFrom: '#1e3a5f',
        gradientTo: '#4c1d4f',
        gradientAngle: 135,
        imagePosX: 50,
        imagePosY: 50,
        dimmer: 30,
        applyToBrowsing: true,
        applyToWatch: true,
      },
    })
    const afterAppearanceReset = resetCustomAppearance()
    expect(afterAppearanceReset.customThemeColor).toBeUndefined()
    expect(afterAppearanceReset.seekHandle).toEqual({ kind: 'default' })
    expect(afterAppearanceReset.appIcon).toBe('default')
    expect(afterAppearanceReset.pageBackground).toMatchObject({
      kind: 'solid',
      solidColor: '#123456',
      dimmer: 30,
      applyToWatch: true,
    })
    expect(getSettings().pageBackground.kind).toBe('solid')
    expect(JSON.parse(written.at(-1)!).pageBackground.solidColor).toBe('#123456')
  })
})

describe('Watch layout preferences', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to default, migrates legacy booleans, and persists all three states', async () => {
    expect((await load()).getSettings().theater).toBe('default')
    expect((await load({ theater: true })).getSettings().theater).toBe('theater')
    expect((await load({ theater: false })).getSettings().theater).toBe('default')
    expect((await load({ theater: 'theater' })).getSettings().theater).toBe('theater')
    expect((await load({ theater: 'fullscreen' })).getSettings().theater).toBe('fullscreen')
    expect((await load({ theater: 'invalid' })).getSettings().theater).toBe('default')

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ theater: 'fullscreen' })
    expect(JSON.parse(written.at(-1)!).theater).toBe('fullscreen')
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().theater).toBe('fullscreen')
  })

  it('only pins the player after opting in and keeps the choice across control profile changes', async () => {
    expect((await load()).getSettings().stickyOnScroll).toBe(false)
    expect((await load({ stickyOnScroll: 'true' })).getSettings().stickyOnScroll).toBe(false)
    const settings = await load({ stickyOnScroll: true, theater: 'theater' })
    expect(settings.resetPlayerCustomization()).toMatchObject({ stickyOnScroll: true, theater: 'theater' })
    expect(settings.updateSettings({ stickyOnScroll: false }).stickyOnScroll).toBe(false)
  })
})

describe('the sleepTimerEnabled setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to true, ignores non-boolean values, and persists disabled state', async () => {
    expect((await load()).getSettings().sleepTimerEnabled).toBe(true)
    expect((await load({ sleepTimerEnabled: 'nope' })).getSettings().sleepTimerEnabled).toBe(true)
    expect((await load({ sleepTimerEnabled: false })).getSettings().sleepTimerEnabled).toBe(false)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ sleepTimerEnabled: false })
    expect(JSON.parse(written.at(-1)!).sleepTimerEnabled).toBe(false)
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().sleepTimerEnabled).toBe(false)
  })
})

describe('player bar layout and settings menu customization', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to standard bar layout and default gear menu visibility, coerces corrupt values, persists, and resets', async () => {
    const initial = (await load()).getSettings()
    expect(initial.playerBarLayout).toEqual({
      left: ['play', 'next', 'volume', 'time', 'chapter'],
      right: ['autoplay', 'repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'],
      hidden: [],
    })
    expect(initial.playerMenuHidden).toEqual(['annotations', 'timedComments', 'pip', 'repeat'])
    expect(initial.annotations).toBe(false)
    expect(initial.showPlayerCustomizeShortcut).toBe(true)
    expect(initial.showMostReplayed).toBe(true)
    expect(initial.showFullscreenActions).toBe(true)
    expect(initial.repeatBarAction).toBe('toggle')
    expect(initial.showRepeatStartMarker).toBe(true)
    expect(initial.timedComments).toBe(false)

    expect((await load({ playerMenuHidden: [] })).getSettings().playerMenuHidden).toEqual([])
    expect((await load({ playerMenuHidden: 'bad' })).getSettings().playerMenuHidden).toEqual(['annotations', 'timedComments', 'pip', 'repeat'])
    const upgraded = (await load({ autoplay: false })).getSettings()
    expect(upgraded.annotations).toBe(false)
    expect(upgraded.playerMenuHidden).toEqual(['annotations', 'timedComments', 'pip', 'repeat'])
    expect((await load({ showPlayerCustomizeShortcut: 'yes', showMostReplayed: 'yes', showFullscreenActions: 'no', timedComments: 'yes' })).getSettings().showPlayerCustomizeShortcut).toBe(true)
    expect((await load({ showMostReplayed: 'yes', timedComments: 'yes' })).getSettings().showMostReplayed).toBe(true)
    expect((await load({ showFullscreenActions: 'no' })).getSettings().showFullscreenActions).toBe(true)
    expect((await load({ showMostReplayed: 'yes', timedComments: 'yes' })).getSettings().timedComments).toBe(false)
    expect((await load({ showPlayerCustomizeShortcut: false, showMostReplayed: false, showFullscreenActions: false, timedComments: true })).getSettings().showPlayerCustomizeShortcut).toBe(false)
    expect((await load({ showMostReplayed: false, timedComments: true })).getSettings().showMostReplayed).toBe(false)
    expect((await load({ showFullscreenActions: false })).getSettings().showFullscreenActions).toBe(false)
    expect((await load({ showMostReplayed: true, timedComments: true })).getSettings().showMostReplayed).toBe(true)
    expect((await load({ showMostReplayed: true, timedComments: true })).getSettings().timedComments).toBe(true)

    const coerced = (await load({
      playerBarLayout: {
        left: ['settings', 'play', 'bad-id'],
        right: ['settings', 'fullscreen'],
        hidden: ['theater', 'theater', 'unknown'],
      },
      playerMenuHidden: ['ambientMode', 'bad', 'ambientMode'],
    })).getSettings()
    expect(coerced.playerBarLayout).toEqual({
      left: ['settings', 'play', 'next', 'volume', 'time', 'chapter'],
      right: ['fullscreen', 'autoplay', 'repeat', 'captions', 'miniplayer', 'pip', 'theater'],
      hidden: ['theater'],
    })
    expect(coerced.playerMenuHidden).toEqual(['ambientMode'])
    expect((await load({ repeatBarAction: 'bogus', showRepeatStartMarker: 'nope' })).getSettings().repeatBarAction).toBe('toggle')
    expect((await load({ repeatBarAction: 'bogus', showRepeatStartMarker: 'nope' })).getSettings().showRepeatStartMarker).toBe(true)
    expect((await load({ repeatBarAction: 'custom-current', showRepeatStartMarker: false })).getSettings().repeatBarAction).toBe('custom-current')
    expect((await load({ repeatBarAction: 'custom-current', showRepeatStartMarker: false })).getSettings().showRepeatStartMarker).toBe(false)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings, resetPlayerCustomization } = await import('../../src/settings')
    updateSettings({
      playerBarLayout: coerced.playerBarLayout,
      playerMenuHidden: ['ambientMode', 'annotations'],
      showPlayerCustomizeShortcut: false,
      showMostReplayed: false,
      showFullscreenActions: false,
      repeatBarAction: 'menu',
      showRepeatStartMarker: false,
    })
    const saved = JSON.parse(written.at(-1)!)
    expect((await load(saved)).getSettings().playerMenuHidden).toEqual(['ambientMode', 'annotations'])
    expect((await load(saved)).getSettings().showPlayerCustomizeShortcut).toBe(false)
    expect((await load(saved)).getSettings().showMostReplayed).toBe(false)
    expect((await load(saved)).getSettings().showFullscreenActions).toBe(false)
    expect((await load(saved)).getSettings().repeatBarAction).toBe('menu')
    expect((await load(saved)).getSettings().showRepeatStartMarker).toBe(false)

    const afterReset = resetPlayerCustomization()
    expect(afterReset.playerBarLayout.hidden).toEqual([])
    expect(afterReset.playerBarLayout.right).toContain('settings')
    expect(afterReset.playerBarLayout.right).toContain('pip')
    expect(afterReset.playerMenuHidden).toEqual(['annotations', 'timedComments', 'pip', 'repeat'])
    expect(afterReset.showPlayerCustomizeShortcut).toBe(true)
    expect(afterReset.showMostReplayed).toBe(true)
    expect(afterReset.showFullscreenActions).toBe(true)
    expect(afterReset.repeatBarAction).toBe('toggle')
    expect(afterReset.showRepeatStartMarker).toBe(true)
  })
})

describe('the gear menu order setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const DEFAULT_ORDER: PlayerSettingsMenuItemId[] = [
    'stableVolume',
    'ambientMode',
    'frameGeneration',
    'annotations',
    'stickyOnScroll',
    'timedComments',
    'pip',
    'repeat',
    'subtitles',
    'audioTrack',
    'audioChannel',
    'sleepTimer',
    'playbackSpeed',
    'quality',
  ]

  it('loads saved settings without an order in the default order and keeps their hidden entries', async () => {
    const old = (await load({ playerMenuHidden: ['quality', 'ambientMode'] })).getSettings()
    expect(old.playerMenuOrder).toEqual(DEFAULT_ORDER)
    expect(old.playerMenuHidden).toEqual(['quality', 'ambientMode'])
    expect((await load()).getSettings().playerMenuOrder).toEqual(DEFAULT_ORDER)
  })

  it('repairs, saves, and resets a custom order', async () => {
    const repaired = (await load({ playerMenuOrder: ['quality', 'nope', 'quality'] })).getSettings()
    expect(repaired.playerMenuOrder).toEqual(['quality', ...DEFAULT_ORDER.filter(id => id !== 'quality')])

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings, resetPlayerCustomization } = await import('../../src/settings')
    const custom: PlayerSettingsMenuItemId[] = ['sleepTimer', 'quality', 'stableVolume', 'ambientMode', 'frameGeneration', 'annotations', 'stickyOnScroll', 'timedComments', 'pip', 'repeat', 'subtitles', 'audioTrack', 'audioChannel', 'playbackSpeed']
    updateSettings({ playerMenuOrder: custom })
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().playerMenuOrder).toEqual(custom)

    expect(updateSettings({ playerMenuOrder: ['sleepTimer', 'sleepTimer'] }).playerMenuOrder)
      .toEqual(['sleepTimer', ...DEFAULT_ORDER.filter(id => id !== 'sleepTimer')])
    expect(resetPlayerCustomization().playerMenuOrder).toEqual(DEFAULT_ORDER)
  })
})

describe('the Shorts miniplayer autoplay setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to true, coerces invalid values, and stays independent from watch autoplay', async () => {
    expect((await load()).getSettings().shortsAutoplay).toBe(true)
    expect((await load({ shortsAutoplay: 'nope', autoplay: false })).getSettings().shortsAutoplay).toBe(true)

    const { updateSettings, getSettings } = await load({ autoplay: true })
    updateSettings({ shortsAutoplay: false })
    expect(getSettings().shortsAutoplay).toBe(false)
    expect(getSettings().autoplay).toBe(true)

    expect((await load({ shortsAutoplay: false, autoplay: true })).getSettings()).toMatchObject({
      shortsAutoplay: false,
      autoplay: true,
    })
  })

  it('keeps the main viewer looping by default, independent of docked and Watch autoplay', async () => {
    expect((await load()).getSettings().shortsAutoAdvance).toBe(false)
    expect((await load({ shortsAutoAdvance: 'true' })).getSettings().shortsAutoAdvance).toBe(false)
    const { getSettings, updateSettings } = await load({ shortsAutoplay: false })
    updateSettings({ shortsAutoAdvance: true })
    expect(getSettings()).toMatchObject({ shortsAutoAdvance: true, shortsAutoplay: false, autoplay: true })
    expect((await load({ shortsAutoAdvance: true, autoplay: false })).getSettings()).toMatchObject({
      shortsAutoAdvance: true,
      shortsAutoplay: true,
      autoplay: false,
    })
  })
})

describe('the FTube logo closes the miniplayer setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to off, persists toggles, and ignores non-boolean values', async () => {
    expect((await load()).getSettings().logoClosesMiniplayer).toBe(false)
    expect((await load({ logoClosesMiniplayer: 'yes' })).getSettings().logoClosesMiniplayer).toBe(false)
    expect((await load({ logoClosesMiniplayer: 1 })).getSettings().logoClosesMiniplayer).toBe(false)
    expect((await load({ logoClosesMiniplayer: true })).getSettings().logoClosesMiniplayer).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ logoClosesMiniplayer: true })
    expect(JSON.parse(written.at(-1)!).logoClosesMiniplayer).toBe(true)
    expect((await load(JSON.parse(written.at(-1)!))).getSettings().logoClosesMiniplayer).toBe(true)
  })
})

describe('the maximum playback speed setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to 3, coerces invalid stored values, and clamps playbackRate to maxPlaybackRate', async () => {
    expect((await load()).getSettings().maxPlaybackRate).toBe(3)
    expect((await load({ maxPlaybackRate: 'fast' })).getSettings().maxPlaybackRate).toBe(3)
    expect((await load({ maxPlaybackRate: 4 })).getSettings().maxPlaybackRate).toBe(3)

    const loaded = (await load({ maxPlaybackRate: 2, playbackRate: 3 })).getSettings()
    expect(loaded.maxPlaybackRate).toBe(2)
    expect(loaded.playbackRate).toBe(2)

    const { updateSettings, getSettings } = await load({ maxPlaybackRate: 3, playbackRate: 2.75 })
    expect(getSettings().playbackRate).toBe(2.75)

    updateSettings({ maxPlaybackRate: 2 })
    expect(getSettings().maxPlaybackRate).toBe(2)
    expect(getSettings().playbackRate).toBe(2)

    updateSettings({ playbackRate: 2.5 })
    expect(getSettings().playbackRate).toBe(2)
  })
})

describe('the sponsor segment color setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to SponsorBlock green, keeps valid hex, ignores invalid values, and resets cleanly', async () => {
    expect((await load()).getSettings().sponsorColor).toBe('#00d400')
    expect((await load({ sponsorColor: 'not-a-color' })).getSettings().sponsorColor).toBe('#00d400')
    expect((await load({ sponsorColor: '#F60' })).getSettings().sponsorColor).toBe('#ff6600')

    const { updateSettings, getSettings, resetPlayerCustomization } = await load()
    expect(updateSettings({ sponsorColor: '#2563EB' }).sponsorColor).toBe('#2563eb')
    expect(updateSettings({ sponsorColor: 'invalid-hex' }).sponsorColor).toBe('#2563eb')
    expect(getSettings().sponsorColor).toBe('#2563eb')

    updateSettings({ showMostReplayed: false })
    expect(resetPlayerCustomization()).toMatchObject({
      sponsorColor: '#00d400',
      showMostReplayed: true,
    })
  })
})

describe('the quick share button setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to false, coerces non-boolean values, and persists updates', async () => {
    expect((await load()).getSettings().quickShareButton).toBe(false)
    expect((await load({ quickShareButton: 'yes' })).getSettings().quickShareButton).toBe(false)
    expect((await load({ quickShareButton: true })).getSettings().quickShareButton).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ quickShareButton: true })
    const saved = JSON.parse(written.at(-1)!)
    expect(saved.quickShareButton).toBe(true)
    expect((await load(saved)).getSettings().quickShareButton).toBe(true)
  })
})

describe('the comment translation settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the default comment tab independent of the timed playback overlay', async () => {
    expect((await load()).getSettings().defaultCommentView).toBe('top')
    expect((await load({ defaultCommentView: 'unknown' })).getSettings().defaultCommentView).toBe('top')
    const { getSettings, updateSettings } = await load({ timedComments: true, defaultCommentView: 'newest' })
    expect(getSettings().defaultCommentView).toBe('newest')
    updateSettings({ defaultCommentView: 'topics' })
    expect(getSettings()).toMatchObject({ defaultCommentView: 'topics', timedComments: true })
  })

  it('defaults autoTranslateComments to true, normalizes target language codes, and persists updates', async () => {
    expect((await load()).getSettings()).toMatchObject({
      autoTranslateComments: true,
      commentTranslateLanguage: undefined,
    })
    expect((await load({
      autoTranslateComments: 'yes',
      commentTranslateLanguage: 'not valid',
    })).getSettings()).toMatchObject({
      autoTranslateComments: true,
      commentTranslateLanguage: undefined,
    })
    expect((await load({
      autoTranslateComments: false,
      commentTranslateLanguage: 'pt_br',
    })).getSettings()).toMatchObject({
      autoTranslateComments: false,
      commentTranslateLanguage: 'pt-BR',
    })

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ autoTranslateComments: false, commentTranslateLanguage: 'ja_JP' })
    const saved = JSON.parse(written.at(-1)!)
    expect(saved.autoTranslateComments).toBe(false)
    expect(saved.commentTranslateLanguage).toBe('ja-JP')
    expect((await load(saved)).getSettings()).toMatchObject({
      autoTranslateComments: false,
      commentTranslateLanguage: 'ja-JP',
    })
  })
})

describe('the hover preview setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to true, ignores non-boolean values, and persists updates', async () => {
    expect((await load()).getSettings().hoverPreview).toBe(true)
    expect((await load({ hoverPreview: 'no' })).getSettings().hoverPreview).toBe(true)
    expect((await load({ hoverPreview: 0 })).getSettings().hoverPreview).toBe(true)
    expect((await load({ hoverPreview: false })).getSettings().hoverPreview).toBe(false)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ hoverPreview: false })
    const disabled = JSON.parse(written.at(-1)!)
    expect(disabled.hoverPreview).toBe(false)
    expect((await load(disabled)).getSettings().hoverPreview).toBe(false)

    const reloaded = await load(disabled)
    expect(reloaded.updateSettings({ hoverPreview: true }).hoverPreview).toBe(true)
    expect(reloaded.getSettings().hoverPreview).toBe(true)
  })
})

describe('the auto chapters setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to false, ignores non-boolean values, and persists updates', async () => {
    expect((await load()).getSettings().autoChapters).toBe(false)
    expect((await load({ autoChapters: 'yes' })).getSettings().autoChapters).toBe(false)
    expect((await load({ autoChapters: 1 })).getSettings().autoChapters).toBe(false)
    expect((await load({ autoChapters: true })).getSettings().autoChapters).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ autoChapters: true })
    const enabled = JSON.parse(written.at(-1)!)
    expect(enabled.autoChapters).toBe(true)
    expect((await load(enabled)).getSettings().autoChapters).toBe(true)

    const reloaded = await load(enabled)
    expect(reloaded.updateSettings({ autoChapters: false }).autoChapters).toBe(false)
    expect(reloaded.getSettings().autoChapters).toBe(false)
  })
})

describe('the frame generation setting (APP-1443)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is off by default, ignores non-boolean values, persists, and goes off again with the player settings reset', async () => {
    expect((await load()).getSettings().frameGeneration).toBe(false)
    expect((await load({ frameGeneration: 'yes' })).getSettings().frameGeneration).toBe(false)
    expect((await load({ frameGeneration: 1 })).getSettings().frameGeneration).toBe(false)
    expect((await load({ frameGeneration: true })).getSettings().frameGeneration).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings, resetPlayerCustomization } = await import('../../src/settings')
    updateSettings({ frameGeneration: true })
    const enabled = JSON.parse(written.at(-1)!)
    expect(enabled.frameGeneration).toBe(true)
    expect((await load(enabled)).getSettings().frameGeneration).toBe(true)
    expect(resetPlayerCustomization().frameGeneration).toBe(false)
  })
})

describe('the live activity setting', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to false, ignores non-boolean values, and persists updates', async () => {
    expect((await load()).getSettings().shareLiveActivity).toBe(false)
    expect((await load({ shareLiveActivity: 'yes' })).getSettings().shareLiveActivity).toBe(false)
    expect((await load({ shareLiveActivity: 1 })).getSettings().shareLiveActivity).toBe(false)
    expect((await load({ shareLiveActivity: true })).getSettings().shareLiveActivity).toBe(true)

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings } = await import('../../src/settings')
    updateSettings({ shareLiveActivity: true })
    const enabled = JSON.parse(written.at(-1)!)
    expect(enabled.shareLiveActivity).toBe(true)
    expect((await load(enabled)).getSettings().shareLiveActivity).toBe(true)

    const reloaded = await load(enabled)
    expect(reloaded.updateSettings({ shareLiveActivity: false }).shareLiveActivity).toBe(false)
    expect(reloaded.getSettings().shareLiveActivity).toBe(false)
  })

  it('provides granular liveActivity defaults, coerces malformed fields, and preserves legacy storage', async () => {
    const legacy = await load({ shareLiveActivity: true })
    expect(legacy.getSettings().liveActivity).toEqual({
      videos: true,
      shorts: true,
      livestreams: true,
      showChannel: true,
      showThumbnail: true,
      showTimestamps: true,
      showButtons: true,
      showWhilePaused: false,
      autoWatchTogether: false,
      statusDisplay: 'title',
    })

    const freshA = (await load()).getSettings().liveActivity
    const freshB = (await load()).getSettings().liveActivity
    expect(freshA).not.toBe(freshB)

    for (const root of [null, 'bad', []]) {
      expect((await load({ liveActivity: root })).getSettings().liveActivity).toEqual(freshA)
    }

    const malformed = await load({
      shareLiveActivity: true,
      liveActivity: {
        videos: 'nope',
        shorts: false,
        livestreams: 0,
        showChannel: false,
        showThumbnail: 'yes',
        showTimestamps: false,
        showButtons: null,
        showWhilePaused: true,
        autoWatchTogether: 'yes',
        statusDisplay: 'bogus',
      },
    })
    expect(malformed.getSettings().liveActivity).toEqual({
      videos: true,
      shorts: false,
      livestreams: true,
      showChannel: false,
      showThumbnail: true,
      showTimestamps: false,
      showButtons: true,
      showWhilePaused: true,
      autoWatchTogether: false,
      statusDisplay: 'title',
    })

    const written: string[] = []
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_key: string, value: string) => written.push(value) })
    const { updateSettings, getSettings } = await import('../../src/settings')
    expect(updateSettings({
      liveActivity: {
        ...getSettings().liveActivity,
        videos: 'nope' as unknown as boolean,
      },
    }).liveActivity.videos).toBe(true)
    updateSettings({
      liveActivity: {
        ...getSettings().liveActivity,
        shorts: false,
        showWhilePaused: true,
        statusDisplay: 'detail',
      },
    })
    const saved = JSON.parse(written.at(-1)!)
    expect((await load(saved)).getSettings().liveActivity).toMatchObject({
      videos: true,
      shorts: false,
      showWhilePaused: true,
      statusDisplay: 'detail',
    })
  })
})
