import { expect, test } from './test'

test.use({ viewport: { width: 1440, height: 900 } })

const HARNESS = '/tests/browser/fixtures/player-customization-harness.tsx'

const openPlayerTab = async (page: import('@playwright/test').Page) => {
  await page.goto('/settings')
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Customization', exact: true }).click()
  const appearanceTab = page.getByRole('tab', { name: 'Appearance', exact: true })
  const playerTab = page.getByRole('tab', { name: 'Player', exact: true })
  await expect(appearanceTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('#custom-appearance')).toBeVisible()
  await playerTab.click()
  await expect(playerTab).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/\/settings\?section=customization&tab=player$/)
  return page.getByRole('region', { name: 'Player customization' })
}

const openGearMenu = async (section: import('@playwright/test').Locator) => {
  const details = section.locator('[data-setting-target="player-menu-items"]')
  if ((await details.getAttribute('open')) === null) {
    await details.locator('> summary').click()
  }
  await expect(details).toHaveAttribute('open', '')
  return details
}

const openAddControls = async (section: import('@playwright/test').Locator) => {
  const details = section.locator('[data-add-controls]')
  if ((await details.getAttribute('open')) === null) {
    await details.locator('> summary').click()
  }
  await expect(details).toHaveAttribute('open', '')
  return details
}

const runRowAction = async (
  page: import('@playwright/test').Page,
  section: import('@playwright/test').Locator,
  controlLabel: string,
  actionLabel: string,
) => {
  await section.getByRole('button', { name: `Actions for ${controlLabel}`, exact: true }).click()
  const menu = page.getByRole('menu', { name: `${controlLabel} actions`, exact: true })
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: actionLabel, exact: true }).click()
}

const readListIds = (section: import('@playwright/test').Locator, side: 'left' | 'right') =>
  section.locator(`[data-bar-side="${side}"] [data-bar-control-row]`).evaluateAll(
    els => els.map(el => (el as HTMLElement).dataset.barControlRow ?? ''),
  )

const readPreviewIds = (section: import('@playwright/test').Locator, side: 'left' | 'right') =>
  section.locator(`[data-preview-side="${side}"] [data-preview-control]`).evaluateAll(
    els => els.map(el => (el as HTMLElement).dataset.previewControl ?? ''),
  )

const mountPlayerHarness = async (
  page: import('@playwright/test').Page,
  width = 900,
  context: { isLive?: boolean, persist?: boolean, segments?: { start: number, end: number }[] } = {},
) => {
  await page.goto('/privacy')
  await page.evaluate(async ([path, options]) => {
    const mod = await import(path) as { mountPlayerCustomizationHarness: (options?: { width?: number, isLive?: boolean, persist?: boolean, segments?: { start: number, end: number }[] }) => void }
    mod.mountPlayerCustomizationHarness(options)
  }, [HARNESS, { width, ...context }] as const)
  const player = page.locator('[data-player-customization-harness]')
  await expect(player.locator('.bar')).toBeVisible()
  return player
}

const DEFAULT_MENU_ORDER = ['stableVolume', 'ambientMode', 'frameGeneration', 'annotations', 'stickyOnScroll', 'timedComments', 'pip', 'repeat', 'subtitles', 'audioTrack', 'audioChannel', 'sleepTimer', 'playbackSpeed', 'quality']

// The gear omits interpolation in browsers without the required video and GPU APIs.
const interpolationEntry = async (page: import('@playwright/test').Page) =>
  await page.evaluate(() => !!navigator.gpu && 'requestVideoFrameCallback' in HTMLVideoElement.prototype)
    ? ['Interpolate to 60 fps'] : []

const readMenuOrder = (section: import('@playwright/test').Locator) =>
  section.locator('[data-menu-item-row]').evaluateAll(
    els => els.map(el => (el as HTMLElement).dataset.menuItemRow ?? ''),
  )

const readPlayerMenu = async (player: import('@playwright/test').Locator) => {
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const menu = player.getByRole('menu', { name: 'Player settings' })
  await expect(menu).toBeVisible()
  return menu.locator('[role^="menuitem"] .label').allTextContents()
}

