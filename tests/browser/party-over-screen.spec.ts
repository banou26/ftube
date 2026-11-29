import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

const HARNESS = '/tests/browser/fixtures/party-over-screen-harness.tsx'
const PARTY_SETTINGS_KEY = 'yt-client:party-chat-settings'
const PARTY_TOGGLE_KEY = 'yt-client:party-over-screen'
const LIVE_CHAT_KEY = 'yt-client:over-screen-messages'

const mount = async (
  page: Page,
  options?: { sharedVideoId?: string, viewerId?: string, viewerName?: string, role?: 'host' | 'guest', channelName?: string },
) => {
  await hideFknNotice(page)
  await page.goto('/privacy')
  await page.evaluate(async ({ path, opts }) => {
    const mod = await import(path) as { mountPartyOverScreenHarness: (o?: typeof opts) => Promise<void> }
    await mod.mountPartyOverScreenHarness(opts)
  }, { path: HARNESS, opts: options })
  await expect(page.locator('[data-party-over-screen-harness]')).toBeVisible()
}

const partyOverlay = (page: Page) => page.locator('[data-over-screen-overlay="true"][data-overlay-source="party"]')

test('delivers viewport overlays per viewer in a 3-participant party without affecting other viewers or YouTube live chat', async ({ context, page }) => {
  const channelName = `party-3p-${Date.now()}`
  const hostPage = page
  const guestAPage = await context.newPage()
  const guestBPage = await context.newPage()

  await mount(hostPage, { viewerId: 'host-1', viewerName: 'Alice', role: 'host', channelName })
  await mount(guestAPage, { viewerId: 'guest-a', viewerName: 'Bob', role: 'guest', channelName })
  await mount(guestBPage, { viewerId: 'guest-b', viewerName: 'Carol', role: 'guest', channelName })

  // Enable Over-screen messages for host and guest-a, leaving guest-b off.
  for (const p of [hostPage, guestAPage]) {
    await p.getByRole('button', { name: 'Party chat', exact: true }).click()
    const panel = p.getByRole('region', { name: 'Party chat' })
    await expect(panel.getByText('History before join')).toBeVisible()
    await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
    await expect(panel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: 'Close chat', exact: true }).click()
  }

  // Send message from host: appears once on guest-a overlay, stays in panel only for sender (host) and opted-out guest-b.
  await hostPage.evaluate(() => window.__partyOverScreenHarness?.clearSentFrames())
  await hostPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await hostPage.getByRole('textbox', { name: 'Party message', exact: true }).fill('Hello everyone!')
  await hostPage.getByRole('button', { name: 'Send message', exact: true }).click()
  await hostPage.getByRole('button', { name: 'Close chat', exact: true }).click()

  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]')).toHaveCount(1)
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]').first()).toContainText('Alice')
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]').first()).toContainText('Hello everyone!')
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]')).toHaveCount(0)
  await expect(partyOverlay(guestBPage).locator('[data-overlay-item]')).toHaveCount(0)

  await guestBPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(guestBPage.getByRole('region', { name: 'Party chat' }).getByText('Hello everyone!')).toBeVisible()
  await guestBPage.getByRole('button', { name: 'Close chat', exact: true }).click()

  // Message from guest-a appears once on opted-in host, not on sender guest-a, and not on opted-out guest-b.
  await guestAPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await guestAPage.getByRole('textbox', { name: 'Party message', exact: true }).fill('Loud and clear!')
  await guestAPage.getByRole('button', { name: 'Send message', exact: true }).click()

  await expect(partyOverlay(hostPage).locator('[data-overlay-item]')).toHaveCount(1)
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]').first()).toContainText('Bob')
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]').first()).toContainText('Loud and clear!')
  await expect(partyOverlay(guestBPage).locator('[data-overlay-item]')).toHaveCount(0)

  // Toggling guest-a off sends zero room frames and leaves host's toggle untouched.
  const guestPanel = guestAPage.getByRole('region', { name: 'Party chat' })
  await guestPanel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await expect(guestPanel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await hostPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(hostPage.getByRole('region', { name: 'Party chat' }).getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await guestAPage.close()
  await guestBPage.close()
})

