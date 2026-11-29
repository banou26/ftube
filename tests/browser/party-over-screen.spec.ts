import { expect, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

const HARNESS = '/tests/browser/fixtures/party-over-screen-harness.tsx'
const PARTY_TOGGLE_KEY = 'yt-client:party-over-screen'
const LIVE_CHAT_KEY = 'yt-client:over-screen-messages'

const mount = async (page: import('@playwright/test').Page) => {
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountPartyOverScreenHarness: () => Promise<void> }
    await mod.mountPartyOverScreenHarness()
  }, HARNESS)
  await expect(page.locator('[data-party-over-screen-harness]')).toBeVisible()
}

test('toggles personal Party over-screen setting independently of live chat and projects peer live messages once with sender name', async ({ page }) => {
  await mount(page)
  const partyBtn = page.getByRole('button', { name: 'Party chat', exact: true })
  await partyBtn.click()

  const panel = page.getByRole('region', { name: 'Party chat' })
  await expect(panel).toBeVisible()
  // Join history is in the panel but never projected onto the overlay.
  await expect(panel.getByText('History before join')).toBeVisible()

  const partyToggle = panel.getByRole('button', { name: 'Over-screen messages', exact: true })
  await expect(partyToggle).toHaveAttribute('aria-pressed', 'false')

  // Enabling the personal toggle stays local, persists, and leaves live chat's toggle untouched.
  await page.evaluate(() => window.__partyOverScreenHarness?.clearSentFrames())
  await partyToggle.click()
  await expect(partyToggle).toHaveAttribute('aria-pressed', 'true')
  const stored = await page.evaluate(([pKey, lKey]) => ({
    party: localStorage.getItem(pKey),
    live: JSON.parse(localStorage.getItem(lKey) ?? '{}').enabled ?? null,
    sent: window.__partyOverScreenHarness?.sentFrames() ?? [],
  }), [PARTY_TOGGLE_KEY, LIVE_CHAT_KEY] as const)
  expect(stored.party).toBe('true')
  expect(stored.live).not.toBe(true)
  expect(stored.sent).toEqual([])

  // Flipping live chat's over-screen setting does not flip Party chat's toggle.
  await page.evaluate(() => window.__partyOverScreenHarness?.setLiveChatOverScreenEnabled(true))
  await expect(partyToggle).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => window.__partyOverScreenHarness?.setLiveChatOverScreenEnabled(false))
  await expect(partyToggle).toHaveAttribute('aria-pressed', 'true')

  // Reopening after reload preserves the personal Party toggle.
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const reopenedPanel = page.getByRole('region', { name: 'Party chat' })
  await expect(reopenedPanel.getByRole('button', { name: 'Over-screen messages', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // Closing the panel enables overlays for NEW incoming peer messages.
  await reopenedPanel.getByRole('button', { name: 'Close chat', exact: true }).click()
  await expect(reopenedPanel).toHaveCount(0)

  const overlay = page.locator('[data-over-screen-overlay="true"][data-overlay-source="party"]')
  await expect(overlay).toBeVisible()

  // Own message & replayed reconnect history stay out of the overlay.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitSelfChat('My own message stays in panel')
    window.__partyOverScreenHarness?.emitPeerChat('peer-2', 'Replayed history stays in panel', { name: 'Bob', replayed: true })
    window.__partyOverScreenHarness?.emitPeerChat('peer-2', 'Live peer hello!', { name: 'Bob' })
  })

  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(1)
  const item = overlay.locator('[data-overlay-item]').first()
  await expect(item).toContainText('Bob')
  await expect(item).toContainText('Live peer hello!')
  expect(await overlay.locator('[data-overlay-item]', { hasText: 'My own message stays in panel' }).count()).toBe(0)
  expect(await overlay.locator('[data-overlay-item]', { hasText: 'Replayed history stays in panel' }).count()).toBe(0)

  // Opening Party chat hides active overlays; messages received while open stay out even after closing again.
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Sent while panel open')
  })
  await expect(page.getByRole('region', { name: 'Party chat' }).getByText('Sent while panel open')).toBeVisible()
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  // Closing resumes overlays ONLY for newly arriving messages.
  await page.getByRole('region', { name: 'Party chat' }).getByRole('button', { name: 'Close chat', exact: true }).click()
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('host-1', 'Fresh after close')
  })
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-item]').first()).toContainText('Alice')
  await expect(overlay.locator('[data-overlay-item]').first()).toContainText('Fresh after close')
})

