import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { DEFAULT_OVER_SCREEN_SETTINGS } from '../../../src/components/over-screen-messages'
import {
  formatPartyOverlayText,
  getPartyOverScreenEnabled,
  isPartyChatOpen,
  PARTY_OVER_SCREEN_KEY,
  PARTY_OVERLAY_MAX_ON_SCREEN,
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
  })

  it('reuses over-screen styles with author visible and capped burst counts for watch vs miniplayer', () => {
    const customBase = {
      ...DEFAULT_OVER_SCREEN_SETTINGS,
      enabled: false,
      showAuthor: false,
      fontFamily: 'mono' as const,
      fontSizePx: 32,
      opacity: 0.75,
      maxOnScreen: 16,
    }
    const watchOverlay = resolvePartyOverlaySettings(customBase, { active: true, docked: false })
    expect(watchOverlay.enabled).toBe(true)
    expect(watchOverlay.showAuthor).toBe(true)
    expect(watchOverlay.fontFamily).toBe('mono')
    expect(watchOverlay.fontSizePx).toBe(32)
    expect(watchOverlay.maxOnScreen).toBe(PARTY_OVERLAY_MAX_ON_SCREEN)

    const miniOverlay = resolvePartyOverlaySettings(customBase, { active: true, docked: true })
    expect(miniOverlay.enabled).toBe(true)
    expect(miniOverlay.showAuthor).toBe(true)
    expect(miniOverlay.fontSizePx).toBe(16)
    expect(miniOverlay.maxOnScreen).toBe(PARTY_OVERLAY_MINIPLAYER_MAX_ON_SCREEN)
  })

  it('resolves participant sender labels in display priority order', () => {
    expect(partySenderLabel({ from: 'self', self: true, resolvedName: 'Me', owner: 'host' })).toBe('You')
    expect(partySenderLabel({ from: 'p1', self: false, resolvedName: 'Taylor', name: 'Old', owner: 'host' })).toBe('Taylor')
    expect(partySenderLabel({ from: 'host', self: false, owner: 'host' })).toBe('Host')
    expect(partySenderLabel({ from: 'abcdef1234', self: false, owner: 'host' })).toBe('abcdef')
  })
})
