import { expect, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

const HARNESS = '/tests/browser/fixtures/fullscreen-view-harness.tsx'

test('toggles fullscreen action buttons setting in Player customization with persistence and reset', async ({ page }) => {
  await page.goto('/settings?section=customization&tab=player')
  const section = page.getByRole('region', { name: 'Player customization' })
  await expect(section).toBeVisible({ timeout: 30_000 })

  const toggle = section.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })
  await expect(toggle).toBeChecked()

  await toggle.uncheck()
  await expect(toggle).not.toBeChecked()

  await page.reload()
  const reloadedToggle = page.getByRole('region', { name: 'Player customization' })
    .getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })
  await expect(reloadedToggle).not.toBeChecked()

  const storedOff = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').showFullscreenActions)
  expect(storedOff).toBe(false)

  await page.getByRole('region', { name: 'Player customization' }).getByRole('button', { name: 'Reset player controls' }).click()
  await expect(reloadedToggle).toBeChecked()

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(reloadedToggle).not.toBeChecked()
})

test('hides .fs-actions pill in FullscreenView when disabled while keeping title and More videos', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenViewHarness: () => void }
    mod.mountFullscreenViewHarness()
  }, HARNESS)

  const player = page.locator('[data-fullscreen-view-harness]')
  await expect(player.locator('.fs-top')).toContainText('Fullscreen Harness Video Title')
  await expect(player.getByRole('button', { name: 'More videos' })).toBeVisible()

  // This video has recommendations and no chat, so the side panel opens on Suggestions.
  await expect(player.locator('.fs-actions')).toBeVisible()
  const actions = ['Like', 'Dislike', 'Suggestions', 'Comments', 'Share', 'Save']
  for (const label of actions) {
    await expect(player.locator('.fs-actions').getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  await expect(player.locator('.fs-actions button')).toHaveCount(actions.length)

  // Turning showFullscreenActions off hides .fs-actions immediately while keeping title and More videos
  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(false)
  }, HARNESS)

  await expect(player.locator('.fs-actions')).toHaveCount(0)
  await expect(player.locator('.fs-top')).toContainText('Fullscreen Harness Video Title')
  await expect(player.getByRole('button', { name: 'More videos' })).toBeVisible()

  // Turning showFullscreenActions back on restores .fs-actions
  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(true)
  }, HARNESS)

  await expect(player.locator('.fs-actions')).toBeVisible()
  await expect(player.locator('.fs-actions').getByRole('button', { name: 'Share' })).toBeVisible()
})

test('shows .fs-actions and CommentsPanel in fullscreen theater mode when enabled without fullscreen-only overlays', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenTheaterHarness: (enabled?: boolean) => void }
    mod.mountFullscreenTheaterHarness(true)
  }, HARNESS)

  const player = page.locator('[data-fullscreen-theater-harness]')
  await expect(player.locator('.fs-actions')).toBeVisible()
  for (const label of ['Like', 'Dislike', 'Comments', 'Share', 'Save']) {
    await expect(player.locator('.fs-actions').getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  await expect(player.locator('.fs-top')).toHaveCount(0)
  await expect(player.getByRole('button', { name: 'More videos' })).toHaveCount(0)

  // Clicking Comments opens and closes CommentsPanel inside .side-panel
  const commentsButton = player.locator('.fs-actions').getByRole('button', { name: 'Comments', exact: true })
  await commentsButton.click()
  const commentsPanel = player.getByRole('complementary', { name: 'Comments', exact: true })
  await expect(commentsPanel).toBeVisible()
  await expect(commentsButton).toHaveAttribute('aria-pressed', 'true')

  // Wheel events over the surface stay unhandled so the watch page still scrolls in fullscreen theater
  const wheelPrevented = await player.locator('[data-player-surface]').evaluate((surface) => {
    const rect = surface.getBoundingClientRect()
    const event = new WheelEvent('wheel', {
      deltaY: 120,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      bubbles: true,
      cancelable: true,
    })
    surface.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(wheelPrevented).toBe(false)

  await commentsButton.click()
  await expect(commentsPanel).toHaveCount(0)
  await expect(commentsButton).toHaveAttribute('aria-pressed', 'false')

  // Reopen Comments, then verify disabling showFullscreenActions hides both .fs-actions and the open panel
  await commentsButton.click()
  await expect(commentsPanel).toBeVisible()

  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(false)
  }, HARNESS)
  await expect(player.locator('.fs-actions')).toHaveCount(0)
  await expect(commentsPanel).toHaveCount(0)

  // Re-enable setting, reopen Comments, and verify leaving fullscreen theater also removes pill and panel
  await page.evaluate(async (path) => {
    const mod = await import(path) as { setShowFullscreenActions: (enabled: boolean) => void }
    mod.setShowFullscreenActions(true)
  }, HARNESS)
  await expect(player.locator('.fs-actions')).toBeVisible()
  await player.locator('.fs-actions').getByRole('button', { name: 'Comments', exact: true }).click()
  await expect(commentsPanel).toBeVisible()

  await page.evaluate(async (path) => {
    const mod = await import(path) as { setFullscreenTheater: (enabled: boolean) => void }
    mod.setFullscreenTheater(false)
  }, HARNESS)
  await expect(player.locator('.fs-actions')).toHaveCount(0)
  await expect(commentsPanel).toHaveCount(0)
})