test('follows shared video into miniplayer, stays clear of captions/controls, handles bursts and long messages, and clears on leave or unrelated video', async ({ page }) => {
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  await page.getByRole('region', { name: 'Party chat' }).getByRole('button', { name: 'Over-screen messages', exact: true }).click()
  await page.getByRole('region', { name: 'Party chat' }).getByRole('button', { name: 'Close chat', exact: true }).click()

  // Existing over-screen style settings apply (fontFamily + opacity + textAnimation), and live chat slow mode never drops Party messages.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.updateOverScreenStyle({
      fontFamily: 'mono',
      opacity: 0.7,
      textAnimation: 'pop',
      styleByType: false,
      fontSizePx: 26,
      slowModeMs: 3_000,
    })
  })

  const overlay = page.locator('[data-over-screen-overlay="true"][data-overlay-source="party"]')
  await expect(overlay).toHaveAttribute('data-font-family', 'mono')
  await expect(overlay).toHaveAttribute('data-text-animation', 'pop')
  const opacity = await overlay.evaluate(el => Number(getComputedStyle(el).opacity))
  expect(opacity).toBeCloseTo(0.7, 2)

  // Burst on watch player caps simultaneous visible items (<= 6) and clears both captions and bottom controls.
  await page.evaluate(() => {
    const lines = Array.from({ length: 10 }, (_, idx) => `Watch burst line ${idx + 1}`)
    window.__partyOverScreenHarness?.emitPeerBurst('peer-3', lines, { name: 'Carol' })
  })
  const watchItems = overlay.locator('[data-overlay-item]')
  await expect.poll(() => watchItems.count()).toBeGreaterThan(0)
  expect(await watchItems.count()).toBeLessThanOrEqual(6)

  const watchClearance = await page.evaluate(() => {
    const surface = document.querySelector('[data-player-surface]')!.getBoundingClientRect()
    const captions = document.querySelector('[data-caption-window], .caption-sample')!.getBoundingClientRect()
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const bubbles = [...document.querySelectorAll('[data-overlay-source="party"] [data-overlay-item]')].map(el => el.getBoundingClientRect())
    return bubbles.map((box) => ({
      withinSurface: box.left >= surface.left - 1 && box.right <= surface.right + 1 && box.top >= surface.top - 1 && box.bottom <= surface.bottom + 1,
      aboveCaptions: box.bottom <= captions.top + 1,
      aboveControls: box.bottom <= bar.top + 1,
    }))
  })
  expect(watchClearance.length).toBeGreaterThan(0)
  for (const check of watchClearance) {
    expect(check).toEqual({ withinSurface: true, aboveCaptions: true, aboveControls: true })
  }

  // Dragging captions to the middle of the player moves the Party overlay zone clear of mid-screen captions too.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setCaptionPosition({ x: 0.5, y: 0.5 })
    window.__partyOverScreenHarness?.emitPeerChat('peer-3', 'Mid-caption check', { name: 'Carol' })
  })
  const midCaptionBubble = overlay.locator('[data-overlay-item]', { hasText: 'Mid-caption check' })
  await expect(midCaptionBubble).toHaveCount(1)
  const midClearance = await page.evaluate(() => {
    const surface = document.querySelector('[data-player-surface]')!.getBoundingClientRect()
    const captions = document.querySelector('[data-caption-window], .caption-sample')!.getBoundingClientRect()
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const items = [...document.querySelectorAll('[data-overlay-source="party"] [data-overlay-item]')]
    const box = items[items.length - 1]!.getBoundingClientRect()
    const overlapsCaptions = !(box.bottom <= captions.top + 1 || box.top >= captions.bottom - 1)
    return {
      withinSurface: box.left >= surface.left - 1 && box.right <= surface.right + 1 && box.top >= surface.top - 1 && box.bottom <= surface.bottom + 1,
      overlapsCaptions,
      aboveControls: box.bottom <= bar.top + 1,
    }
  })
  expect(midClearance).toEqual({ withinSurface: true, overlapsCaptions: false, aboveControls: true })
  await page.evaluate(() => window.__partyOverScreenHarness?.setCaptionPosition(undefined))

  // Long message fits cleanly inside overlay while Party chat keeps the full untruncated text.
  const longText = Array.from({ length: 16 }, (_, i) => `segment${i + 1}-explanatory-detail`).join(' ')
  await page.evaluate((text) => {
    window.__partyOverScreenHarness?.emitPeerChat('peer-3', text, { name: 'Carol' })
  }, longText)

  const longBubble = overlay.locator('[data-overlay-item]', { hasText: 'segment1-' })
  await expect(longBubble).toHaveCount(1)
  const longCheck = await longBubble.evaluate((el) => {
    const zone = document.querySelector('[data-party-over-screen-zone]')!.getBoundingClientRect()
    const surface = document.querySelector('[data-player-surface]')!.getBoundingClientRect()
    const last = el.getBoundingClientRect()
    const text = el.textContent ?? ''
    return {
      text,
      fitsHorizontal: last.left >= surface.left - 1 && last.right <= surface.right + 1,
      fitsZoneVertical: last.top >= zone.top - 1 && last.bottom <= zone.bottom + 1,
    }
  })
  expect(longCheck.fitsHorizontal).toBe(true)
  expect(longCheck.fitsZoneVertical).toBe(true)
  expect(longCheck.text.endsWith('…')).toBe(true)

  // Verify full untruncated message is readable in Party chat, then close chat again.
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Party chat' }).getByText(longText)).toBeVisible()
  await page.getByRole('region', { name: 'Party chat' }).getByRole('button', { name: 'Close chat', exact: true }).click()

  // Switch to visible miniplayer (400x225): follows shared video, caps burst <= 3, and clears corners + bar + docked captions.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('miniplayer')
  })
  await expect(page.locator('[data-miniplayer-corners="true"]')).toBeVisible()

  await page.evaluate(() => {
    const lines = Array.from({ length: 6 }, (_, idx) => `Mini burst line ${idx + 1}`)
    window.__partyOverScreenHarness?.emitPeerBurst('peer-4', lines, { name: 'Dave' })
  })
  const miniItems = overlay.locator('[data-overlay-item]')
  await expect.poll(() => miniItems.count()).toBeGreaterThan(0)
  expect(await miniItems.count()).toBeLessThanOrEqual(3)

  const miniClearance = await page.evaluate(() => {
    const surface = document.querySelector('[data-player-surface]')!.getBoundingClientRect()
    const expand = document.querySelector('[data-miniplayer-corners] .expand')!.getBoundingClientRect()
    const close = document.querySelector('[data-miniplayer-corners] .close')!.getBoundingClientRect()
    const captions = document.querySelector('[data-caption-window], .caption-sample')!.getBoundingClientRect()
    const bar = document.querySelector('[data-player-surface] .bar')!.getBoundingClientRect()
    const bubbles = [...document.querySelectorAll('[data-overlay-source="party"] [data-overlay-item]')].map(el => el.getBoundingClientRect())
    return bubbles.map((box) => ({
      withinSurface: box.left >= surface.left - 1 && box.right <= surface.right + 1 && box.top >= surface.top - 1 && box.bottom <= surface.bottom + 1,
      belowExpandCorner: box.top >= expand.bottom - 1,
      belowCloseCorner: box.top >= close.bottom - 1,
      aboveCaptions: box.bottom <= captions.top + 1,
      aboveControls: box.bottom <= bar.top + 1,
    }))
  })
  expect(miniClearance.length).toBeGreaterThan(0)
  for (const check of miniClearance) {
    expect(check).toEqual({
      withinSurface: true,
      belowExpandCorner: true,
      belowCloseCorner: true,
      aboveCaptions: true,
      aboveControls: true,
    })
  }

  // Unrelated video stays overlay-free while saving messages to Party chat.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('unrelated')
    window.__partyOverScreenHarness?.emitPeerChat('peer-4', 'Unrelated route message')
  })
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  // Hidden / offscreen player also stays overlay-free while messages remain in Party chat.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('hidden')
    window.__partyOverScreenHarness?.emitPeerChat('peer-4', 'Hidden player message')
  })
  await expect(page.locator('[data-no-player]')).toBeVisible()
  await expect(overlay).toHaveCount(0)

  // Returning to shared watch video leaves old unrelated/hidden messages in chat and shows new ones (including emoji-only with sender name); leaving party clears overlays.
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.setPlayerMode('watch')
  })
  await expect(overlay).toBeVisible()
  await page.evaluate(() => {
    window.__partyOverScreenHarness?.emitPeerChat('peer-4', '🔥🔥')
  })
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(1)
  await expect(overlay.locator('[data-overlay-item]').first()).toContainText('Dave')
  await expect(overlay.locator('[data-overlay-item]').first()).toContainText('🔥🔥')

  await page.evaluate(() => window.__partyOverScreenHarness?.leaveParty())
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)
})

test('keeps Party chat header toggle layout within a narrow 320px phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await mount(page)
  await page.getByRole('button', { name: 'Party chat', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Party chat' })
  await expect(panel).toBeVisible()
  const metrics = await panel.evaluate((el) => {
    const head = el.querySelector('.head') as HTMLElement
    const btn = el.querySelector('.over-screen-btn') as HTMLElement
    const close = el.querySelector('.close-btn') as HTMLElement
    return {
      headOverflow: head.scrollWidth <= head.clientWidth + 1,
      toggleInside: btn.getBoundingClientRect().right <= close.getBoundingClientRect().left + 1,
    }
  })
  expect(metrics).toEqual({ headOverflow: true, toggleInside: true })
})
