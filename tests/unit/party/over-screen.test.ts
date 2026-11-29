import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { classifyChatMessage, DEFAULT_OVER_SCREEN_SETTINGS } from '../../../src/components/over-screen-messages'
import {
  computePartyOverlayBand,
  formatPartyOverlayText,
  getPartyOverScreenEnabled,
  isPartyChatOpen,
  PARTY_OVER_SCREEN_KEY,
  PARTY_OVERLAY_MAX_EMOJIS,
  PARTY_OVERLAY_MAX_ON_SCREEN,
  PARTY_OVERLAY_MINIPLAYER_MAX_EMOJIS,
  PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN,
  partyChatMessageToRow,
  partySenderLabel,
  resolvePartyOverlaySettings,
  setPartyChatOpen,
  setPartyOverScreenEnabled,
  shouldProjectPartyMessage,
  shouldShowPartyOverScreen,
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

describe('party over-screen messages helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    setPartyOverScreenEnabled(false)
    setPartyChatOpen(false)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists the personal Party toggle independently of live chat settings', () => {
    expect(getPartyOverScreenEnabled()).toBe(false)
    expect(setPartyOverScreenEnabled(true)).toBe(true)
    expect(getPartyOverScreenEnabled()).toBe(true)
    expect(localStorage.getItem(PARTY_OVER_SCREEN_KEY)).toBe('true')
    expect(localStorage.getItem('yt-client:over-screen-messages')).toBeNull()

    setPartyChatOpen(true)
    expect(isPartyChatOpen()).toBe(true)
    setPartyChatOpen(false)
    expect(isPartyChatOpen()).toBe(false)
  })

  it('activates only for an active party with matching visible shared video and closed chat', () => {
    const base = {
      status: 'active' as const,
      toggleEnabled: true,
      chatOpen: false,
      videoId: 'vid-shared',
      sharedVideoId: 'vid-shared',
      compact: false,
      inPip: false,
    }
    expect(shouldShowPartyOverScreen(base)).toBe(true)
    expect(shouldShowPartyOverScreen({ ...base, status: 'ended' })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, status: 'idle' })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, toggleEnabled: false })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, chatOpen: true })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, videoId: 'vid-other' })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, sharedVideoId: undefined })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, compact: true })).toBe(false)
    expect(shouldShowPartyOverScreen({ ...base, inPip: true })).toBe(false)
  })

  it('accepts only live incoming chat messages from other participants', () => {
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'hey' }, { self: false, replayed: false })).toBe(true)
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'own' }, { self: true, replayed: false })).toBe(false)
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'history' }, { self: false, replayed: true })).toBe(false)
    expect(shouldProjectPartyMessage({ t: 'nav', path: '/watch?v=1' }, { self: false, replayed: false })).toBe(false)
  })

  it('truncates long messages cleanly inside the overlay while keeping emoji-only messages classifiable', () => {
    expect(formatPartyOverlayText('  short   line ', 140)).toBe('short line')
    const longText = 'This is a very long party chat message from another participant explaining a subtle scene detail that would overflow a compact video overlay'
    const compact = formatPartyOverlayText(longText, 90)
    expect(compact.length).toBeLessThanOrEqual(90)
    expect(compact.endsWith('…')).toBe(true)

    const emojiRow = partyChatMessageToRow({
      id: 'p1',
      from: 'peer-1',
      authorName: 'Alex',
      text: '🔥🔥🎉',
      docked: true,
    })
    expect(emojiRow.text).toBe('🔥🔥🎉')
    expect(emojiRow.author?.name).toBe('Alex')

    const longEmoji = '🔥🎉🚀👏💜✨🎯🎵🎈🍀'
    const watchEmoji = partyChatMessageToRow({
      id: 'p2',
      from: 'peer-1',
      authorName: 'Alex',
      text: longEmoji,
      docked: false,
    })
    const miniEmoji = partyChatMessageToRow({
      id: 'p3',
      from: 'peer-1',
      authorName: 'Alex',
      text: longEmoji,
      docked: true,
    })
    expect(classifyChatMessage(watchEmoji.text).emojis).toHaveLength(PARTY_OVERLAY_MAX_EMOJIS)
    expect(classifyChatMessage(miniEmoji.text).emojis).toHaveLength(PARTY_OVERLAY_MINIPLAYER_MAX_EMOJIS)
  })

  it('reuses over-screen styles with author visible, zero slow-mode drops, and capped burst counts', () => {
    const customBase = {
      ...DEFAULT_OVER_SCREEN_SETTINGS,
      enabled: false,
      showAuthor: false,
      slowModeMs: 3_000,
      fontFamily: 'mono' as const,
      fontSizePx: 32,
      opacity: 0.75,
      maxOnScreen: 16,
    }
    const watchOverlay = resolvePartyOverlaySettings(customBase, { active: true, docked: false })
    expect(watchOverlay.enabled).toBe(true)
    expect(watchOverlay.showAuthor).toBe(true)
    expect(watchOverlay.slowModeMs).toBe(0)
    expect(watchOverlay.fontFamily).toBe('mono')
    expect(watchOverlay.fontSizePx).toBe(32)
    expect(watchOverlay.maxOnScreen).toBe(PARTY_OVERLAY_MAX_ON_SCREEN)

    const miniOverlay = resolvePartyOverlaySettings(customBase, { active: true, docked: true })
    expect(miniOverlay.enabled).toBe(true)
    expect(miniOverlay.showAuthor).toBe(true)
    expect(miniOverlay.slowModeMs).toBe(0)
    expect(miniOverlay.fontSizePx).toBe(16)
    expect(miniOverlay.maxOnScreen).toBe(PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN)
  })

  it('chooses the larger vertical band clear of captions at bottom, top, and middle positions', () => {
    const bottomCap = computePartyOverlayBand({
      surfaceTop: 0,
      surfaceHeight: 506,
      docked: false,
      fullscreen: false,
      captionRect: { top: 360, bottom: 420, height: 60 },
    })
    expect(bottomCap.topPx).toBe(12)
    expect(506 - bottomCap.bottomPx).toBeLessThanOrEqual(352)

    const midLowCap = computePartyOverlayBand({
      surfaceTop: 0,
      surfaceHeight: 506,
      docked: false,
      fullscreen: false,
      captionRect: { top: 220, bottom: 280, height: 60 },
    })
    expect(midLowCap.topPx).toBe(12)
    expect(506 - midLowCap.bottomPx).toBeLessThanOrEqual(212)

    const topCap = computePartyOverlayBand({
      surfaceTop: 0,
      surfaceHeight: 506,
      docked: false,
      fullscreen: false,
      captionRect: { top: 24, bottom: 84, height: 60 },
    })
    expect(topCap.topPx).toBeGreaterThanOrEqual(92)
    expect(topCap.bottomPx).toBeGreaterThanOrEqual(120)

    const miniCap = computePartyOverlayBand({
      surfaceTop: 0,
      surfaceHeight: 225,
      docked: true,
      fullscreen: false,
      captionRect: { top: 170, bottom: 215, height: 45 },
    })
    expect(miniCap.topPx).toBe(44)
    expect(225 - miniCap.bottomPx).toBeLessThanOrEqual(144)

    const noCap = computePartyOverlayBand({
      surfaceTop: 100,
      surfaceHeight: 506,
      docked: false,
      fullscreen: true,
      captionRect: null,
    })
    expect(noCap.topPx).toBe(64)
    expect(noCap.bottomPx).toBeGreaterThanOrEqual(120)
  })

  it('resolves participant sender labels in display priority order', () => {
    expect(partySenderLabel({ from: 'self', self: true, resolvedName: 'Me', owner: 'host' })).toBe('You')
    expect(partySenderLabel({ from: 'p1', self: false, resolvedName: 'Taylor', name: 'Old', owner: 'host' })).toBe('Taylor')
    expect(partySenderLabel({ from: 'host', self: false, owner: 'host' })).toBe('Host')
    expect(partySenderLabel({ from: 'abcdef1234', self: false, owner: 'host' })).toBe('abcdef')
  })
})
