import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

const HARNESS = '/tests/browser/fixtures/party-over-screen-harness.tsx'
const PARTY_SETTINGS_KEY = 'yt-client:party-chat-settings'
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

const pickMenuOption = async (
  page: Page,
  dialog: ReturnType<Page['getByRole']>,
  label: string,
  optionLabel: string,
) => {
  await dialog.getByRole('combobox', { name: label, exact: true }).click()
  const listbox = page.getByRole('listbox', { name: label, exact: true })
  await expect(listbox).toBeVisible()
  await listbox.getByRole('option', { name: optionLabel, exact: true }).click()
  await expect(listbox).toHaveCount(0)
}

test('delivers viewport overlays per viewer in a 3-participant party without affecting other viewers or YouTube live chat', async ({ context, page }) => {
  const channelName = `party-3p-${Date.now()}`
  const hostPage = page
  const guestAPage = await context.newPage()
  const guestBPage = await context.newPage()

  // The two messages must overlap through three tabs' UI interactions. Choose a fixed lifetime for
  // this delivery test so the first short message cannot expire while the other guest opens chat.
  await hostPage.addInitScript(key => {
    if (window !== top) return
    for (const viewer of ['host-1', 'guest-a']) {
      localStorage.setItem(`party-harness:${viewer}:${key}`, JSON.stringify({
        overScreen: { displayTimeMode: 'manual', displayTimeSec: 15 },
      }))
    }
  }, PARTY_SETTINGS_KEY)

  await mount(hostPage, { viewerId: 'host-1', viewerName: 'Alice', role: 'host', channelName })
  await mount(guestAPage, { viewerId: 'guest-a', viewerName: 'Bob', role: 'guest', channelName })
  await mount(guestBPage, { viewerId: 'guest-b', viewerName: 'Carol', role: 'guest', channelName })

  // Enable Over-screen messages for host and guest-a, leaving guest-b off.
  for (const p of [hostPage, guestAPage]) {
    await p.getByRole('button', { name: 'Party chat', exact: true }).click()
    const panel = p.getByRole('region', { name: 'Party chat' })
    await expect(panel.getByText('Said before the page showed it')).toBeVisible()
    await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
    await expect(panel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await panel.getByRole('button', { name: 'Close chat', exact: true }).click()
  }

  // Send message from host: once on guest-a overlay, as "You" on the host's own, and in the panel only for opted-out guest-b.
  await hostPage.evaluate(() => window.__partyOverScreenHarness?.clearSentFrames())
  await hostPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await hostPage.getByRole('textbox', { name: 'Party message', exact: true }).fill('Hello everyone!')
  await hostPage.getByRole('button', { name: 'Send message', exact: true }).click()
  await hostPage.getByRole('button', { name: 'Close chat', exact: true }).click()

  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]')).toHaveCount(1)
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]').first()).toContainText('Alice')
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]').first()).toContainText('Hello everyone!')
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]')).toHaveCount(1)
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]').first()).toContainText('You')
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]').first()).toContainText('Hello everyone!')
  await expect(partyOverlay(guestBPage).locator('[data-overlay-item]')).toHaveCount(0)

  await guestBPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(guestBPage.getByRole('region', { name: 'Party chat' }).getByText('Hello everyone!')).toBeVisible()
  await guestBPage.getByRole('button', { name: 'Close chat', exact: true }).click()

  // Message from guest-a appears once on opted-in host, on sender guest-a as "You", and not on opted-out guest-b.
  await guestAPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await guestAPage.getByRole('textbox', { name: 'Party message', exact: true }).fill('Loud and clear!')
  await guestAPage.getByRole('button', { name: 'Send message', exact: true }).click()

  await expect(partyOverlay(hostPage).locator('[data-overlay-item]')).toHaveCount(2)
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]').last()).toContainText('Bob')
  await expect(partyOverlay(hostPage).locator('[data-overlay-item]').last()).toContainText('Loud and clear!')
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]')).toHaveCount(2)
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]').last()).toContainText('You')
  await expect(partyOverlay(guestAPage).locator('[data-overlay-item]').last()).toContainText('Loud and clear!')
  await expect(partyOverlay(guestBPage).locator('[data-overlay-item]')).toHaveCount(0)

  // Toggling guest-a off stops local overlays immediately and leaves host's toggle untouched.
  const guestPanel = guestAPage.getByRole('region', { name: 'Party chat' })
  await guestPanel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await expect(guestPanel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await hostPage.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(hostPage.getByRole('region', { name: 'Party chat' }).getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await guestAPage.close()
  await guestBPage.close()
})