test('keeps general appearance in the first tab and renders flat visible lists, expanded gear disclosure, and preview in Player tab', async ({ page }) => {
  const section = await openPlayerTab(page)

  // Player preview + Show most replayed moments sit at the top
  const preview = section.getByLabel('Player bar preview', { exact: true })
  const replayToggle = section.getByRole('checkbox', { name: 'Show most replayed moments', exact: true })
  await expect(preview).toBeVisible()
  await expect(replayToggle).toBeChecked()
  const [previewBox, replayBox] = [await preview.boundingBox(), await replayToggle.boundingBox()]
  expect(previewBox).toBeTruthy()
  expect(replayBox).toBeTruthy()
  expect(replayBox!.y).toBeGreaterThanOrEqual(previewBox!.y + previewBox!.height - 2)
  await expect(preview.locator('[data-replay-profile]')).toBeVisible()
  await replayToggle.uncheck()
  await expect(preview.locator('[data-replay-profile]')).toHaveCount(0)
  await replayToggle.check()
  await expect(preview.locator('[data-replay-profile]')).toBeVisible()

  // Flat visible-only Left side & Right side groups have no row checkboxes or Add a control when none hidden
  const leftGroup = section.getByRole('group', { name: 'Left side player controls', exact: true })
  const rightGroup = section.getByRole('group', { name: 'Right side player controls', exact: true })
  await expect(leftGroup).toBeVisible()
  await expect(rightGroup).toBeVisible()
  await expect(leftGroup.locator('input[type="checkbox"]')).toHaveCount(0)
  await expect(rightGroup.locator('input[type="checkbox"]')).toHaveCount(0)
  await expect(section.locator('[data-add-controls]')).toHaveCount(0)

  // Show in gear menu starts expanded with accurate "11 of 15 shown" count (Annotations, Timed comments, PiP, Repeat hidden by default) and can still collapse; Fullscreen actions & player-bar PiP stay enabled
  const gearDetails = section.locator('[data-setting-target="player-menu-items"]')
  await expect(gearDetails).toHaveAttribute('open', '')
  await expect(gearDetails.locator('[data-gear-count]')).toHaveText('11 of 15 shown')
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Customize shortcut in settings menu' })).toBeVisible()
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Annotations in settings menu' })).not.toBeChecked()
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Timed comments in settings menu' })).not.toBeChecked()
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Picture in picture in settings menu' })).not.toBeChecked()
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Repeat in settings menu' })).not.toBeChecked()
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Ambient mode in settings menu' })).toBeChecked()
  // frame generation is off by default but its switch shows in the gear menu (APP-1443)
  await expect(gearDetails.getByRole('checkbox', { name: 'Show Interpolate to 60 fps in settings menu' })).toBeChecked()
  await expect(rightGroup.locator('[data-bar-control-row="pip"]')).toBeVisible()
  await gearDetails.locator('> summary').click()
  await expect(gearDetails).not.toHaveAttribute('open', '')
  await gearDetails.locator('> summary').click()
  await expect(gearDetails).toHaveAttribute('open', '')
  await expect(section.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).toBeChecked()

  await page.reload()
  await expect(page.getByRole('tab', { name: 'Player', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Player customization' })).toBeVisible()

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      { message: `overflow at width ${width}` },
    ).toBe(true)
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\?section=customization$/)
  await expect(page.locator('#custom-appearance')).toBeVisible()
})

test('customizes controls via row menus, mouse drag, Add a control restore, collapsed gear menu, real player harness, and Reset player settings', async ({ page }) => {
  test.setTimeout(90_000)
  const section = await openPlayerTab(page)

  // Boundary disabled state inside row Menu (Play / Pause cannot move up)
  await section.getByRole('button', { name: 'Actions for Play / Pause', exact: true }).click()
  const playMenu = page.getByRole('menu', { name: 'Play / Pause actions', exact: true })
  await expect(playMenu.getByRole('menuitem', { name: 'Move up', exact: true })).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  // Hide Next, Volume, Autoplay, and Theater mode from row menus; Add a control appears collapsed
  await runRowAction(page, section, 'Next', 'Hide from bar')
  await runRowAction(page, section, 'Volume', 'Hide from bar')
  await runRowAction(page, section, 'Autoplay', 'Hide from bar')
  await runRowAction(page, section, 'Theater mode', 'Hide from bar')

  expect(await readListIds(section, 'left')).toEqual(['play', 'time', 'chapter'])
  expect(await readListIds(section, 'right')).toEqual(['repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'fullscreen'])
  expect(await readPreviewIds(section, 'left')).toEqual(['play', 'time', 'chapter'])
  expect(await readPreviewIds(section, 'right')).toEqual(['repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'fullscreen'])

  const addDetails = section.locator('[data-add-controls]')
  await expect(addDetails).toBeVisible()
  await expect(addDetails).not.toHaveAttribute('open', '')

  // Reorder via row menu: move Chapter before Time, then restore Volume to confirm it remembers Left mid-position
  await runRowAction(page, section, 'Chapter', 'Move up')
  expect(await readListIds(section, 'left')).toEqual(['play', 'chapter', 'time'])
  await openAddControls(section)
  await addDetails.getByRole('button', { name: 'Add Volume', exact: true }).click()
  expect(await readListIds(section, 'left')).toEqual(['play', 'volume', 'chapter', 'time'])
  expect(await readPreviewIds(section, 'left')).toEqual(['play', 'volume', 'chapter', 'time'])

  // Move Volume to right side via row menu and confirm focus follows the trigger across sides
  await runRowAction(page, section, 'Volume', 'Move to right')
  await expect(section.locator('[data-action-trigger="volume"]')).toBeFocused()
  expect(await readListIds(section, 'left')).toEqual(['play', 'chapter', 'time'])
  expect(await readListIds(section, 'right')).toEqual(['repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'fullscreen', 'volume'])

  // Mouse pointer drag Settings handle onto lower half of Time shows drop-edge='after' and updates bar + preview
  const settingsHandle = (await section.locator('[data-drag-handle="settings"]').boundingBox())!
  const timeRowBox = (await section.locator('[data-bar-control-row="time"]').boundingBox())!
  await page.mouse.move(settingsHandle.x + settingsHandle.width / 2, settingsHandle.y + settingsHandle.height / 2)
  await page.mouse.down()
  await page.mouse.move(timeRowBox.x + timeRowBox.width / 2, timeRowBox.y + timeRowBox.height * 0.78, { steps: 10 })
  await expect(section.locator('[data-bar-control-row="time"]')).toHaveAttribute('data-drop-edge', 'after')
  await page.mouse.up()

  expect(await readListIds(section, 'left')).toEqual(['play', 'chapter', 'time', 'settings'])
  expect(await readListIds(section, 'right')).toEqual(['repeat', 'captions', 'quality', 'miniplayer', 'pip', 'fullscreen', 'volume'])
  expect(await readPreviewIds(section, 'left')).toEqual(['play', 'chapter', 'time', 'settings'])
  expect(await readPreviewIds(section, 'right')).toEqual(['repeat', 'captions', 'quality', 'miniplayer', 'pip', 'fullscreen', 'volume'])

  // Open Show in gear menu, hide 3 more entries (on top of the 4 default-hidden ones) -> count becomes "8 of 15 shown" and preview gear popover reflects changes
  const gearDetails = await openGearMenu(section)
  await expect(gearDetails.locator('[data-gear-count]')).toHaveText('11 of 15 shown')
  await gearDetails.getByRole('checkbox', { name: 'Show Ambient mode in settings menu' }).uncheck()
  await gearDetails.getByRole('checkbox', { name: 'Show Playback speed in settings menu' }).uncheck()
  await gearDetails.getByRole('checkbox', { name: 'Show Customize shortcut in settings menu' }).uncheck()
  await expect(gearDetails.locator('[data-gear-count]')).toHaveText('8 of 15 shown')

  await section.getByRole('button', { name: 'Preview gear menu', exact: true }).click()
  const previewPopover = section.locator('[data-preview-gear-menu]')
  await expect(previewPopover).toBeVisible()
  await expect(previewPopover).toContainText('Quality')
  await expect(previewPopover).not.toContainText('Playback speed')
  await expect(previewPopover).not.toContainText('Customize')
  await previewPopover.getByRole('button', { name: 'More options' }).click()
  await expect(previewPopover).toContainText('Stable Volume')
  await expect(previewPopover).toContainText('Audio Channel')
  await expect(previewPopover).toContainText('Sticky on scroll')
  await expect(previewPopover).not.toContainText('Ambient mode')
  await expect(previewPopover).not.toContainText('Annotations')
  await previewPopover.getByRole('button', { name: 'Back' }).click()
  await expect(previewPopover).toContainText('Quality')
  await page.keyboard.press('Escape')
  await expect(previewPopover).toHaveCount(0)

  // Reload preserves custom lists, collapsed Show in gear menu with "8 of 15 shown", and collapsed Add a control
  await page.reload()
  const reloadedSection = page.getByRole('region', { name: 'Player customization' })
  await expect(reloadedSection.locator('[data-gear-count]')).toHaveText('8 of 15 shown')
  await expect(reloadedSection.locator('[data-add-controls]')).not.toHaveAttribute('open', '')
  expect(await readListIds(reloadedSection, 'left')).toEqual(['play', 'chapter', 'time', 'settings'])
  expect(await readListIds(reloadedSection, 'right')).toEqual(['repeat', 'captions', 'quality', 'miniplayer', 'pip', 'fullscreen', 'volume'])

  // Mount real PlayerControls and verify order, coordinates, and settings popup items
  const player = await mountPlayerHarness(page)
  await expect(player.locator('[data-control-id="next"]')).toHaveCount(0)
  await expect(player.locator('[data-control-id="autoplay"]')).toHaveCount(0)
  await expect(player.locator('[data-control-id="theater"]')).toHaveCount(0)

  const layout = await player.evaluate((root) => {
    const ids = (sel: string) =>
      [...root.querySelectorAll<HTMLElement>(sel)].map(el => ({
        id: el.dataset.controlId,
        x: el.getBoundingClientRect().left,
      }))
    return {
      left: ids('.left > [data-control-id]'),
      right: ids('.right > [data-control-id]'),
    }
  })
  expect(layout.left.map(item => item.id)).toEqual(['play', 'chapter', 'time', 'settings'])
  expect(layout.right.map(item => item.id)).toEqual(['repeat', 'captions', 'quality', 'miniplayer', 'pip', 'fullscreen', 'volume'])
  for (let i = 1; i < layout.left.length; i++) {
    expect(layout.left[i]!.x).toBeGreaterThan(layout.left[i - 1]!.x)
  }
  for (let i = 1; i < layout.right.length; i++) {
    expect(layout.right[i]!.x).toBeGreaterThan(layout.right[i - 1]!.x)
  }

  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const menu = player.getByRole('menu', { name: 'Player settings' })
  await expect(menu).toBeVisible()
  await expect(menu).toHaveClass(/align-start/)
  await expect(menu.getByRole('menuitem', { name: 'Playback speed' })).toHaveCount(0)
  await expect(menu.getByRole('link', { name: 'Customize', exact: true })).toHaveCount(0)
  await expect(menu.getByRole('menuitem', { name: 'Subtitles' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Quality' })).toBeVisible()
  await menu.getByRole('menuitem', { name: 'More options' }).click()
  const more = player.getByRole('menu', { name: 'More options' })
  await expect(more.getByRole('menuitemcheckbox', { name: 'Ambient mode' })).toHaveCount(0)
  await expect(more.getByRole('menuitemcheckbox', { name: 'Annotations' })).toHaveCount(0)
  await expect(more.getByRole('menuitemcheckbox', { name: 'Stable Volume' })).toBeVisible()

  // Hiding every settings menu item hides the settings button on the player bar
  const customAfterMenu = await openPlayerTab(page)
  const customGear = await openGearMenu(customAfterMenu)
  for (const label of [
    'Show Stable Volume in settings menu',
    'Show Interpolate to 60 fps in settings menu',
    'Show Subtitles in settings menu',
    'Show Audio track in settings menu',
    'Show Audio Channel in settings menu',
    'Show Sticky on scroll in settings menu',
    'Show Sleep timer in settings menu',
    'Show Quality in settings menu',
  ]) {
    await customGear.getByRole('checkbox', { name: label }).uncheck()
  }
  await expect(customGear.locator('[data-gear-count]')).toHaveText('0 of 15 shown')
  const hiddenMenuPlayer = await mountPlayerHarness(page)
  await expect(hiddenMenuPlayer.locator('[data-control-id="settings"]')).toHaveCount(0)
  const directQuality = hiddenMenuPlayer.getByRole('button', { name: 'Quality', exact: true })
  await directQuality.click()
  await hiddenMenuPlayer.getByRole('menu', { name: 'Quality' }).getByRole('menuitem', { name: '720p' }).click()
  await expect(directQuality).toHaveText('720p')

  // Reset player settings restores default bar and menu ("11 of 15 shown"); Undo restores prior custom layout
  const resetPageSection = await openPlayerTab(page)
  await resetPageSection.getByRole('button', { name: 'Reset player settings', exact: true }).click()
  await expect(resetPageSection.locator('[data-gear-count]')).toHaveText('11 of 15 shown')
  await expect(resetPageSection.locator('[data-add-controls]')).toHaveCount(0)
  expect(await readListIds(resetPageSection, 'left')).toEqual(['play', 'next', 'volume', 'time', 'chapter'])
  expect(await readListIds(resetPageSection, 'right')).toEqual(['autoplay', 'repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'])

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(resetPageSection.locator('[data-gear-count]')).toHaveText('0 of 15 shown')
  await resetPageSection.getByRole('button', { name: 'Reset player settings', exact: true }).click()

  const resetPlayer = await mountPlayerHarness(page)
  const resetLeft = await resetPlayer.locator('.left > [data-control-id]').evaluateAll(
    els => els.map(el => (el as HTMLElement).dataset.controlId),
  )
  const resetRight = await resetPlayer.locator('.right > [data-control-id]').evaluateAll(
    els => els.map(el => (el as HTMLElement).dataset.controlId),
  )
  expect(resetLeft).toEqual(['play', 'next', 'volume', 'time', 'chapter'])
  expect(resetRight).toEqual(['autoplay', 'repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'])
  await resetPlayer.getByRole('button', { name: 'Settings', exact: true }).click()
  const resetMenu = resetPlayer.getByRole('menu', { name: 'Player settings' })
  await expect(resetMenu.getByRole('menuitem', { name: 'Quality' })).toBeVisible()
  const resetCustomize = resetMenu.getByRole('link', { name: 'Customize', exact: true })
  await expect(resetCustomize).toBeVisible()
  await resetCustomize.click()
  await expect(page).toHaveURL(/\/settings\?section=customization&tab=player$/)
  const finalGear = await openGearMenu(page.getByRole('region', { name: 'Player customization' }))
  await expect(finalGear.getByRole('checkbox', { name: 'Show Customize shortcut in settings menu' })).toBeChecked()
})

test('supports touch pointer drag-and-drop with edge indicator and live preview sync', async ({ page }) => {
  const section = await openPlayerTab(page)

  await section.evaluate(() => {
    const handle = document.querySelector<HTMLElement>('[data-drag-handle="fullscreen"]')!
    const playRow = document.querySelector<HTMLElement>('[data-bar-control-row="play"]')!
    const startRect = handle.getBoundingClientRect()
    const targetRect = playRow.getBoundingClientRect()

    handle.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerId: 9,
      pointerType: 'touch',
      clientX: startRect.left + startRect.width / 2,
      clientY: startRect.top + startRect.height / 2,
    }))
    window.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      pointerId: 9,
      pointerType: 'touch',
      clientX: targetRect.left + targetRect.width / 2,
      clientY: targetRect.top + 6,
    }))
  })

  await expect(section.locator('[data-bar-control-row="fullscreen"]')).toHaveAttribute('data-dragging', 'true')
  await expect(section.locator('[data-bar-control-row="play"]')).toHaveAttribute('data-drop-edge', 'before')

  await section.evaluate(() => {
    const playRow = document.querySelector<HTMLElement>('[data-bar-control-row="play"]')!
    const targetRect = playRow.getBoundingClientRect()
    window.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      pointerId: 9,
      pointerType: 'touch',
      clientX: targetRect.left + targetRect.width / 2,
      clientY: targetRect.top + 6,
    }))
  })

  expect(await readListIds(section, 'left')).toEqual(['fullscreen', 'play', 'next', 'volume', 'time', 'chapter'])
  expect(await readPreviewIds(section, 'left')).toEqual(['fullscreen', 'play', 'next', 'volume', 'time', 'chapter'])
  expect(await readListIds(section, 'right')).toEqual(['autoplay', 'repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater'])
})

test('reveals inline reorder buttons only when Full keyboard navigation is on and keeps focus across boundary moves', async ({ page }) => {
  const section = await openPlayerTab(page)

  // When Full keyboard navigation is OFF, inline arrow buttons are not rendered
  await expect(section).not.toHaveAttribute('data-keyboard-mode', 'true')
  await expect(section.locator('.reorder-buttons')).toHaveCount(0)

  // Enable Full keyboard navigation from General settings
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'General', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Full keyboard navigation', exact: true }).check()
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Customization', exact: true }).click()
  await page.getByRole('tab', { name: 'Player', exact: true }).click()

  const keyboardSection = page.getByRole('region', { name: 'Player customization' })
  await expect(keyboardSection).toHaveAttribute('data-keyboard-mode', 'true')
  const nextRow = keyboardSection.locator('[data-bar-control-row="next"]')
  const nextUp = keyboardSection.getByRole('button', { name: 'Move Next up', exact: true })
  const nextDown = keyboardSection.getByRole('button', { name: 'Move Next down', exact: true })

  // Drag handles skip keyboard tab order; inline arrows stay hidden until row action trigger is focused
  await expect(nextRow.locator('[data-drag-handle="next"]')).toHaveAttribute('tabindex', '-1')
  await expect(nextUp).toBeHidden()
  await nextRow.locator('[data-action-trigger="next"]').focus()
  await expect(nextUp).toBeVisible()
  await expect(nextDown).toBeVisible()

  // Moving Next up past Play / Pause hits the top bound: Next moves to index 0 and focus stays in the row
  await nextUp.press('Enter')
  expect(await readListIds(keyboardSection, 'left')).toEqual(['next', 'play', 'volume', 'time', 'chapter'])
  expect(await readPreviewIds(keyboardSection, 'left')).toEqual(['next', 'play', 'volume', 'time', 'chapter'])
  await expect(nextUp).toBeDisabled()
  await expect(nextDown).toBeFocused()
})

test('hydrates saved player preferences on load and restores hidden control at exact side/position', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerBarLayout: {
        left: ['play', 'volume', 'time', 'chapter'],
        right: ['autoplay', 'next', 'captions', 'settings', 'pip', 'theater', 'fullscreen'],
        hidden: ['volume', 'pip'],
      },
      playerMenuHidden: ['stableVolume', 'quality'],
      showPlayerCustomizeShortcut: false,
      showMostReplayed: false,
      showFullscreenActions: false,
    }))
  })

  const section = await openPlayerTab(page)
  await expect(section.locator('[data-replay-profile]')).toHaveCount(0)
  await expect(section.getByRole('checkbox', { name: 'Show most replayed moments', exact: true })).not.toBeChecked()
  await expect(section.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).not.toBeChecked()
  await expect(section.locator('[data-gear-count]')).toHaveText('12 of 15 shown')

  expect(await readListIds(section, 'left')).toEqual(['play', 'time', 'chapter'])
  expect(await readListIds(section, 'right')).toEqual(['autoplay', 'next', 'captions', 'settings', 'theater', 'fullscreen', 'repeat', 'miniplayer'])

  await openAddControls(section)
  await section.getByRole('button', { name: 'Add Volume', exact: true }).click()
  expect(await readListIds(section, 'left')).toEqual(['play', 'volume', 'time', 'chapter'])
})

