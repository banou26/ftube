import { expect, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

const HARNESS = '/tests/browser/fixtures/annotations-harness.tsx'
const NEW_TAB_MODIFIER = process.platform === 'darwin' ? 'Meta' : 'Control'

test('renders icons, pill toggle switches, right chevrons, and dark glass surface in Player settings', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const harness = page.locator('[data-annotations-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/annotations-harness')
        mod.mountAnnotationsHarness()
      }, HARNESS)
    }
    await expect(harness.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await harness.getByRole('button', { name: 'Settings', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'Player settings' })
  await expect(menu).toBeVisible()

  const panelBg = await menu.evaluate(el => getComputedStyle(el).backgroundColor)
  expect(panelBg).toMatch(/^rgba\(28,\s*28,\s*28,/)

  const rows = menu.locator('> button')
  const rowCount = await rows.count()
  expect(rowCount).toBe(5)
  await expect(rows.locator('.label')).toHaveText(['More options', 'Sleep timer', 'Subtitles', 'Playback speed', 'Quality'])
  for (let i = 0; i < rowCount; i++) {
    await expect(rows.nth(i).locator('svg').first()).toBeVisible()
  }

  await menu.getByRole('menuitem', { name: 'More options' }).click()
  const more = page.getByRole('menu', { name: 'More options' })
  await expect(more.getByRole('menuitemcheckbox', { name: /^Annotations/ })).toHaveCount(0)
  await expect(more.getByRole('menuitemcheckbox', { name: /^Timed comments/ })).toHaveCount(0)
  await expect(more.getByRole('menuitemcheckbox', { name: /^Picture in picture/ })).toHaveCount(0)
  const checkboxes = more.getByRole('menuitemcheckbox')
  const checkCount = await checkboxes.count()
  const hasInterpolation = await page.evaluate(async path => (await import(path) as typeof import('../../src/player/frame-gen')).frameGenSupported(), '/src/player/frame-gen.ts')
  expect(checkCount).toBe(hasInterpolation ? 3 : 2)
  for (let i = 0; i < checkCount; i++) {
    const row = checkboxes.nth(i)
    await expect(row.locator('svg').first()).toBeVisible()
    await expect(row.locator('.menu-switch')).toBeVisible()
    await expect(row.locator('.menu-switch-thumb')).toBeVisible()
    const detailWidth = await row.locator('.detail').evaluate(el => el.getBoundingClientRect().width)
    expect(detailWidth).toBeLessThanOrEqual(2)
  }

  const ambientRow = more.getByRole('menuitemcheckbox', { name: /^Ambient mode/ })
  const onX = await ambientRow.locator('.menu-switch-thumb').evaluate(el => el.getBoundingClientRect().x)
  await ambientRow.click()
  await expect(ambientRow).toHaveAttribute('aria-checked', 'false')
  await expect.poll(() =>
    ambientRow.locator('.menu-switch-thumb').evaluate(el => el.getBoundingClientRect().x),
  ).toBeLessThan(onX)

  await more.getByRole('button', { name: 'Back', exact: true }).click()
  const submenuRows = menu.getByRole('menuitem')
  const submenuCount = await submenuRows.count()
  expect(submenuCount).toBe(5)
  for (let i = 0; i < submenuCount; i++) {
    await expect(submenuRows.nth(i).locator('svg.menu-chevron')).toBeVisible()
  }
  await expect(menu.getByRole('menuitem', { name: /^Sleep timer/ })).toBeVisible()

  // Disabling sleep timer in settings removes Sleep timer from Player settings live.
  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path!) as typeof import('../../src/settings')
    updateSettings({ sleepTimerEnabled: false })
  }, '/src/settings.ts')
  await expect(menu.getByRole('menuitem', { name: /^Sleep timer/ })).toHaveCount(0)
  await expect(submenuRows).toHaveCount(4)

  // Customize shortcut sits at the top-right, hides via settings, and supports both new-tab and same-tab navigation.
  const customizeLink = menu.getByRole('link', { name: 'Customize', exact: true })
  await expect(customizeLink).toBeVisible()
  await expect(customizeLink).toHaveAttribute('href', '/settings?section=customization&tab=player')
  const layoutBoxes = await Promise.all([
    menu.boundingBox(),
    customizeLink.boundingBox(),
    menu.locator('[role^="menuitem"]').first().boundingBox(),
  ])
  const [menuBox, linkBox, firstItemBox] = layoutBoxes
  expect(menuBox).not.toBeNull()
  expect(linkBox).not.toBeNull()
  expect(firstItemBox).not.toBeNull()
  expect(linkBox!.y + linkBox!.height).toBeLessThanOrEqual(firstItemBox!.y + 2)
  expect(linkBox!.x + linkBox!.width).toBeGreaterThan(menuBox!.x + menuBox!.width * 0.5)
  await expect(customizeLink.locator('svg')).toHaveCount(2)
  await expect(customizeLink.locator('svg').nth(0)).toBeVisible()
  await expect(customizeLink.locator('svg').nth(1)).toBeVisible()
  expect(linkBox!.height).toBeLessThanOrEqual(24)
  expect(linkBox!.height).toBeLessThan(firstItemBox!.height)
  const linkFontSize = await customizeLink.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize))
  expect(linkFontSize).toBeLessThanOrEqual(11)

  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path!) as typeof import('../../src/settings')
    updateSettings({ showPlayerCustomizeShortcut: false })
  }, '/src/settings.ts')
  await expect(customizeLink).toHaveCount(0)

  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path!) as typeof import('../../src/settings')
    updateSettings({ showPlayerCustomizeShortcut: true })
  }, '/src/settings.ts')
  await expect(customizeLink).toBeVisible()
})

