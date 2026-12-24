import { expect, hideFknNotice, test } from './test'

test('direct Quality and Settings share Auto and manual resolution without stealing playback keys', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/quality-harness')
    mod.mountQualityHarness({ heights: [2160, 1080, 720], initialVideoHeight: 2160 })
  }, '/tests/browser/fixtures/quality-harness.tsx')
  const player = page.locator('[data-quality-harness]')
  const quality = player.getByRole('button', { name: 'Quality', exact: true })
  const gear = player.getByRole('button', { name: 'Settings', exact: true })
  const menu = player.getByRole('menu', { name: 'Quality', exact: true })
  await expect(quality).toHaveAccessibleDescription('Auto (2160p)')
  const icon = quality.locator('svg')
  await expect(icon).toHaveAttribute('data-quality-badge', '4K')
  await expect(icon.locator('rect')).toHaveAttribute('rx', '2')
  await expect(quality).toHaveText('')
  const shape = icon.locator('path')
  const fourK = await shape.getAttribute('d')
  const size = await icon.boundingBox()
  await expect(gear.locator('.quality-badge')).toHaveCount(0)
  await quality.press('Enter')
  await expect(menu.getByRole('menuitem', { name: /^Auto/ })).toBeFocused()
  await expect(gear).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('End')
  await expect(menu.getByRole('menuitem', { name: '720p' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await expect(quality).toBeFocused()
  await expect(quality.locator('svg')).toHaveAttribute('data-quality-badge', 'HD')
  await expect(quality).toHaveAccessibleDescription('720p')
  expect(await shape.getAttribute('d')).not.toEqual(fourK)
  expect(await icon.boundingBox()).toEqual(size)
  await gear.click()
  const row = player.getByRole('menuitem', { name: /^Quality/ })
  await expect(row).toContainText('720p')
  await row.click()
  await expect(menu.getByRole('menuitem', { name: '720p' }).locator('svg')).toHaveCount(1)
  await menu.getByRole('menuitem', { name: /^Auto/ }).click()
  await expect(quality).toHaveAccessibleDescription('Auto (2160p)')
  await quality.press('Space')
  await menu.getByRole('button', { name: 'Close quality' }).click()
  await expect(quality).toBeFocused()
  await quality.press('ArrowDown')
  await expect(menu).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(quality).toBeFocused()
  await expect(player.getByRole('menu')).toHaveCount(0)
  await quality.press('Enter')
  await page.keyboard.press('Escape')
  await expect(quality).toBeFocused()
  await expect(menu).toHaveCount(0)
})

test.describe('direct quality on touch screens', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 800 } })

  test('fits beside captions and opens the sheet independently of a hidden gear entry', async ({ page }) => {
    await page.addInitScript(() => {
      if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ playerMenuHidden: ['quality'] }))
    })
    await page.goto('/privacy')
    await page.evaluate(async path => {
      const mod = await import(path) as typeof import('./fixtures/player-customization-harness')
      mod.mountPlayerCustomizationHarness({ width: 320, playingHeight: 1080, playingFps: 60, playingHdr: true })
    }, '/tests/browser/fixtures/player-customization-harness.tsx')
    const player = page.locator('[data-player-customization-harness]')
    const quality = player.getByRole('button', { name: 'Quality', exact: true })
    await expect(quality).toHaveAccessibleDescription('Auto (1080p60 HDR)')
    await expect(player.locator('[data-control-id="captions"] + [data-control-id="quality"] + [data-control-id="settings"]')).toBeVisible()
    const bar = player.locator('.bar')
    expect(await bar.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      const controls = [...el.querySelectorAll('button')].map(button => button.getBoundingClientRect()).filter(rect => rect.width)
      return controls.every((rect, i) => rect.left >= bounds.left && rect.right <= bounds.right && (!i || rect.left >= controls[i - 1]!.right - 0.5))
    })).toBe(true)
    await quality.tap()
    const sheet = page.getByRole('menu', { name: 'Quality', exact: true })
    await expect(sheet).toHaveAttribute('data-player-settings-sheet', 'true')
    await sheet.getByRole('menuitem', { name: '720p' }).tap()
    await expect(quality.locator('svg')).toHaveAttribute('data-quality-badge', 'HD')
    await quality.tap()
    await page.setViewportSize({ width: 1100, height: 800 })
    await expect(player.getByRole('menu', { name: 'Quality' })).toBeVisible()
    await expect(page.locator('[data-player-settings-sheet]')).toHaveCount(0)
    await sheet.getByRole('menuitem', { name: /^Auto/ }).click()
    await expect(quality).toHaveAccessibleDescription('Auto (1080p60 HDR)')
  })
})