test('fits crowded custom left-side controls cleanly inside a 390px phone player bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerBarLayout: {
        left: ['play', 'next', 'volume', 'time', 'captions', 'settings', 'pip', 'fullscreen'],
        right: [],
        hidden: ['chapter', 'autoplay', 'theater'],
      },
    }))
  })

  const player = await mountPlayerHarness(page, 390)
  await expect.poll(
    () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    { message: 'no document horizontal overflow with 390px player' },
  ).toBe(true)

  const fits = await player.locator('.bar').evaluate(
    el => el.scrollWidth <= el.clientWidth + 1,
  )
  expect(fits).toBe(true)

  const playerBox = (await player.boundingBox())!
  const controlBoxes = await player.locator('.bar [data-control-id]').evaluateAll(els =>
    els
      .filter(el => getComputedStyle(el).display !== 'none')
      .map((el) => {
        const rect = el.getBoundingClientRect()
        return { id: (el as HTMLElement).dataset.controlId ?? '', left: rect.left, right: rect.right, width: rect.width }
      }),
  )
  expect(controlBoxes.map(box => box.id)).toEqual(['play', 'next', 'volume', 'time', 'captions', 'settings', 'pip', 'fullscreen', 'miniplayer'])
  for (const box of controlBoxes) {
    expect(box.width).toBeGreaterThan(0)
    expect(box.left).toBeGreaterThanOrEqual(playerBox.x - 0.5)
    expect(box.right).toBeLessThanOrEqual(playerBox.x + playerBox.width + 0.5)
  }

  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'Player settings' })
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('data-player-settings-sheet', 'true')
})