test('portals ShareDialog and NewPlaylistDialog out of PlayerFrame and stacks seekbar preview above .fs-actions', async ({ page }) => {
  await page.route('https://i.ytimg.com/**', route =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"/>' }))
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenTheaterHarness: (opts: { enabled?: boolean, signedIn?: boolean, withControls?: boolean }) => void }
    mod.mountFullscreenTheaterHarness({ enabled: true, signedIn: true, withControls: true })
  }, HARNESS)

  const player = page.locator('[data-fullscreen-theater-harness]')
  await expect(player.locator('.fs-actions')).toBeVisible()

  // Share dialog from FullscreenActions must portal to document.body outside PlayerFrame's stacking context
  await player.locator('.fs-actions').getByRole('button', { name: 'Share', exact: true }).click()
  const shareDialog = page.getByRole('dialog', { name: 'Share' })
  await expect(shareDialog).toBeVisible()
  expect(await shareDialog.evaluate(el => !el.closest('[data-player-frame]') && el.parentElement?.parentElement === document.body)).toBe(true)
  await shareDialog.getByRole('button', { name: 'Close' }).click()
  await expect(shareDialog).toHaveCount(0)

  // Save -> Create new playlist must portal NewPlaylistDialog to document.body outside PlayerFrame's stacking context
  await player.locator('.fs-actions').getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Create new playlist' }).click()
  const playlistDialog = page.getByRole('dialog', { name: 'New playlist' })
  await expect(playlistDialog).toBeVisible()
  expect(await playlistDialog.evaluate(el => !el.closest('[data-player-frame]') && el.parentElement?.parentElement === document.body)).toBe(true)
  await playlistDialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(playlistDialog).toHaveCount(0)

  // Hovering the right side of the seekbar keeps .preview above .fs-actions
  const railBox = (await player.locator('.rail').boundingBox())!
  await page.mouse.move(railBox.x + railBox.width * 0.92, railBox.y + railBox.height / 2)
  await expect(player.locator('.preview')).toBeVisible()
  const hitPreviewFirst = await player.evaluate((root) => {
    const preview = root.querySelector('.preview') as HTMLElement
    const actions = root.querySelector('.fs-actions') as HTMLElement
    const pRect = preview.getBoundingClientRect()
    const aRect = actions.getBoundingClientRect()
    const left = Math.max(pRect.left, aRect.left)
    const right = Math.min(pRect.right, aRect.right)
    const top = Math.max(pRect.top, aRect.top)
    const bottom = Math.min(pRect.bottom, aRect.bottom)
    if (right <= left || bottom <= top) return { overlaps: false, onTop: true }
    const cx = (left + right) / 2
    const cy = (top + bottom) / 2
    preview.style.pointerEvents = 'auto'
    const topEl = document.elementFromPoint(cx, cy)
    preview.style.pointerEvents = ''
    return {
      overlaps: true,
      onTop: preview.contains(topEl),
      fsActionsZ: getComputedStyle(actions).zIndex,
    }
  })
  expect(hitPreviewFirst.overlaps).toBe(true)
  expect(hitPreviewFirst.onTop).toBe(true)
})