test('projects viewport overlays across scrolled pages, navigation, miniplayer, and fullscreen while staying beneath Party chat and clickable-through', async ({ page }) => {
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const dialog = panel.getByRole('dialog', { name: 'Chat settings' })
  await pickMenuOption(page, dialog, 'Text animation', 'Pop in')
  await page.keyboard.press('Escape')

  // Overlay layer stays non-interactive and stacked beneath the floating Party chat drawer.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Open panel viewport check', { name: 'Alice' })
  })
  const overlay = partyOverlay(page)
  const openBubble = overlay.locator('[data-overlay-item]', { hasText: 'Open panel viewport check' })
  await expect(openBubble).toHaveCount(1)
  await expect(overlay).toHaveCSS('pointer-events', 'none')
  await expect(openBubble).toHaveAttribute('data-overlay-animation', 'pop')

  const stackingMetrics = await page.evaluate(() => {
    const chatRoot = document.querySelector('[data-party-chat-root="true"]')!
    const ov = document.querySelector('[data-over-screen-overlay="true"][data-overlay-source="party"]')!
    const item = ov.querySelector('[data-overlay-item]')!.getBoundingClientRect()
    return {
      overlayZ: Number(getComputedStyle(ov).zIndex),
      chatZ: Number(getComputedStyle(chatRoot).zIndex),
      withinViewport: item.left >= 0 && item.right <= window.innerWidth && item.top >= 0 && item.bottom <= window.innerHeight,
    }
  })
  expect(stackingMetrics.withinViewport).toBe(true)
  expect(stackingMetrics.overlayZ).toBeLessThan(stackingMetrics.chatZ)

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
  const scrolledItem = overlay.locator('[data-overlay-item]', { hasText: 'Scrolled past player!' })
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
  await expect(overlay.locator('[data-overlay-item]', { hasText: 'On another FTube view!' })).toHaveCount(1)

  // Visible miniplayer keeps overlays active across the viewport.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('miniplayer')
    window.__partyOverScreenHarness?.emitPeerChat('guest-b', 'Miniplayer peer wave', { name: 'Carol' })
  })
  await expect(page.locator('[data-miniplayer-corners="true"]')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item]', { hasText: 'Miniplayer peer wave' })).toHaveCount(1)

  // Fullscreen mode portals overlays into the fullscreen root element cleanly.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('watch')
    window.__partyOverScreenHarness?.enterFullscreen()
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Fullscreen peer hello', { name: 'Alice' })
  })
  const fsItem = overlay.locator('[data-overlay-item]', { hasText: 'Fullscreen peer hello' })
  await expect(fsItem).toHaveCount(1)
  const fsMetrics = await page.evaluate(() => {
    const root = document.querySelector('[data-player-root]')!
    const ov = document.querySelector('[data-over-screen-overlay="true"][data-overlay-source="party"]')!
    const item = ov.querySelector('[data-overlay-item]')!.getBoundingClientRect()
    return {
      insideFullscreenRoot: root.contains(ov),
      withinViewport: item.left >= 0 && item.right <= window.innerWidth && item.top >= 0 && item.bottom <= window.innerHeight,
    }
  })
  expect(fsMetrics).toEqual({
    insideFullscreenRoot: true,
    withinViewport: true,
  })

  await page.evaluate(() => window.__partyOverScreenHarness?.exitFullscreen())
})

