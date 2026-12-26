import { expect, test } from './test'

test.use({ viewport: { width: 1440, height: 900 } })

const HARNESS = '/tests/browser/fixtures/player-customization-harness.tsx'

const openPlayerPage = async (page: import('@playwright/test').Page) => {
  await page.goto('/settings?section=player')
  const section = page.getByRole('region', { name: 'Player customization' })
  await expect(section.getByRole('button', { name: 'Edit player layout' })).toBeVisible()
  return section
}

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

// The gear omits interpolation in browsers without the required video and GPU APIs.
const interpolationEntry = async (page: import('@playwright/test').Page) =>
  await page.evaluate(() => !!navigator.gpu && 'requestVideoFrameCallback' in HTMLVideoElement.prototype)
    ? ['Interpolate to 60 fps'] : []

const readPlayerMenu = async (player: import('@playwright/test').Locator) => {
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const menu = player.getByRole('menu', { name: 'Player settings' })
  await expect(menu).toBeVisible()
  return menu.locator('[role^="menuitem"] .label').allTextContents()
}

test('the preview and player use the same saved bar and menu without a second editor', async ({ page }) => {
  const section = await openPlayerPage(page)
  await expect(section.locator('[data-menu-item-row], [data-bar-control-row], [data-add-controls]')).toHaveCount(0)
  const left = ['play', 'next', 'volume', 'time', 'chapter']
  expect(await readPreviewIds(section, 'left')).toEqual(left)
  const shortcut = section.getByRole('checkbox', { name: 'Show “Edit player layout” in the gear menu' })
  await shortcut.uncheck()
  const edit = section.getByRole('button', { name: 'Edit player layout' })
  await edit.click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  await dialog.locator('[data-placed-control="next"]').click()
  await dialog.getByRole('button', { name: 'Remove from bar' }).click()
  await dialog.getByRole('button', { name: 'Playback speed', exact: true }).click()
  await dialog.getByRole('button', { name: 'Hide Playback speed' }).click()
  await dialog.getByRole('button', { name: 'Open More options' }).click()
  await dialog.getByRole('button', { name: 'Ambient mode', exact: true }).click()
  await dialog.getByRole('button', { name: 'Hide Ambient mode' }).click()
  expect(await readPreviewIds(section, 'left')).toEqual(left)
  await save.click()
  await page.reload()
  await expect(shortcut).not.toBeChecked()
  expect(await readPreviewIds(section, 'left')).toEqual(['play', 'volume', 'time', 'chapter'])
  const player = await mountPlayerHarness(page)
  await expect(player.locator('[data-control-id="next"]')).toHaveCount(0)
  expect(await readPlayerMenu(player)).toEqual(['More options', 'Sleep timer', 'Subtitles', 'Audio track', 'Quality'])
  await expect(player.getByRole('button', { name: 'Edit player layout' })).toHaveCount(0)
  await player.getByRole('menuitem', { name: 'More options' }).click()
  const more = player.getByRole('menu', { name: 'More options' })
  await expect(more.getByRole('menuitemcheckbox', { name: 'Ambient mode' })).toHaveCount(0)
  await expect(more.getByRole('menuitemcheckbox', { name: 'Stable Volume' })).toBeVisible()
})