test('supports Shift+click quick share by default and flips Share behavior when Quick share button is enabled', async ({ page }) => {
  await page.addInitScript(() => {
    const copiedTexts: string[] = []
    Object.assign(window, { __copiedTexts: copiedTexts })
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      configurable: true,
      get: () => ({
        writeText: async (text: string) => {
          copiedTexts.push(text)
        },
      }),
    })
  })
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenViewHarness: () => void }
    mod.mountFullscreenViewHarness()
  }, HARNESS)

  const player = page.locator('[data-fullscreen-view-harness]')
  const shareBtn = player.locator('.fs-actions').getByRole('button', { name: 'Share', exact: true })
  await expect(shareBtn).toHaveAttribute('title', 'Share (Shift+click to copy link)')
  await expect(shareBtn).not.toHaveAttribute('data-quick-share', 'true')

  // Default mode: Shift+click copies the watch URL directly without opening the Share dialog
  await shareBtn.click({ modifiers: ['Shift'] })
  await expect(shareBtn).toHaveAttribute('title', 'Link copied')
  await expect(page.getByText('Link copied to clipboard', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Share' })).toHaveCount(0)
  const expectedUrl = 'https://ftube.fkn.app/watch?v=fs-harness-video'
  expect(await page.evaluate(() => (window as unknown as { __copiedTexts: string[] }).__copiedTexts)).toEqual([expectedUrl])

  // Default mode: normal click still opens the Share dialog
  await shareBtn.click()
  const dialog = page.getByRole('dialog', { name: 'Share' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.goto('/settings?section=privacy')
  const quickShareToggle = page.getByRole('checkbox', { name: 'Quick share button', exact: true })
  await expect(quickShareToggle).not.toBeChecked()
  await quickShareToggle.check()
  await expect(quickShareToggle).toBeChecked()

  // Remount harness: normal click now copies directly, Shift+click opens the Share dialog
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountFullscreenViewHarness: () => void }
    mod.mountFullscreenViewHarness()
  }, HARNESS)

  const shareBtnQuick = player.locator('.fs-actions').getByRole('button', { name: 'Share', exact: true })
  await expect(shareBtnQuick).toHaveAttribute('data-quick-share', 'true')
  await expect(shareBtnQuick).toHaveAttribute('title', 'Quick share (copy link; Shift+click for Share)')

  await shareBtnQuick.click()
  await expect(shareBtnQuick).toHaveAttribute('title', 'Link copied')
  await expect(page.getByText('Link copied to clipboard', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Share' })).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __copiedTexts: string[] }).__copiedTexts)).toEqual([expectedUrl])

  await shareBtnQuick.click({ modifiers: ['Shift'] })
  await expect(page.getByRole('dialog', { name: 'Share' })).toBeVisible()
})

test('Like signed out says what it needs over the full screen, which the Sign in beside it leaves so its window is visible', async ({ page }) => {
  await page.goto('/privacy')
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.engine), { timeout: 90_000 }).toBe('ready')
  test.skip(!(await page.evaluate(() => document.fullscreenEnabled)), 'fullscreen disabled in this browser context')

  await page.evaluate(async (path) => {
    window.open = () => null
    const mod = await import(path) as { mountFullscreenViewHarness: () => void }
    mod.mountFullscreenViewHarness()
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Enter fullscreen harness'
    button.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647'
    button.onclick = () => {
      const target = document.querySelector('[data-fullscreen-view-harness]')
      void target?.requestFullscreen()
    }
    document.body.appendChild(button)
  }, HARNESS)

  await page.getByRole('button', { name: 'Enter fullscreen harness' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement?.hasAttribute('data-fullscreen-view-harness')))).toBe(true)
  await page.evaluate(() => {
    for (const button of document.querySelectorAll('button')) {
      if (button.textContent === 'Enter fullscreen harness') button.remove()
    }
  })

  await page.locator('.fs-actions').getByRole('button', { name: 'Like', exact: true }).click()
  const line = page.locator('[data-fullscreen-view-harness] .toast', { hasText: 'Liking needs a YouTube sign-in' })
  await expect(line).toBeVisible()
  expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
  await line.getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null), { timeout: 10_000 }).toBe(true)
  await expect(page.locator('.toast', { hasText: 'Allow pop-ups' })).toBeVisible({ timeout: 15_000 })
})