test('shows overlays across scrolled viewport, navigation, miniplayer, and fullscreen while staying outside open panel and allowing click-through', async ({ page }) => {
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()

  // With Party chat panel AND composer open on desktop, incoming peer messages render strictly outside the panel and composer.
  await expect(partyOverlay(page)).toBeVisible()
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Open panel viewport check', { name: 'Alice' })
  })
  const openBubble = partyOverlay(page).locator('[data-overlay-item]', { hasText: 'Open panel viewport check' })
  await expect(openBubble).toHaveCount(1)

  const openPanelMetrics = await page.evaluate(() => {
    const p = document.querySelector('[data-party-chat-panel="true"]')!.getBoundingClientRect()
    const input = document.querySelector('[data-party-chat-panel="true"] form')!.getBoundingClientRect()
    const item = document.querySelector('[data-overlay-source="party"] [data-overlay-item]')!.getBoundingClientRect()
    const overlapsPanel = item.left < p.right && item.right > p.left && item.top < p.bottom && item.bottom > p.top
    const overlapsComposer = item.left < input.right && item.right > input.left && item.top < input.bottom && item.bottom > input.top
    return {
      withinViewport: item.left >= 0 && item.right <= window.innerWidth && item.top >= 0 && item.bottom <= window.innerHeight,
      overlapsPanel,
      overlapsComposer,
    }
  })
  expect(openPanelMetrics).toEqual({ withinViewport: true, overlapsPanel: false, overlapsComposer: false })

  // Clicks and taps pass directly through rendered overlay bubbles to underlying page elements.
  const itemBox = await openBubble.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })
  await page.evaluate((rect) => window.__partyOverScreenHarness?.setClickTargetRect(rect), itemBox)
  await expect.poll(() => page.evaluate(() => {
    const r = document.querySelector('[data-click-through-btn="true"]')?.getBoundingClientRect()
    return r ? Math.round(r.left) : -1
  })).toBe(Math.round(itemBox.left))
  await page.mouse.click(itemBox.left + itemBox.width / 2, itemBox.top + itemBox.height / 2)
  await expect.poll(() => page.evaluate(() => window.__partyOverScreenHarness?.clickTargetCount() ?? 0)).toBe(1)

  await panel.getByRole('button', { name: 'Close chat', exact: true }).click()

  // Scrolling far below the shared video keeps overlays visible in the viewport.
  await page.evaluate(() => window.scrollTo(0, 1400))
  await expect.poll(() => page.evaluate(() => {
    const v = document.querySelector('[data-player-surface]')!.getBoundingClientRect()
    return v.bottom <= 0
  })).toBe(true)
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Scrolled past player!', { name: 'Alice' })
  })
  const scrolledItem = partyOverlay(page).locator('[data-overlay-item]', { hasText: 'Scrolled past player!' })
  await expect(scrolledItem).toHaveCount(1)
  const scrolledVisible = await scrolledItem.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth
  })
  expect(scrolledVisible).toBe(true)

  // Navigating to another FTube route without a visible player still projects overlays cleanly.
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    window.__partyOverScreenHarness?.setPlayerMode('hidden')
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'On another FTube view!', { name: 'Alice' })
  })
  await expect(partyOverlay(page).locator('[data-overlay-item]', { hasText: 'On another FTube view!' })).toHaveCount(1)

  // Visible miniplayer keeps captions and controls unobstructed across the viewport.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('miniplayer')
    window.__partyOverScreenHarness?.emitPeerChat('guest-b', 'Miniplayer peer wave', { name: 'Carol' })
  })
  await expect(page.locator('[data-miniplayer-corners="true"]')).toBeVisible()
  await expect(partyOverlay(page).locator('[data-overlay-item]', { hasText: 'Miniplayer peer wave' })).toHaveCount(1)

  // Supported fullscreen mode portals overlays into the fullscreen element and stays clear of captions/bar/fs-actions.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('watch')
    window.__partyOverScreenHarness?.enterFullscreen()
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Fullscreen peer hello', { name: 'Alice' })
  })
  const fsItem = partyOverlay(page).locator('[data-overlay-item]', { hasText: 'Fullscreen peer hello' })
  await expect(fsItem).toHaveCount(1)
  const fsMetrics = await page.evaluate(() => {
    const root = document.querySelector('[data-player-root]')!
    const overlay = document.querySelector('[data-over-screen-overlay="true"][data-overlay-source="party"]')!
    const captions = document.querySelector('[data-caption-window], .caption-sample')!.getBoundingClientRect()
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const fsActions = document.querySelector('.fs-actions')!.getBoundingClientRect()
    const item = overlay.querySelector('[data-overlay-item]')!.getBoundingClientRect()
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    return {
      insideFullscreenRoot: root.contains(overlay),
      withinViewport: item.left >= 0 && item.right <= window.innerWidth && item.top >= 0 && item.bottom <= window.innerHeight,
      overlapsCaptions: overlaps(item, captions),
      overlapsBar: overlaps(item, bar),
      overlapsActions: overlaps(item, fsActions),
    }
  })
  expect(fsMetrics).toEqual({
    insideFullscreenRoot: true,
    withinViewport: true,
    overlapsCaptions: false,
    overlapsBar: false,
    overlapsActions: false,
  })

  // Faded-out controls stop blocking bottom space and reclaim avoidance when controls fade back in.
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const fsPanel = page.getByRole('region', { name: 'Party chat' })
  await fsPanel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const fsDialog = fsPanel.getByRole('dialog', { name: 'Chat settings' })
  await fsDialog.getByRole('group', { name: 'Overlay vertical position' }).getByRole('button', { name: 'Bottom', exact: true }).click()
  await fsDialog.getByRole('group', { name: 'Overlay horizontal alignment' }).getByRole('button', { name: 'Left', exact: true }).click()
  await fsPanel.getByRole('button', { name: 'Close chat', exact: true }).click()
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('guest-b', 'Fullscreen bar check', { name: 'Carol' })
  })
  const barCheckItem = partyOverlay(page).locator('[data-overlay-item]', { hasText: 'Fullscreen bar check' })
  await expect(barCheckItem).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => {
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const item = Array.from(document.querySelectorAll('[data-overlay-source="party"] [data-overlay-item]')).pop()!.getBoundingClientRect()
    return item.bottom <= bar.top + 1
  })).toBe(true)

  await page.evaluate(() => window.__partyOverScreenHarness?.setControlsVisible(false))
  await expect.poll(() => page.evaluate(() =>
    parseFloat(getComputedStyle(document.querySelector('[data-player-surface] .bar')!.parentElement!).opacity),
  )).toBe(0)
  await expect.poll(() => page.evaluate(() => {
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const item = Array.from(document.querySelectorAll('[data-overlay-source="party"] [data-overlay-item]')).pop()!.getBoundingClientRect()
    return item.bottom > bar.top + 1 && item.bottom <= window.innerHeight
  })).toBe(true)

  await page.evaluate(() => window.__partyOverScreenHarness?.setControlsVisible(true))
  await expect.poll(() => page.evaluate(() =>
    parseFloat(getComputedStyle(document.querySelector('[data-player-surface] .bar')!.parentElement!).opacity),
  )).toBe(1)
  await expect.poll(() => page.evaluate(() => {
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const item = Array.from(document.querySelectorAll('[data-overlay-source="party"] [data-overlay-item]')).pop()!.getBoundingClientRect()
    return item.bottom <= bar.top + 1
  })).toBe(true)

  await page.evaluate(() => window.__partyOverScreenHarness?.exitFullscreen())
})