test('renders each caption font family option in its own typeface inside player settings', async ({ page }) => {
  const player = await mountPlayerHarness(page)
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await player.getByRole('menuitem', { name: /^Subtitles/ }).click()
  await player.getByRole('menuitem', { name: 'Options', exact: true }).click()
  await player.getByRole('menuitem', { name: /^Font family/ }).click()

  const menu = player.getByRole('menu', { name: 'Font family', exact: true })
  await expect(menu).toBeVisible()
  const samples = await menu.locator('[data-caption-font]').evaluateAll((els) =>
    els.map((el) => ({
      name: el.getAttribute('data-caption-font'),
      fontFamily: getComputedStyle(el).fontFamily.toLowerCase(),
      fontVariant: getComputedStyle(el).fontVariant,
    })),
  )
  expect(samples.find((s) => s.name === 'Monospaced Serif')?.fontFamily).toContain('courier')
  expect(samples.find((s) => s.name === 'Proportional Serif')?.fontFamily).toContain('times')
  expect(samples.find((s) => s.name === 'Monospaced Sans-Serif')?.fontFamily).toContain('monospace')
  expect(samples.find((s) => s.name === 'Proportional Sans-Serif')?.fontFamily).toContain('roboto')
  expect(samples.find((s) => s.name === 'Casual')?.fontFamily).toContain('comic sans')
  expect(samples.find((s) => s.name === 'Cursive')?.fontFamily).toContain('cursive')
  expect(samples.find((s) => s.name === 'Small Capitals')?.fontVariant).toBe('small-caps')
})