test('each new line counts once and shows once over the video, also in a room made anew (APP-2030)', async ({ page }) => {
  await mount(page)
  const toggle = page.getByRole('button', { name: /^Party chat/ })
  const unread = toggle.locator('.unread')
  const overVideo = partyOverlay(page).locator('[data-overlay-item]')
  await expect(unread).toHaveText('1')

  await toggle.click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await panel.getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await page.evaluate(() => window.__partyOverScreenHarness?.emitPeerBurst('guest-b', ['one', 'two']))
  await expect(overVideo).toHaveCount(2)
  await panel.getByRole('button', { name: 'Close chat', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(unread).toHaveCount(0)

  await page.evaluate(() => {
    window.__partyOverScreenHarness?.makeRoomAnew()
    window.__partyOverScreenHarness?.emitPeerBurst('guest-b', ['three', 'four'])
    window.__partyOverScreenHarness?.emitSelfChat('mine')
  })
  await expect(unread).toHaveText('2')
  await expect(overVideo.filter({ hasText: /three|four|mine/ })).toHaveCount(3)
  await expect(overVideo.filter({ hasText: /one|two/ })).toHaveCount(2)
})

test('supports all Live Chat over-screen options, preview-when-off, slow mode, avatars/usernames, Escape layering, reset, persistence, and leave cleanup', async ({ page }) => {
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })

  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('guest-b', 'Baseline line for compact spacing height check')
  })
  const linesContainer = panel.locator('.lines')
  const line = panel.locator('.line').last()
  const comfortableRowHeight = await line.evaluate((el) => el.getBoundingClientRect().height)

  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const dialog = panel.getByRole('dialog', { name: 'Chat settings' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')

  // Live animation & font sample previews inside Watch Together PreviewSelect menus, plus layered Escape.
  const textCombo = dialog.getByRole('combobox', { name: 'Text animation', exact: true })
  await textCombo.click()
  const textList = page.getByRole('listbox', { name: 'Text animation', exact: true })
  await expect(textList).toBeVisible()
  const textAnimations = await textList.locator('[data-preview-animation]').evaluateAll((els) =>
    els.map((el) => ({
      kind: el.getAttribute('data-preview-animation'),
      animationName: getComputedStyle(el).animationName,
    })),
  )
  expect(textAnimations.map((entry) => entry.kind)).toEqual(['scroll', 'shake', 'pop', 'bounce', 'fade'])
  expect(textAnimations.every((entry) => entry.animationName && entry.animationName !== 'none')).toBe(true)

  // First Escape closes only the combobox listbox and restores focus to its trigger; Chat settings stays open.
  await page.keyboard.press('Escape')
  await expect(textList).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(textCombo).toBeFocused()

  await pickMenuOption(page, dialog, 'Text animation', 'Shake')
  await pickMenuOption(page, dialog, 'Emoji-only animation', 'Shatter')
  await pickMenuOption(page, dialog, 'ALL CAPS', 'Pop in')
  await pickMenuOption(page, dialog, 'Questions', 'Fade')
  await pickMenuOption(page, dialog, 'Exclamations', 'Bounce')
  await pickMenuOption(page, dialog, 'Overlay font', 'Monospace')

  await dialog.getByRole('slider', { name: 'Font size', exact: true }).fill('36')
  await dialog.getByRole('slider', { name: 'Font size', exact: true }).dispatchEvent('input')
  await dialog.getByRole('group', { name: 'Message display time', exact: true }).getByRole('button', { name: 'Manual', exact: true }).click()
  await dialog.getByRole('slider', { name: 'Display duration', exact: true }).fill('4')
  await dialog.getByRole('slider', { name: 'Display duration', exact: true }).dispatchEvent('input')
  await dialog.getByRole('slider', { name: 'Overlay opacity', exact: true }).fill('0.8')
  await dialog.getByRole('slider', { name: 'Overlay opacity', exact: true }).dispatchEvent('input')
  await dialog.getByRole('slider', { name: 'Minimum time between messages', exact: true }).fill('1000')
  await dialog.getByRole('slider', { name: 'Minimum time between messages', exact: true }).dispatchEvent('input')

  // Configure panel spacing & font size too.
  await dialog.getByRole('group', { name: 'Chat panel spacing' }).getByRole('button', { name: 'Compact', exact: true }).click()
  await dialog.getByRole('slider', { name: 'Chat panel text size', exact: true }).fill('18')
  await dialog.getByRole('slider', { name: 'Chat panel text size', exact: true }).dispatchEvent('input')
  await expect(panel).toHaveAttribute('data-panel-density', 'compact')
  await expect(linesContainer).toHaveCSS('font-size', '18px')

  // Preview messages toggles cleanly even while Over-screen toggle is OFF and renders all 5 kinds without enabling toggle.
  const toggleBtn = panel.getByRole('button', { name: 'Over-screen messages', exact: true })
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false')
  const previewBtn = dialog.getByRole('button', { name: 'Preview messages', exact: true })
  await previewBtn.click()
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(dialog.getByRole('button', { name: 'Stop preview', exact: true })).toHaveAttribute('aria-pressed', 'true')

  const overlay = partyOverlay(page)
  await expect(overlay).toBeVisible()
  await expect(overlay).toHaveAttribute('data-font-family', 'mono')
  await expect(overlay).toHaveAttribute('data-text-animation', 'shake')
  await expect(overlay).toHaveAttribute('data-emoji-animation', 'shatter')
  await expect(overlay.locator('[data-overlay-preview="true"]')).toHaveCount(5)
  await expect(overlay.locator('[data-overlay-kind="normal"][data-overlay-animation="shake"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="caps"][data-overlay-animation="pop"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="question"][data-overlay-animation="fade"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="exclamation"][data-overlay-animation="bounce"]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-kind="emoji-only"][data-overlay-animation="shatter"]')).toHaveCount(1)

  const normalPreview = overlay.locator('[data-overlay-kind="normal"]').first()
  await expect(normalPreview).toHaveCSS('font-size', '36px')
  const emojiPreview = overlay.locator('[data-overlay-kind="emoji-only"]').first()
  await expect(emojiPreview).toHaveCSS('font-size', '54px')

  // Uncheck Show avatars, Show usernames, Style by message type, and Enlarge emoji-only messages.
  await dialog.getByLabel('Show avatars', { exact: true }).uncheck()
  await dialog.getByLabel('Show usernames', { exact: true }).uncheck()
  await expect(normalPreview.locator('.overlay-avatar')).toHaveCount(0)
  await expect(normalPreview.locator('.overlay-author')).toHaveCount(0)
  await expect(emojiPreview.locator('.overlay-author')).toHaveCount(0)

  await dialog.getByLabel('Show avatars', { exact: true }).check()
  await dialog.getByLabel('Show usernames', { exact: true }).check()
  await expect(normalPreview.locator('img.overlay-avatar')).toHaveCount(1)
  await expect(normalPreview.locator('.overlay-author')).toHaveText('Viewer')

  await dialog.getByLabel('Style by message type', { exact: true }).uncheck()
  await expect(dialog.getByLabel('Questions', { exact: true })).toHaveCount(0)
  await dialog.getByLabel('Enlarge emoji-only messages', { exact: true }).uncheck()
  await expect(overlay.locator('[data-overlay-kind="question"]').last()).toHaveAttribute('data-overlay-animation', 'shake')
  await expect(overlay.locator('[data-overlay-kind="emoji-only"]').last()).toHaveCSS('font-size', '36px')
  await dialog.getByRole('button', { name: 'Stop preview', exact: true }).click()
  await expect(overlay).toHaveCount(0)

  // Live burst respects Client slow mode (1s drops back-to-back peer frame), while first renders with fallback avatar.
  await toggleBtn.click()
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerBurst('guest-b', ['First in burst!', 'Second skipped by slow mode'], { name: 'Carol' })
  })
  const firstBurstItem = overlay.locator('[data-overlay-item]', { hasText: 'First in burst!' })
  await expect(firstBurstItem).toHaveCount(1)
  await expect(firstBurstItem.locator('.overlay-avatar.fallback')).toHaveText('C')
  await expect(firstBurstItem.locator('.overlay-author')).toHaveText('Carol')
  await expect(overlay.locator('[data-overlay-item]', { hasText: 'Second skipped by slow mode' })).toHaveCount(0)

  // Compact panel row height check & Live Chat settings isolation.
  await dialog.getByRole('slider', { name: 'Chat panel text size', exact: true }).fill('13')
  await dialog.getByRole('slider', { name: 'Chat panel text size', exact: true }).dispatchEvent('input')
  const compactRowHeight = await line.evaluate((el) => el.getBoundingClientRect().height)
  expect(compactRowHeight).toBeLessThan(comfortableRowHeight)

  // Escape closes Chat settings dialog and returns focus to Chat settings trigger, keeping Party chat open.
  await toggleBtn.focus()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Chat settings', exact: true })).toBeFocused()

  // Live Chat storage remains independent.
  await page.evaluate(() => window.__partyOverScreenHarness?.setLiveChatOverScreenEnabled(false))
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')

  // Reload persists all unified settings cleanly.
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const reloadedPanel = page.getByRole('region', { name: 'Party chat' })
  await expect(reloadedPanel).toHaveAttribute('data-panel-density', 'compact')
  await expect(reloadedPanel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await reloadedPanel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const reloadedDialog = reloadedPanel.getByRole('dialog', { name: 'Chat settings' })
  await expect(reloadedDialog.getByRole('combobox', { name: 'Text animation', exact: true })).toHaveAttribute('data-value', 'shake')
  await expect(reloadedDialog.getByRole('combobox', { name: 'Overlay font', exact: true })).toHaveAttribute('data-value', 'mono')
  await expect(reloadedDialog.getByLabel('Style by message type', { exact: true })).not.toBeChecked()
  await expect(reloadedDialog.getByLabel('Enlarge emoji-only messages', { exact: true })).not.toBeChecked()

  // Reset restores defaults without disturbing Over-screen toggle, leaving Live Chat settings intact.
  await reloadedDialog.getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  await expect(reloadedPanel).toHaveAttribute('data-panel-density', 'comfortable')
  await expect(reloadedDialog.getByRole('combobox', { name: 'Text animation', exact: true })).toHaveAttribute('data-value', 'scroll')
  await expect(reloadedDialog.getByRole('combobox', { name: 'Emoji-only animation', exact: true })).toHaveAttribute('data-value', 'burst')
  await expect(reloadedDialog.getByRole('combobox', { name: 'Overlay font', exact: true })).toHaveAttribute('data-value', 'system')
  await expect(reloadedDialog.getByLabel('Style by message type', { exact: true })).toBeChecked()
  await expect(reloadedDialog.getByLabel('Enlarge emoji-only messages', { exact: true })).toBeChecked()

  const storedRaw = await page.evaluate(([sKey, lKey]) => ({
    settings: JSON.parse(localStorage.getItem(sKey) ?? '{}') as { overScreen?: Record<string, unknown> },
    live: JSON.parse(localStorage.getItem(lKey) ?? '{}') as Record<string, unknown>,
  }), [PARTY_SETTINGS_KEY, LIVE_CHAT_KEY] as const)
  expect(storedRaw.settings.overScreen?.textAnimation).toBe('scroll')
  expect(storedRaw.settings.overScreen?.enabled).toBe(true)
  expect(storedRaw.live.enabled).toBe(false)

  // Leaving clears visible preview & live overlays.
  await reloadedDialog.getByRole('button', { name: 'Preview messages', exact: true }).click()
  await expect(partyOverlay(page).locator('[data-overlay-item]')).toHaveCount(5)
  await page.evaluate(() => window.__partyOverScreenHarness?.leaveParty())
  await expect(partyOverlay(page)).toHaveCount(0)
})