test('navigates from the Player settings Customize shortcut via click and new-tab modifier', async ({ page, context }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const harness = page.locator('[data-annotations-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as typeof import('./fixtures/annotations-harness')
        mod.mountAnnotationsHarness()
      }, HARNESS)
    }
    await expect(harness.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await harness.getByRole('button', { name: 'Settings', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'Player settings' })
  const customizeLink = menu.getByRole('link', { name: 'Customize', exact: true })
  await expect(customizeLink).toBeVisible()

  const [newTab] = await Promise.all([
    context.waitForEvent('page'),
    customizeLink.click({ modifiers: [NEW_TAB_MODIFIER] }),
  ])
  await newTab.waitForLoadState('domcontentloaded')
  await expect(newTab).toHaveURL(/\/settings\?section=customization&tab=player$/)
  await newTab.close()
  await expect(page).toHaveURL(/\/privacy$/)

  await customizeLink.click()
  await expect(page).toHaveURL(/\/settings\?section=customization&tab=player$/)
  await expect(page.getByRole('tab', { name: 'Player', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Player customization' })).toBeVisible()
})

test('shows FPS and HDR badges in the player quality menu and root detail row', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const player = page.locator('[data-player-customization-harness]')
  await page.evaluate(async (path) => {
    const mod = await import(path) as { mountPlayerCustomizationHarness: (opts: unknown) => void }
    mod.mountPlayerCustomizationHarness({
      width: 900,
      qualityOptions: [
        { height: 2160, fps: 60, hdr: true },
        { height: 1080, fps: 60 },
        { height: 720, fps: 30 },
      ],
      playingHeight: 1080,
      playingFps: 60,
      playingHdr: true,
    })
  }, '/tests/browser/fixtures/player-customization-harness.tsx')

  await expect(player.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({ timeout: 30_000 })
  await player.getByRole('button', { name: 'Settings', exact: true }).click()

  const rootMenu = player.getByRole('menu', { name: 'Player settings' })
  const qualityRow = rootMenu.getByRole('menuitem', { name: /^Quality/ })
  await expect(qualityRow).toContainText('Auto (1080p60 HDR)')
  await qualityRow.click()

  const qualityMenu = player.getByRole('menu', { name: 'Quality', exact: true })
  await expect(qualityMenu.getByRole('menuitem', { name: 'Auto 1080p60 HDR' })).toBeVisible()
  await expect(qualityMenu.getByRole('menuitem', { name: '2160p60 HDR', exact: true })).toBeVisible()
  await expect(qualityMenu.getByRole('menuitem', { name: '1080p60', exact: true })).toBeVisible()
  await expect(qualityMenu.getByRole('menuitem', { name: '720p', exact: true })).toBeVisible()

  await qualityMenu.getByRole('menuitem', { name: '2160p60 HDR', exact: true }).click()
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(rootMenu.getByRole('menuitem', { name: /^Quality/ })).toContainText('2160p60 HDR')
})