test('reorders gear menu entries from row menus and drag, keeps hidden entries in place, and the player menu follows', async ({ page }) => {
  test.setTimeout(90_000)
  const section = await openPlayerTab(page)
  const gear = await openGearMenu(section)
  expect(await readMenuOrder(section)).toEqual(DEFAULT_MENU_ORDER)

  // Move to top from the row menu keeps focus on the row's trigger and disables the upward moves
  await gear.getByRole('button', { name: 'Actions for Quality in settings menu', exact: true }).click()
  await page.getByRole('menu', { name: 'Quality settings menu actions', exact: true })
    .getByRole('menuitem', { name: 'Move to top', exact: true }).click()
  expect((await readMenuOrder(section)).slice(0, 2)).toEqual(['quality', 'stableVolume'])
  await expect(section.locator('[data-menu-action-trigger="quality"]')).toBeFocused()
  await section.locator('[data-menu-action-trigger="quality"]').click()
  const qualityMenu = page.getByRole('menu', { name: 'Quality settings menu actions', exact: true })
  await expect(qualityMenu.getByRole('menuitem', { name: 'Move up', exact: true })).toHaveAttribute('aria-disabled', 'true')
  await expect(qualityMenu.getByRole('menuitem', { name: 'Move to top', exact: true })).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  // Mouse drag Playback speed onto the upper half of Stable Volume
  await gear.getByRole('group', { name: 'Player settings menu items', exact: true }).evaluate(el => el.scrollIntoView({ block: 'center' }))
  const speedHandle = (await section.locator('[data-menu-drag-handle="playbackSpeed"]').boundingBox())!
  const stableRow = section.locator('[data-menu-item-row="stableVolume"]')
  const stableBox = (await stableRow.boundingBox())!
  await page.mouse.move(speedHandle.x + speedHandle.width / 2, speedHandle.y + speedHandle.height / 2)
  await page.mouse.down()
  await page.mouse.move(stableBox.x + stableBox.width / 2, stableBox.y + stableBox.height * 0.25, { steps: 10 })
  await expect(stableRow).toHaveAttribute('data-drop-edge', 'before')
  await page.mouse.up()
  const custom = ['quality', 'playbackSpeed', 'stableVolume', 'ambientMode', 'frameGeneration', 'annotations', 'stickyOnScroll', 'timedComments', 'pip', 'repeat', 'subtitles', 'audioTrack', 'audioChannel', 'sleepTimer']
  expect(await readMenuOrder(section)).toEqual(custom)
  await expect(section.getByRole('status')).toHaveText('Moved Playback speed to position 2 of 14.')
  expect(await readListIds(section, 'right')).toEqual(['autoplay', 'repeat', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen'])

  // Hiding additional entries keeps their place in the list alongside the default-hidden items
  await gear.getByRole('checkbox', { name: 'Show Stable Volume in settings menu' }).uncheck()
  await gear.getByRole('checkbox', { name: 'Show Sleep timer in settings menu' }).uncheck()
  expect(await readMenuOrder(section)).toEqual(custom)
  await expect(gear.locator('[data-gear-count]')).toHaveText('9 of 15 shown')

  const shown = ['quality', 'playbackSpeed', 'ambientMode', 'frameGeneration', 'stickyOnScroll', 'subtitles', 'audioTrack', 'audioChannel']
  await section.getByRole('button', { name: 'Preview gear menu', exact: true }).click()
  const previewPopover = section.locator('[data-preview-gear-menu]')
  await expect(previewPopover.locator('.preview-gear-item').first()).toHaveText('Customize')
  expect(await previewPopover.locator('[data-preview-menu-item]').evaluateAll(
    els => els.map(el => (el as HTMLElement).dataset.previewMenuItem ?? ''),
  )).toEqual(shown)
  await page.keyboard.press('Escape')

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      { message: `overflow at width ${width}` },
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.reload()
  // the Settings route loads lazily, so the rows are polled for rather than read once after the load event
  await expect.poll(() => readMenuOrder(page.getByRole('region', { name: 'Player customization' }))).toEqual(custom)

  const player = await mountPlayerHarness(page)
  expect(await readPlayerMenu(player)).toEqual(['Quality', 'Playback speed', 'Ambient mode', ...await interpolationEntry(page), 'Sticky on scroll', 'Subtitles', 'Audio track'])

  // Reset restores the default order and default hidden set ("11 of 15 shown"); Undo brings the custom one back
  const resetSection = await openPlayerTab(page)
  await resetSection.getByRole('button', { name: 'Reset player settings', exact: true }).click()
  await expect.poll(() => readMenuOrder(resetSection)).toEqual(DEFAULT_MENU_ORDER)
  await expect(resetSection.locator('[data-gear-count]')).toHaveText('11 of 15 shown')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(resetSection.locator('[data-gear-count]')).toHaveText('9 of 15 shown')
  expect(await readMenuOrder(resetSection)).toEqual(custom)
})

test('moves gear menu entries with the inline arrows under Full keyboard navigation, keeping focus in the row', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ keyboardNavigation: true }))
  })
  const section = await openPlayerTab(page)
  const gear = await openGearMenu(section)

  const up = gear.getByRole('button', { name: 'Move Ambient mode up in settings menu', exact: true })
  const down = gear.getByRole('button', { name: 'Move Ambient mode down in settings menu', exact: true })
  await expect(section.locator('[data-menu-item-row="ambientMode"] [data-menu-drag-handle]')).toHaveAttribute('tabindex', '-1')
  await expect(up).toBeHidden()
  await gear.getByRole('checkbox', { name: 'Show Ambient mode in settings menu' }).focus()
  await expect(up).toBeVisible()

  await up.press('Enter')
  expect((await readMenuOrder(section)).slice(0, 2)).toEqual(['ambientMode', 'stableVolume'])
  await expect(up).toBeDisabled()
  await expect(down).toBeFocused()
  await expect(section.getByRole('status')).toHaveText('Moved Ambient mode up, now 1 of 14.')

  // a screen reader hears a repeated move only when the status text changes
  await down.press('Enter')
  await expect(section.getByRole('status')).toHaveText('Moved Ambient mode down, now 2 of 14.')
  await down.press('Enter')
  await expect(section.getByRole('status')).toHaveText('Moved Ambient mode down, now 3 of 14.')
  await expect(down).toBeFocused()
})