test('respects prefers-reduced-motion across Watch Together previews and keeps 390px and 320px layouts overflow-free', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await panel.getByRole('button', { name: 'Chat settings', exact: true }).click()
  const dialog = panel.getByRole('dialog', { name: 'Chat settings' })

  await dialog.getByRole('combobox', { name: 'Text animation', exact: true }).click()
  const textList = page.getByRole('listbox', { name: 'Text animation', exact: true })
  const reducedNames = await textList.locator('[data-preview-animation]').evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).animationName),
  )
  expect(reducedNames).toEqual(['none', 'none', 'none', 'none', 'none'])
  await page.keyboard.press('Escape')

  await dialog.getByRole('button', { name: 'Preview messages', exact: true }).click()
  const overlay = partyOverlay(page)
  const previewBubbles = overlay.locator('[data-overlay-preview="true"]')
  await expect(previewBubbles).toHaveCount(5)

  const mobileBoxes = await previewBubbles.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return {
        kind: el.getAttribute('data-overlay-kind'),
        withinViewport: r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1,
      }
    }),
  )
  expect(mobileBoxes.every((b) => b.withinViewport)).toBe(true)

  // Shrink to 320px phone viewport and verify header controls & settings form fit without horizontal overflow.
  await page.setViewportSize({ width: 320, height: 640 })
  const overflowMetrics = await panel.evaluate((el) => {
    const head = el.querySelector('.head') as HTMLElement
    const body = el.querySelector('.settings-body') as HTMLElement
    const toggleBtn = el.querySelector('.over-screen-btn') as HTMLElement
    const settingsBtn = el.querySelector('.settings-btn') as HTMLElement
    const closeBtn = el.querySelector('.close-btn') as HTMLElement
    return {
      headOverflow: head.scrollWidth <= head.clientWidth + 1,
      bodyOverflow: body.scrollWidth <= body.clientWidth + 1,
      toggleBeforeSettings: toggleBtn.getBoundingClientRect().right <= settingsBtn.getBoundingClientRect().left + 1,
      settingsBeforeClose: settingsBtn.getBoundingClientRect().right <= closeBtn.getBoundingClientRect().left + 1,
    }
  })
  expect(overflowMetrics).toEqual({
    headOverflow: true,
    bodyOverflow: true,
    toggleBeforeSettings: true,
    settingsBeforeClose: true,
  })
})