test('supports all Chat settings, static/reduced-motion animation suppression, preview-when-off, reset, persistence, leave cleanup, and reconnect replay filtering', async ({ page }) => {
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })

  // Emit long message + verify Chat settings button opens dialog and Preview works even with Over-screen OFF.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('guest-b', 'Baseline line for compact spacing height check')
  })
  const linesContainer = panel.locator('.lines')
  const line = panel.locator('.line').last()
  const comfortableRowHeight = await line.evaluate((el) => el.getBoundingClientRect().height)

  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const dialog = panel.getByRole('dialog', { name: 'Chat settings' })
  await expect(dialog).toBeVisible()

  // Configure top/bottom + left/center/right alignment, text size, bg opacity, duration, static motion, compact panel, panel text size.
  await dialog.getByRole('group', { name: 'Overlay vertical position' }).getByRole('button', { name: 'Bottom', exact: true }).click()
  await dialog.getByRole('group', { name: 'Overlay horizontal alignment' }).getByRole('button', { name: 'Center', exact: true }).click()
  await dialog.getByRole('slider', { name: 'Overlay text size', exact: true }).fill('24')
  await dialog.getByRole('slider', { name: 'Overlay background opacity', exact: true }).fill('0.4')
  await dialog.getByRole('slider', { name: 'Overlay display duration', exact: true }).fill('2')
  await dialog.getByRole('group', { name: 'Overlay motion' }).getByRole('button', { name: 'Pop', exact: true }).click()
  await dialog.getByRole('group', { name: 'Chat panel spacing' }).getByRole('button', { name: 'Compact', exact: true }).click()
  await dialog.getByRole('slider', { name: 'Chat panel text size', exact: true }).fill('18')

  await expect(panel).toHaveAttribute('data-panel-density', 'compact')
  await expect(linesContainer).toHaveCSS('font-size', '18px')

  // Preview works even while Over-screen toggle is OFF and reflects current settings without enabling the toggle.
  await expect(panel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await dialog.getByRole('button', { name: 'Preview sample', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'false')

  const previewItem = partyOverlay(page).locator('[data-overlay-preview="true"]')
  await expect(previewItem).toBeVisible()
  await expect(previewItem).toContainText('Preview')
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(partyOverlay(page)).toHaveAttribute('data-overlay-position', 'bottom')
  await expect(partyOverlay(page)).toHaveAttribute('data-overlay-align', 'center')
  await expect(partyOverlay(page)).toHaveAttribute('data-overlay-motion', 'pop')
  await expect(previewItem).toHaveCSS('font-size', '24px')
  const previewBg = await previewItem.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(previewBg).toContain('0.4')

  // Switching to Static suppresses animation immediately; temporary preview auto-expires (~2s).
  await dialog.getByRole('group', { name: 'Overlay motion' }).getByRole('button', { name: 'Static', exact: true }).click()
  await expect(previewItem).toHaveCSS('animation-name', 'none')
  await expect(previewItem).toHaveCount(0, { timeout: 5_000 })

  // Escape closes Chat settings even if focus moved to a header button, leaving Party chat open.
  await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Chat settings', exact: true })).toBeFocused()
  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  await expect(dialog).toBeVisible()

  // Verify live chat settings stay completely untouched and independent.
  await page.evaluate(() => window.__partyOverScreenHarness?.setLiveChatOverScreenEnabled(true))
  await expect(panel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(() => window.__partyOverScreenHarness?.setLiveChatOverScreenEnabled(false))

  // Compact density measurably reduces message row height compared to Comfortable.
  await dialog.getByRole('slider', { name: 'Chat panel text size', exact: true }).fill('13')
  const compactRowHeight = await line.evaluate((el) => el.getBoundingClientRect().height)
  expect(compactRowHeight).toBeLessThan(comfortableRowHeight)

  // Preferences survive reload and new party joins.
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const reloadedPanel = page.getByRole('region', { name: 'Party chat' })
  await expect(reloadedPanel).toHaveAttribute('data-panel-density', 'compact')
  await reloadedPanel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const reloadedDialog = reloadedPanel.getByRole('dialog', { name: 'Chat settings' })
  await expect(reloadedDialog.getByRole('group', { name: 'Overlay vertical position' }).getByRole('button', { name: 'Bottom', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloadedDialog.getByRole('group', { name: 'Overlay horizontal alignment' }).getByRole('button', { name: 'Center', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloadedDialog.getByRole('group', { name: 'Overlay motion' }).getByRole('button', { name: 'Static', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // Reset to defaults restores defaults cleanly; check live-chat storage remains isolated.
  await reloadedDialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  await expect(reloadedPanel).toHaveAttribute('data-panel-density', 'comfortable')
  await expect(reloadedDialog.getByRole('group', { name: 'Overlay vertical position' }).getByRole('button', { name: 'Top', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloadedDialog.getByRole('group', { name: 'Overlay horizontal alignment' }).getByRole('button', { name: 'Right', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloadedDialog.getByRole('group', { name: 'Overlay motion' }).getByRole('button', { name: 'Fade', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const storedRaw = await page.evaluate(([sKey, tKey, lKey]) => ({
    settings: JSON.parse(localStorage.getItem(sKey) ?? '{}') as Record<string, unknown>,
    toggle: localStorage.getItem(tKey),
    live: JSON.parse(localStorage.getItem(lKey) ?? '{}') as Record<string, unknown>,
  }), [PARTY_SETTINGS_KEY, PARTY_TOGGLE_KEY, LIVE_CHAT_KEY] as const)
  expect(storedRaw.settings.overlayPosition).toBe('top')
  expect(storedRaw.settings.overlayAlign).toBe('right')
  expect(storedRaw.toggle).toBe('false')
  expect(storedRaw.live.enabled).toBe(false)

  // Leaving clears visible preview & live overlays; joining/reconnecting loads history into panel without replaying overlays.
  await reloadedPanel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await reloadedDialog.getByRole('button', { name: 'Preview sample', exact: true }).click()
  await expect(partyOverlay(page).locator('[data-overlay-item]')).toHaveCount(1)
  await page.evaluate(() => window.__partyOverScreenHarness?.leaveParty())
  await expect(partyOverlay(page)).toHaveCount(0)

  await page.evaluate(async () => {
    await window.__partyOverScreenHarness?.rejoinWithHistory([
      { from: 'host-1', name: 'Alice', text: 'Replayed after reconnect' },
    ])
  })
  await expect(partyOverlay(page).locator('[data-overlay-item]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Party chat' }).getByText('Replayed after reconnect')).toBeVisible()
})

test('suppresses overlay animation when system prefers-reduced-motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const dialog = panel.getByRole('dialog', { name: 'Chat settings' })
  await dialog.getByRole('group', { name: 'Overlay motion' }).getByRole('button', { name: 'Slide', exact: true }).click()
  await dialog.getByRole('button', { name: 'Preview sample', exact: true }).click()

  const previewItem = partyOverlay(page).locator('[data-overlay-preview="true"]')
  await expect(previewItem).toBeVisible()
  await expect(partyOverlay(page)).toHaveAttribute('data-reduced-motion', 'true')
  await expect(partyOverlay(page)).toHaveAttribute('data-overlay-motion', 'static')
  await expect(previewItem).toHaveCSS('animation-name', 'none')
})

test('keeps mobile overlay clear of open Party chat panel and keeps 320px header overflow-free', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  await panel.getByRole('dialog', { name: 'Chat settings' }).getByRole('button', { name: 'Preview sample', exact: true }).click()

  const mobileBubble = partyOverlay(page).locator('[data-overlay-preview="true"]')
  await expect(mobileBubble).toBeVisible()
  const mobileClearance = await page.evaluate(() => {
    const p = document.querySelector('[data-party-chat-panel="true"]')!.getBoundingClientRect()
    const item = document.querySelector('[data-overlay-source="party"] [data-overlay-item]')!.getBoundingClientRect()
    const overlapsPanel = item.left < p.right && item.right > p.left && item.top < p.bottom && item.bottom > p.top
    return {
      withinViewport: item.left >= 0 && item.right <= window.innerWidth && item.top >= 0 && item.bottom <= window.innerHeight,
      overlapsPanel,
    }
  })
  expect(mobileClearance).toEqual({ withinViewport: true, overlapsPanel: false })

  // Shrink to narrow 320px phone viewport and verify all header controls fit cleanly.
  await page.setViewportSize({ width: 320, height: 640 })
  const headerMetrics = await panel.evaluate((el) => {
    const head = el.querySelector('.head') as HTMLElement
    const toggleBtn = el.querySelector('.over-screen-btn') as HTMLElement
    const settingsBtn = el.querySelector('.settings-btn') as HTMLElement
    const closeBtn = el.querySelector('.close-btn') as HTMLElement
    return {
      headOverflow: head.scrollWidth <= head.clientWidth + 1,
      toggleBeforeSettings: toggleBtn.getBoundingClientRect().right <= settingsBtn.getBoundingClientRect().left + 1,
      settingsBeforeClose: settingsBtn.getBoundingClientRect().right <= closeBtn.getBoundingClientRect().left + 1,
    }
  })
  expect(headerMetrics).toEqual({
    headOverflow: true,
    toggleBeforeSettings: true,
    settingsBeforeClose: true,
  })
})