test('keeps the stored gear menu order in live and embedded players, skipping the entries they leave out', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerMenuOrder: ['sleepTimer', 'timedComments', 'quality', 'subtitles', 'unknownEntry'],
      playerMenuHidden: ['pip'],
    }))
  })
  const player = await mountPlayerHarness(page)
  const interpolation = await interpolationEntry(page)
  const rest = ['Stable Volume', 'Ambient mode', ...interpolation, 'Annotations', 'Sticky on scroll', 'Audio track', 'Playback speed']

  expect(await readPlayerMenu(player)).toEqual([
    'Sleep timer',
    'Timed comments',
    'Quality',
    'Subtitles',
    'Stable Volume',
    'Ambient mode',
    ...interpolation,
    'Annotations',
    'Sticky on scroll',
    'Repeat',
    'Audio track',
    'Playback speed',
  ])
  expect(await readPlayerMenu(await mountPlayerHarness(page, 900, { isLive: true }))).toEqual(['Sleep timer', 'Quality', 'Subtitles', ...rest])
  expect(await readPlayerMenu(await mountPlayerHarness(page, 900, { persist: false }))).toEqual([
    'Timed comments',
    'Quality',
    'Subtitles',
    'Stable Volume',
    'Ambient mode',
    'Annotations',
    'Repeat',
    'Audio track',
    'Playback speed',
  ])
})