test('hiding every menu item keeps direct controls available and Reset restores both lists', async ({ page }) => {
  const section = await openPlayerPage(page)
  await section.getByRole('checkbox', { name: /Show “Edit player layout”/ }).uncheck()
  await section.getByRole('button', { name: 'Edit player layout' }).click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  const hideAll = async () => {
    const rows = dialog.locator('[data-menu-row]:not([data-menu-row^="page:"]) .menu-name')
    for (const row of (await rows.all()).reverse()) {
      await row.click()
      await dialog.getByRole('button', { name: /^Hide / }).click()
    }
    await expect(rows).toHaveCount(0)
  }
  await hideAll()
  await dialog.getByRole('button', { name: 'Open More options' }).click()
  await hideAll()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  const player = await mountPlayerHarness(page)
  await expect(player.locator('[data-control-id="settings"]')).toHaveCount(0)
  const quality = player.getByRole('button', { name: 'Quality', exact: true })
  await quality.click()
  await player.getByRole('menu', { name: 'Quality' }).getByRole('menuitem', { name: '720p' }).click()
  await expect(quality).toHaveAccessibleDescription('720p')
  await expect(quality.locator('svg')).toHaveAttribute('data-quality-badge', 'HD')
  await openPlayerPage(page)
  await section.getByRole('button', { name: 'Reset player controls' }).click()
  await expect(section.getByRole('checkbox', { name: /Show “Edit player layout”/ })).toBeChecked()
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings')!))
  expect((await stored()).playerMenuLayout).toBeUndefined()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await stored()).playerMenuHidden).toHaveLength(14)
  await expect(section.getByRole('checkbox', { name: /Show “Edit player layout”/ })).not.toBeChecked()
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

  const section = await openPlayerPage(page)
  await expect(section.locator('[data-replay-profile]')).toHaveCount(0)
  await expect(section.getByRole('checkbox', { name: 'Show most replayed moments', exact: true })).not.toBeChecked()
  await expect(section.getByRole('checkbox', { name: 'Show fullscreen action buttons', exact: true })).not.toBeChecked()
  await expect(section.getByRole('checkbox', { name: /Show “Edit player layout”/ })).not.toBeChecked()
  expect(await readPreviewIds(section, 'left')).toEqual(['play', 'time', 'chapter'])
  expect(await readPreviewIds(section, 'right')).toEqual(['autoplay', 'next', 'captions', 'settings', 'theater', 'fullscreen', 'repeat', 'miniplayer'])
  await section.getByRole('button', { name: 'Edit player layout' }).click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  await dialog.locator('[data-palette-control="volume"]').press('Enter')
  await dialog.getByRole('button', { name: 'Add to left' }).press('Enter')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  expect(await readPreviewIds(section, 'left')).toEqual(['play', 'volume', 'time', 'chapter'])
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

test('keyboard moves in the menu editor keep focus and persist the new order', async ({ page }) => {
  const section = await openPlayerPage(page)
  const edit = section.getByRole('button', { name: 'Edit player layout' })
  await edit.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  const quality = dialog.getByRole('button', { name: 'Arrange Quality' })
  await quality.press('Alt+ArrowUp')
  await expect(quality).toBeFocused()
  await expect(dialog.locator('[data-menu-row]').last()).toHaveAttribute('data-menu-row', 'playbackSpeed')
  await dialog.getByRole('button', { name: 'Save', exact: true }).press('Enter')
  await expect(edit).toBeFocused()
  const player = await mountPlayerHarness(page)
  expect((await readPlayerMenu(player)).slice(-2)).toEqual(['Quality', 'Playback speed'])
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

test('SponsorBlock is edited in Add-ons, survives a layout reset and colors the desktop and mobile players', async ({ page }) => {
  await page.goto('/settings?section=addons')
  const segments = page.locator('[data-setting-target="sponsor-segments"]')
  await segments.locator('summary').click()
  await segments.getByLabel('Sponsor marker color').fill('#ff6600')
  const section = await openPlayerPage(page)
  await section.getByRole('checkbox', { name: 'Show most replayed moments' }).uncheck()
  await section.getByRole('button', { name: 'Reset player controls' }).click()
  await expect(section.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(255, 102, 0)')
  for (const width of [900, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const player = await mountPlayerHarness(page, width, { segments: [{ start: 30, end: 50 }] })
    await expect(player.locator('.rail .sponsor')).toHaveCSS('background-color', 'rgb(255, 102, 0)')
  }
})

test('repeat behavior and the seek marker preview persist and support reset and undo', async ({ page }) => {
  const section = await openPlayerPage(page)
  const action = section.getByRole('combobox', { name: 'Repeat button action' })
  const toggle = section.getByRole('checkbox', { name: 'Show repeat start marker on seek bar' })
  const marker = section.locator('[data-preview-repeat-marker]')
  await expect(action).toHaveValue('toggle')
  await expect(toggle).toBeChecked()
  await expect(marker).toBeVisible()
  await action.selectOption('custom-current')
  await toggle.uncheck()
  await expect(marker).toHaveCount(0)
  await page.reload()
  await expect(action).toHaveValue('custom-current')
  await expect(toggle).not.toBeChecked()
  await expect(marker).toHaveCount(0)
  await section.getByRole('button', { name: 'Reset player controls' }).click()
  await expect(action).toHaveValue('toggle')
  await expect(toggle).toBeChecked()
  await expect(marker).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(action).toHaveValue('custom-current')
  await expect(toggle).not.toBeChecked()
})
