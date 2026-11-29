import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { classifyChatMessage } from '../../../src/components/over-screen-messages'
import {
  computePartyMaxVisibleItems,
  computePartyViewportRegion,
  coercePartyChatSettings,
  createPartyChatSettingsStore,
  DEFAULT_PARTY_CHAT_SETTINGS,
  formatPartyOverlayText,
  getPartyOverScreenEnabled,
  isPartyChatOpen,
  PARTY_CHAT_SETTINGS_KEY,
  PARTY_OVER_SCREEN_KEY,
  PARTY_OVERLAY_MAX_EMOJIS,
  PARTY_OVERLAY_MAX_ON_SCREEN,
  partyChatMessageToRow,
  partySenderLabel,
  setPartyChatOpen,
  setPartyOverScreenEnabled,
  shouldProjectPartyMessage,
  shouldShowPartyOverScreen,
  type PartyViewportObstacle,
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

const intersects = (
  a: { left: number, top: number, right: number, bottom: number },
  b: { left: number, top: number, right: number, bottom: number },
) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

describe('party over-screen messages & chat settings helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    setPartyOverScreenEnabled(false)
    setPartyChatOpen(false)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists personal Party chat settings independently of YouTube live-chat settings', () => {
    expect(getPartyOverScreenEnabled()).toBe(false)
    expect(setPartyOverScreenEnabled(true)).toBe(true)
    expect(getPartyOverScreenEnabled()).toBe(true)
    expect(localStorage.getItem(PARTY_OVER_SCREEN_KEY)).toBe('true')
    expect(localStorage.getItem(PARTY_CHAT_SETTINGS_KEY)).toContain('"overScreenEnabled":true')
    expect(localStorage.getItem('yt-client:over-screen-messages')).toBeNull()

    setPartyChatOpen(true)
    expect(isPartyChatOpen()).toBe(true)
    setPartyChatOpen(false)
    expect(isPartyChatOpen()).toBe(false)
  })

  it('clamps settings bounds, migrates legacy toggle, and resets customization without disturbing toggle', () => {
    const storage = memoryStorage()
    storage.setItem(PARTY_OVER_SCREEN_KEY, 'true')

    const migrated = createPartyChatSettingsStore(storage)
    expect(migrated.get()).toEqual({
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreenEnabled: true,
    })

    const updated = migrated.update({
      overlayPosition: 'bottom',
      overlayAlign: 'left',
      overlayFontSizePx: 99,
      overlayBgOpacity: -1,
      overlayDurationSec: 40,
      overlayMotion: 'static',
      panelDensity: 'compact',
      panelFontSizePx: 5,
    })
    expect(updated).toEqual({
      overScreenEnabled: true,
      overlayPosition: 'bottom',
      overlayAlign: 'left',
      overlayFontSizePx: 32,
      overlayBgOpacity: 0,
      overlayDurationSec: 12,
      overlayMotion: 'static',
      panelDensity: 'compact',
      panelFontSizePx: 11,
    })

    const reloaded = createPartyChatSettingsStore(storage)
    expect(reloaded.get()).toEqual(updated)

    let previews = 0
    const off = reloaded.subscribePreview((seq) => { previews = seq })
    reloaded.requestPreview()
    expect(previews).toBe(1)
    off()

    const afterReset = reloaded.reset()
    expect(afterReset).toEqual({
      ...DEFAULT_PARTY_CHAT_SETTINGS,
      overScreenEnabled: true,
    })

    expect(coercePartyChatSettings({
      overlayPosition: 'invalid' as never,
      overlayAlign: 'diagonal' as never,
      overlayMotion: 'spin' as never,
      panelDensity: 'ultra' as never,
      overlayFontSizePx: Number.NaN,
    })).toEqual(DEFAULT_PARTY_CHAT_SETTINGS)
  })

  it('activates when party is active and enabled or previewing, regardless of open chat or video match', () => {
    expect(shouldShowPartyOverScreen({ status: 'active', enabled: true, hasPreview: false })).toBe(true)
    expect(shouldShowPartyOverScreen({ status: 'active', enabled: false, hasPreview: true })).toBe(true)
    expect(shouldShowPartyOverScreen({ status: 'active', enabled: false, hasPreview: false })).toBe(false)
    expect(shouldShowPartyOverScreen({ status: 'ended', enabled: true, hasPreview: true })).toBe(false)
    expect(shouldShowPartyOverScreen({ status: 'idle', enabled: true, hasPreview: true })).toBe(false)
  })

  it('accepts only live incoming chat messages from other participants', () => {
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'hey' }, { self: false, replayed: false })).toBe(true)
    expect(shouldProjectPartyMessage({ t: 'chat', text: 'own' }, { self: true, replayed: false })).toBe(false)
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
      text: longEmoji,
    })
    expect(row.author?.name).toBe('Alex')
    expect(classifyChatMessage(row.text).emojis).toHaveLength(PARTY_OVERLAY_MAX_EMOJIS)
  })

  it('caps simultaneous visible items cleanly for tall and tight viewport regions', () => {
    expect(computePartyMaxVisibleItems(800, 16)).toBe(PARTY_OVERLAY_MAX_ON_SCREEN)
    expect(computePartyMaxVisibleItems(90, 24)).toBe(1)
    expect(computePartyMaxVisibleItems(200, 16)).toBe(5)
  })

  it('places viewport overlays cleanly around open Party chat panel, captions, and controls on desktop and mobile', () => {
    const desktop = { left: 0, top: 0, width: 1280, height: 800 }
    const openPanel: PartyViewportObstacle = { kind: 'panel', left: 20, top: 342, right: 340, bottom: 780 }

    const topLeft = computePartyViewportRegion({
      viewport: desktop,
      position: 'top',
      align: 'left',
      obstacles: [openPanel],
    })
    const topLeftBox = { left: topLeft.left, top: topLeft.top, right: topLeft.left + topLeft.width, bottom: topLeft.top + topLeft.height }
    expect(topLeft.left).toBe(12)
    expect(topLeft.top).toBe(12)
    expect(intersects(topLeftBox, openPanel)).toBe(false)

    const bottomRight = computePartyViewportRegion({
      viewport: desktop,
      position: 'bottom',
      align: 'right',
      obstacles: [openPanel],
    })
    const bottomRightBox = {
      left: bottomRight.left,
      top: bottomRight.top,
      right: bottomRight.left + bottomRight.width,
      bottom: bottomRight.top + bottomRight.height,
    }
    expect(bottomRight.left).toBeGreaterThanOrEqual(openPanel.right + 8)
    expect(bottomRight.top + bottomRight.height).toBe(788)
    expect(intersects(bottomRightBox, openPanel)).toBe(false)

    // Fullscreen desktop with bottom bar, bottom captions, and top-left title keeps both top-right and bottom-above-captions clear.
    const fsObstacles: PartyViewportObstacle[] = [
      { kind: 'controls', left: 24, top: 20, right: 720, bottom: 52 },
      { kind: 'controls', left: 0, top: 728, right: 1280, bottom: 800 },
      { kind: 'controls', left: 1000, top: 680, right: 1268, bottom: 720 },
      { kind: 'captions', left: 320, top: 620, right: 960, bottom: 680 },
    ]
    const fsBottom = computePartyViewportRegion({
      viewport: desktop,
      position: 'bottom',
      align: 'center',
      obstacles: fsObstacles,
    })
    const fsBottomBox = { left: fsBottom.left, top: fsBottom.top, right: fsBottom.left + fsBottom.width, bottom: fsBottom.top + fsBottom.height }
    for (const obs of fsObstacles) expect(intersects(fsBottomBox, obs)).toBe(false)
    expect(fsBottomBox.bottom).toBeLessThanOrEqual(612)

    // Mobile 390x844 with player controls + captions on top and open Party chat panel on bottom still leaves clear space.
    const mobile = { left: 0, top: 0, width: 390, height: 844 }
    const mobileObstacles: PartyViewportObstacle[] = [
      { kind: 'captions', left: 30, top: 140, right: 360, bottom: 195 },
      { kind: 'controls', left: 0, top: 205, right: 390, bottom: 275 },
      { kind: 'panel', left: 20, top: 400, right: 340, bottom: 824 },
    ]
    const mobileBottom = computePartyViewportRegion({
      viewport: mobile,
      position: 'bottom',
      align: 'center',
      obstacles: mobileObstacles,
    })
    const mobileBox = { left: mobileBottom.left, top: mobileBottom.top, right: mobileBottom.left + mobileBottom.width, bottom: mobileBottom.top + mobileBottom.height }
    for (const obs of mobileObstacles) expect(intersects(mobileBox, obs)).toBe(false)
    expect(mobileBottom.width).toBeGreaterThanOrEqual(240)
    expect(mobileBottom.height).toBeGreaterThanOrEqual(72)
  })

  it('resolves participant sender labels in display priority order', () => {
    expect(partySenderLabel({ from: 'self', self: true, resolvedName: 'Me', owner: 'host' })).toBe('You')
    expect(partySenderLabel({ from: 'p1', self: false, resolvedName: 'Taylor', name: 'Old', owner: 'host' })).toBe('Taylor')
    expect(partySenderLabel({ from: 'host', self: false, owner: 'host' })).toBe('Host')
    expect(partySenderLabel({ from: 'abcdef1234', self: false, owner: 'host' })).toBe('abcdef')
  })
})