test('customizes sponsor segment color in Seek bar with live preview, validation, player rendering, and resets', async ({ page }) => {
  const section = await openPlayerTab(page)

  // Default state: green swatch, color picker, hex input, disabled color-only reset, and sample preview marker
  const previewMarker = section.locator('[data-preview-sponsor-marker]')
  const swatch = section.locator('[data-sponsor-swatch]')
  const picker = section.getByLabel('Sponsor segment color picker', { exact: true })
  const hexInput = section.getByRole('textbox', { name: 'Sponsor segment hex color', exact: true })
  const resetColorBtn = section.getByRole('button', { name: 'Reset color', exact: true })

  await expect(section.getByRole('heading', { name: 'Seek bar', exact: true })).toBeVisible()
  await expect(previewMarker).toBeVisible()
  await expect(previewMarker).toHaveCSS('background-color', 'rgb(0, 212, 0)')
  await expect(swatch).toHaveCSS('background-color', 'rgb(0, 212, 0)')
  await expect(picker).toHaveValue('#00d400')
  await expect(hexInput).toHaveValue('#00D400')
  await expect(resetColorBtn).toBeDisabled()

  // Invalid hex entry keeps the last valid color in place and shows an alert
  await hexInput.focus()
  await hexInput.fill('not-hex')
  await page.keyboard.press('Enter')
  await expect(section.getByRole('alert')).toBeVisible()
  await expect(hexInput).toHaveAttribute('aria-invalid', 'true')
  await expect(previewMarker).toHaveCSS('background-color', 'rgb(0, 212, 0)')

  // Valid keyboard hex entry updates preview, swatch, picker, and persists across reload
  await hexInput.fill('#ff6600')
  await page.keyboard.press('Enter')
  await expect(section.getByRole('alert')).toHaveCount(0)
  await expect(hexInput).toHaveValue('#FF6600')
  await expect(picker).toHaveValue('#ff6600')
  await expect(swatch).toHaveCSS('background-color', 'rgb(255, 102, 0)')
  await expect(previewMarker).toHaveCSS('background-color', 'rgb(255, 102, 0)')
  await expect(resetColorBtn).toBeEnabled()

  // Unrelated player customization preference set alongside sponsor color
  const replayToggle = section.getByRole('checkbox', { name: 'Show most replayed moments', exact: true })
  await replayToggle.uncheck()
  await expect(replayToggle).not.toBeChecked()

  // Zero horizontal overflow on phone widths (390 and 320)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      { message: `no overflow at ${width}px with sponsor color control` },
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // Reloading preserves the customized sponsor segment color
  await page.reload()
  const reloadedSection = page.getByRole('region', { name: 'Player customization' })
  await expect(reloadedSection.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(255, 102, 0)')
  await expect(reloadedSection.getByRole('textbox', { name: 'Sponsor segment hex color', exact: true })).toHaveValue('#FF6600')

  // Desktop and mobile player seek bar render actual sponsor markers with the saved color
  const segments = [{ start: 30, end: 50 }]
  const desktopPlayer = await mountPlayerHarness(page, 900, { segments })
  await expect(desktopPlayer.locator('.rail .sponsor')).toHaveCSS('background-color', 'rgb(255, 102, 0)')

  await page.setViewportSize({ width: 390, height: 844 })
  const mobilePlayer = await mountPlayerHarness(page, 390, { segments })
  await expect(mobilePlayer.locator('.rail .sponsor')).toHaveCSS('background-color', 'rgb(255, 102, 0)')
  await page.setViewportSize({ width: 1440, height: 900 })

  // Color-only reset restores green while preserving other player settings, and Undo brings back custom color
  const afterPlayer = await openPlayerTab(page)
  await afterPlayer.getByRole('button', { name: 'Reset color', exact: true }).click()
  await expect(afterPlayer.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(0, 212, 0)')
  await expect(afterPlayer.getByRole('checkbox', { name: 'Show most replayed moments', exact: true })).not.toBeChecked()

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(afterPlayer.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(255, 102, 0)')

  // Changing via native color input + page-wide reset also restores green
  await afterPlayer.getByLabel('Sponsor segment color picker', { exact: true }).fill('#2563eb')
  await expect(afterPlayer.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(37, 99, 235)')
  await afterPlayer.getByRole('button', { name: 'Reset player settings', exact: true }).click()
  await expect(afterPlayer.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(0, 212, 0)')
  await expect(afterPlayer.getByRole('checkbox', { name: 'Show most replayed moments', exact: true })).toBeChecked()
})

test('customizes Repeat click behavior and seek marker visibility with live preview, persistence, reset, and undo', async ({ page }) => {
  const section = await openPlayerTab(page)

  const simpleChoice = section.getByRole('button', { name: 'Simple repeat', exact: true })
  const currentChoice = section.getByRole('button', { name: 'Repeat from current time', exact: true })
  const menuChoice = section.getByRole('button', { name: 'Choose mode', exact: true })
  const markerCheckbox = section.getByRole('checkbox', { name: 'Show repeat start marker on seek bar', exact: true })
  const previewMarker = section.locator('[data-preview-repeat-marker]')

  await expect(simpleChoice).toHaveAttribute('aria-pressed', 'true')
  await expect(currentChoice).toHaveAttribute('aria-pressed', 'false')
  await expect(menuChoice).toHaveAttribute('aria-pressed', 'false')
  await expect(markerCheckbox).toBeChecked()
  await expect(previewMarker).toBeVisible()

  await currentChoice.click()
  await expect(currentChoice).toHaveAttribute('aria-pressed', 'true')
  await expect(simpleChoice).toHaveAttribute('aria-pressed', 'false')
  await markerCheckbox.uncheck()
  await expect(markerCheckbox).not.toBeChecked()
  await expect(previewMarker).toHaveCount(0)

  await page.reload()
  const reloaded = page.getByRole('region', { name: 'Player customization' })
  await expect(reloaded.getByRole('button', { name: 'Repeat from current time', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloaded.getByRole('checkbox', { name: 'Show repeat start marker on seek bar', exact: true })).not.toBeChecked()
  await expect(reloaded.locator('[data-preview-repeat-marker]')).toHaveCount(0)

  await reloaded.getByRole('button', { name: 'Reset player settings', exact: true }).click()
  await expect(reloaded.getByRole('button', { name: 'Simple repeat', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloaded.getByRole('checkbox', { name: 'Show repeat start marker on seek bar', exact: true })).toBeChecked()
  await expect(reloaded.locator('[data-preview-repeat-marker]')).toBeVisible()

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(reloaded.getByRole('button', { name: 'Repeat from current time', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reloaded.getByRole('checkbox', { name: 'Show repeat start marker on seek bar', exact: true })).not.toBeChecked()
})