test('keeps the Settings badge for a saved layout without the direct Quality button', async ({ page }) => {
  test.setTimeout(120_000)
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ quality: 2160, playerBarLayout: { right: ['captions', 'settings'] } }))
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/quality-harness.tsx'
    const mod = await import(harness) as {
      mountQualityHarness: (opts: { heights: number[], initialVideoHeight: number }) => void
    }
    mod.mountQualityHarness({
      heights: [4320, 2160, 1440, 1080, 720, 480, 360],
      initialVideoHeight: 2160,
    })
  })

  const harness = page.locator('[data-quality-harness]')
  const settingsBtn = harness.getByRole('button', { name: 'Settings', exact: true })
  await expect(settingsBtn).toBeVisible({ timeout: 60_000 })

  const badge = settingsBtn.locator('.quality-badge')
  await expect(harness.getByRole('button', { name: 'Quality', exact: true })).toHaveCount(0)
  await expect(badge).toHaveAttribute('data-quality-badge', '4K')
  await expect(badge).toHaveText('4K')
  const [btnBox, badgeBox] = await Promise.all([settingsBtn.boundingBox(), badge.boundingBox()])
  expect(btnBox).not.toBeNull()
  expect(badgeBox).not.toBeNull()
  expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(btnBox!.x + btnBox!.width + 1)
  expect(badgeBox!.y).toBeGreaterThanOrEqual(btnBox!.y - 1)

  const setHeight = (h: number) => page.evaluate((height) => {
    (window as unknown as { __qualityHarness: { setVideoHeight: (val: number) => void } }).__qualityHarness.setVideoHeight(height)
  }, h)
  const setQualitySetting = (q: 'auto' | number) => page.evaluate((next) => {
    (window as unknown as { __qualityHarness: { setQualitySetting: (val: 'auto' | number) => void } }).__qualityHarness.setQualitySetting(next)
  }, q)

  // In Auto the badge follows the active stream, even when several resolutions share a tier.
  await setQualitySetting('auto')

  await setHeight(4320)
  await expect(badge).toHaveAttribute('data-quality-badge', '4K')
  await expect(badge).toHaveText('4K')

  await setHeight(1440)
  await expect(badge).toHaveAttribute('data-quality-badge', 'HD')
  await expect(badge).toHaveText('HD')

  await setHeight(1080)
  await expect(badge).toHaveAttribute('data-quality-badge', 'HD')
  await expect(badge).toHaveText('HD')

  await setHeight(720)
  await expect(badge).toHaveAttribute('data-quality-badge', 'HD')
  await expect(badge).toHaveText('HD')

  await setHeight(480)
  await expect(badge).toHaveAttribute('data-quality-badge', 'SD')
  await expect(badge).toHaveText('SD')
  const [btnBox480, badgeBox480] = await Promise.all([settingsBtn.boundingBox(), badge.boundingBox()])
  expect(badgeBox480!.x + badgeBox480!.width).toBeLessThanOrEqual(btnBox480!.x + btnBox480!.width + 1)

  // Saved 2160 preference on a 1080p-max video shows HD (not 4K).
  await setQualitySetting(2160)
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/quality-harness.tsx'
    const mod = await import(harness) as {
      mountQualityHarness: (opts: { heights: number[], initialVideoHeight: number }) => void
    }
    mod.mountQualityHarness({
      heights: [1080, 720, 480, 360],
      initialVideoHeight: 1080,
    })
  })
  await expect(settingsBtn.locator('.quality-badge')).toHaveAttribute('data-quality-badge', 'HD')
})

test('the Quality shortcut leaves a readable clock and usable controls at toolbar breakpoints', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/player-customization-harness')
    mod.mountPlayerCustomizationHarness({ playingHeight: 1080, chapters: [] })
    await document.fonts.ready
  }, '/tests/browser/fixtures/player-customization-harness.tsx')
  const player = page.locator('[data-player-customization-harness]')
  await expect(player.locator('.pip')).toBeVisible()
  const problems = await player.evaluate(root => {
    const bar = root.querySelector<HTMLElement>('.bar')!
    const clock = bar.querySelector<HTMLElement>('.time')!
    clock.lastChild!.textContent = '1:23:45'
    const style = (root as HTMLElement).style
    const issues = []
    for (const width of [320, 340, 360, 374, 375, 390, 400, 412, 440, 441, 460, 520, 600, 601, 640, 700, 701, 760, 820, 821, 900]) {
      style.width = `${width}px`
      const edge = bar.getBoundingClientRect()
      const controls = [...bar.querySelectorAll('button')].map(el => el.getBoundingClientRect()).filter(rect => rect.width > 0)
      const overflow = controls.some((rect, i) => rect.left < edge.left - 0.5 || rect.right > edge.right + 0.5
        || (i && rect.left < controls[i - 1]!.right - 0.5))
      const clipped = clock.scrollWidth > clock.clientWidth + 1
      const play = bar.querySelector('.play')!.getBoundingClientRect().width
      if (overflow || clipped || (width >= 360 && width <= 600 && play < 36)) {
        issues.push({ width, overflow, clipped: clock.scrollWidth - clock.clientWidth, play })
      }
    }
    return issues
  })
  expect(problems).toEqual([])
})
