import { defaultName } from '@banou/social/names'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  classifyChatMessage,
  DEFAULT_OVER_SCREEN_SETTINGS,
} from '../../../src/components/over-screen-messages'
import {
  YOUTUBE_GLOBAL_EMOJIS,
} from '../../../src/components/youtube-emojis'
import {
  coercePartyChatSettings,
  createPartyChatSettingsStore,
  DEFAULT_PARTY_CHAT_SETTINGS,
  formatPartyOverlayText,
  PARTY_CHAT_SETTINGS_KEY,
  PARTY_OVER_SCREEN_KEY,
  PARTY_OVERLAY_MAX_EMOJIS,
  partyChatMessageToRow,
  partySenderLabel,
  shouldProjectPartyMessage,
} from '../../../src/party/over-screen'

const memoryStorage = () => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    clear: () => { data.clear() },
  }
}

describe('party over-screen messages & chat settings helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists personal Party chat settings independently of YouTube live-chat settings', () => {
    const store = createPartyChatSettingsStore()
    expect(store.get().overScreen.enabled).toBe(false)
    const next = store.update({ overScreen: { enabled: true } })
    expect(next.overScreen.enabled).toBe(true)
    expect(localStorage.getItem(PARTY_CHAT_SETTINGS_KEY)).toContain('"enabled":true')
    expect(localStorage.getItem(PARTY_OVER_SCREEN_KEY)).toBeNull()
    expect(localStorage.getItem('yt-client:over-screen-messages')).toBeNull()
  })

  it('normalizes full Live Chat over-screen options, migrates legacy flags, and resets cleanly', () => {
    const legacyToggleStorage = memoryStorage()
    legacyToggleStorage.setItem(PARTY_OVER_SCREEN_KEY, 'true')

    const fromToggle = createPartyChatSettingsStore(legacyToggleStorage)
    expect(fromToggle.get()).toEqual({
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS, enabled: true },
    })

    const legacyFlatStorage = memoryStorage()
    legacyFlatStorage.setItem(PARTY_CHAT_SETTINGS_KEY, JSON.stringify({
      overScreenEnabled: true,
      panelDensity: 'compact',
      panelFontSizePx: 16,
    }))
    const fromLegacyFlat = createPartyChatSettingsStore(legacyFlatStorage)
    expect(fromLegacyFlat.get()).toEqual({
      overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS, enabled: true },
      panelDensity: 'compact',
      panelFontSizePx: 16,
    })

    const updated = fromToggle.update({
      overScreen: {
        textAnimation: 'shake',
        emojiAnimation: 'shatter',
        capsAnimation: 'fade',
        questionAnimation: 'pop',
        exclamationAnimation: 'bounce',
        fontFamily: 'mono',
        fontSizePx: 99,
        opacity: 0.01,
        showAvatar: false,
        showAuthor: false,
        emojiOnlyEnlarged: false,
        styleByType: false,
        slowModeMs: 9_000,
      },
      panelDensity: 'compact',
      panelFontSizePx: 5,
    })
    expect(updated).toEqual({
      overScreen: {
        ...DEFAULT_OVER_SCREEN_SETTINGS,
        enabled: true,
        textAnimation: 'shake',
        emojiAnimation: 'shatter',
        capsAnimation: 'fade',
        questionAnimation: 'pop',
        exclamationAnimation: 'bounce',
        fontFamily: 'mono',
        fontSizePx: 56,
        opacity: 0.2,
        showAvatar: false,
        showAuthor: false,
        emojiOnlyEnlarged: false,
        styleByType: false,
        slowModeMs: 5_000,
      },
      panelDensity: 'compact',
      panelFontSizePx: 11,
    })

    const reloaded = createPartyChatSettingsStore(legacyToggleStorage)
    expect(reloaded.get()).toEqual(updated)

    let activeState = false
    const offActive = reloaded.subscribePreviewActive((next) => { activeState = next })
    expect(reloaded.getPreviewActive()).toBe(false)
    reloaded.setPreviewActive(true)
    expect(activeState).toBe(true)
    expect(reloaded.getPreviewActive()).toBe(true)

    const afterReset = reloaded.reset()
    expect(afterReset).toEqual({
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreen: { ...DEFAULT_OVER_SCREEN_SETTINGS, enabled: true },
    })
    expect(reloaded.getPreviewActive()).toBe(false)
    expect(activeState).toBe(false)
    offActive()

    expect(coercePartyChatSettings({
      overScreen: {
        textAnimation: 'invalid' as never,
        fontFamily: 'comic' as never,
        fontSizePx: Number.NaN,
      },
      panelDensity: 'ultra' as never,
      panelFontSizePx: Number.NaN,
    })).toEqual(DEFAULT_PARTY_CHAT_SETTINGS)
  })

  it("accepts only live chat messages, the viewer's own included", () => {
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'hey' }, { self: false, replayed: false })).toBe(true)
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'own' }, { self: true, replayed: false })).toBe(true)
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'history' }, { self: false, replayed: true })).toBe(false)
    expect(shouldProjectPartyMessage({ t: 'nav', path: '/watch?v=1' }, { self: false, replayed: false })).toBe(false)
  })

  it('truncates long messages cleanly inside the overlay while keeping emoji-only messages bounded', () => {
    expect(formatPartyOverlayText('  short   line ', 140)).toBe('short line')
    const longText = 'This is a very long party chat message from another participant explaining a subtle scene detail that would overflow a compact video overlay'
    const compact = formatPartyOverlayText(longText, 90)
    expect(compact.length).toBeLessThanOrEqual(90)
    expect(compact.endsWith('…')).toBe(true)

    const longEmoji = '🔥🎉🚀👏💜✨🎯🎵🎈🍀'
    const row = partyChatMessageToRow({
      id: 'p2',
      from: 'peer-1',
      authorName: 'Alex',
      avatar: 'https://cdn.example/alex.png',
      text: longEmoji,
    })
    expect(row.author?.name).toBe('Alex')
    expect(row.author?.avatar).toBe('https://cdn.example/alex.png')
    expect(classifyChatMessage(row.text).emojis).toHaveLength(PARTY_OVERLAY_MAX_EMOJIS)
  })

  it('projects custom YouTube emoji shortcuts in both emoji-only and mixed party chat messages', () => {
    const waving = YOUTUBE_GLOBAL_EMOJIS.find(entry => entry.shortcut === ':hand-pink-waving:')!

    const emojiOnly = partyChatMessageToRow({
      id: 'p-emoji',
      from: 'p1',
      authorName: 'Alex',
      text: Array.from({ length: PARTY_OVERLAY_MAX_EMOJIS + 3 }, () => ':hand-pink-waving:').join(' '),
    })
    expect(emojiOnly.runs).toHaveLength(PARTY_OVERLAY_MAX_EMOJIS)
    expect(emojiOnly.runs[0]).toMatchObject({
      text: ':hand-pink-waving:',
      emojiUrl: waving.url,
      emojiLabel: ':hand-pink-waving:',
    })

    const mixed = partyChatMessageToRow({
      id: 'p-mixed',
      from: 'p1',
      authorName: 'Alex',
      text: 'hello :hand-pink-waving: world',
    })
    expect(mixed.text).toBe('hello :hand-pink-waving: world')
    expect(mixed.runs.map(run => ({ text: run.text, emojiUrl: run.emojiUrl, emojiLabel: run.emojiLabel }))).toEqual([
      { text: 'hello ', emojiUrl: null, emojiLabel: null },
      { text: ':hand-pink-waving:', emojiUrl: waving.url, emojiLabel: ':hand-pink-waving:' },
      { text: ' world', emojiUrl: null, emojiLabel: null },
    ])
  })

  it('resolves participant sender labels in display priority order, with the default name of one nobody named', () => {
    expect(partySenderLabel({ from: 'self', self: true, resolvedName: 'Me' })).toBe('You')
    expect(partySenderLabel({ from: 'p1', self: false, resolvedName: 'Taylor', name: 'Old' })).toBe('Taylor')
    expect(partySenderLabel({ from: 'p1', self: false, name: 'Old' })).toBe('Old')
    expect(partySenderLabel({ from: 'host', self: false })).toBe(defaultName('host'))
    expect(partySenderLabel({ from: 'abcdef1234', self: false })).toBe(defaultName('abcdef1234'))
    expect(defaultName('abcdef1234')).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/)
  })

  it('refreshes party chat settings across tabs when localStorage changes', async () => {
    const winTarget = new EventTarget()
    const store = memoryStorage()
    vi.resetModules()
    vi.stubGlobal('localStorage', store)
    vi.stubGlobal('window', winTarget)

    const mod = await import('../../../src/party/over-screen')
    let latestDensity = mod.partyChatSettings.get().panelDensity
    const off = mod.partyChatSettings.subscribe(next => { latestDensity = next.panelDensity })
    store.setItem(mod.PARTY_CHAT_SETTINGS_KEY, JSON.stringify({ panelDensity: 'compact', panelFontSizePx: 17 }))
    expect(mod.partyChatSettings.get()).toMatchObject({ panelDensity: 'compact', panelFontSizePx: 17 })
    winTarget.dispatchEvent(Object.assign(new Event('storage'), { key: mod.PARTY_CHAT_SETTINGS_KEY, storageArea: store }))
    expect(latestDensity).toBe('compact')
    off()
  })
})
