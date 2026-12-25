import { expect, test } from './test'

test.use({ viewport: { width: 1280, height: 800 } })

test.beforeEach(async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
})

test('toggles Annotations in Player settings and /settings to show or hide cards and end screen elements', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const harness = await import(path) as typeof import('./fixtures/annotations-harness')
    harness.mountAnnotationsHarness()
  }, '/tests/browser/fixtures/annotations-harness.tsx')

  const harness = page.locator('[data-annotations-harness]')
  const showCards = harness.getByRole('button', { name: 'Show cards', exact: true })
  const endScreenTile = harness.getByRole('link', { name: 'Recommended end screen video, video', exact: true })
  const hideEndScreen = harness.getByRole('button', { name: 'Hide endscreen cards', exact: true })

  // Annotations and the gear-menu shortcut are off/hidden by default
  await expect(showCards).toHaveCount(0)
  await expect(endScreenTile).toHaveCount(0)
  await expect(hideEndScreen).toHaveCount(0)
  await harness.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'More options' })
  const annotationsRow = menu.getByRole('menuitemcheckbox', { name: /^Annotations/ })
  await expect(annotationsRow).toHaveCount(0)

  // Enable Annotations in /settings and unhide it in Player settings gear menu
  await page.goto('/settings')
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Playback', exact: true }).click()
  const settingsToggle = page.getByRole('checkbox', { name: 'Annotations', exact: true })
  await expect(settingsToggle).not.toBeChecked()
  await settingsToggle.check()
  await expect(settingsToggle).toBeChecked()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') || '{}').annotations)).toBe(true)

  await page.getByRole('link', { name: 'Player controls', exact: true }).click()
  await page.getByRole('button', { name: 'Edit player layout' }).click()
  const editor = page.getByRole('dialog', { name: 'Customize player' })
  await editor.getByRole('button', { name: 'Open More options' }).click()
  await editor.getByRole('button', { name: 'Add Annotations to More options' }).click()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()

  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const harnessMod = await import(path) as typeof import('./fixtures/annotations-harness')
    harnessMod.mountAnnotationsHarness()
  }, '/tests/browser/fixtures/annotations-harness.tsx')

  await expect(showCards).toBeVisible()
  await expect(endScreenTile).toBeVisible()
  await expect(hideEndScreen).toBeVisible()

  await harness.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  await expect(annotationsRow).toHaveAttribute('aria-checked', 'true')
  await expect(annotationsRow).toHaveText('AnnotationsOn')

  await annotationsRow.click()
  await expect(annotationsRow).toHaveAttribute('aria-checked', 'false')
  await expect(annotationsRow).toHaveText('AnnotationsOff')
  await expect(showCards).toHaveCount(0)
  await expect(endScreenTile).toHaveCount(0)
  await expect(hideEndScreen).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') || '{}').annotations)).toBe(false)

  await annotationsRow.click()
  await expect(annotationsRow).toHaveAttribute('aria-checked', 'true')
  await expect(annotationsRow).toHaveText('AnnotationsOn')
  await expect(showCards).toBeVisible()
  await expect(endScreenTile).toBeVisible()
  await expect(hideEndScreen).toBeVisible()

  // Leaving annotations off syncs with /settings
  await annotationsRow.click()
  await expect(showCards).toHaveCount(0)

  await page.goto('/settings')
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Playback', exact: true }).click()
  await expect(settingsToggle).not.toBeChecked()
  await settingsToggle.check()
  await expect(settingsToggle).toBeChecked()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') || '{}').annotations)).toBe(true)
  expect(pageErrors).toEqual([])
})

test('the end screen offers no Subscribe in a player that another app shows', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ annotations: true })))
  const harness = page.locator('[data-annotations-harness]')
  for (const nobody of [false, true]) {
    await page.goto('/privacy')
    await page.evaluate(async ([fixture, account, nobody]) => {
      const { playAsNobody } = await import(account) as typeof import('../../src/engine/signed-in')
      if (nobody) playAsNobody()
      const { mountAnnotationsHarness } = await import(fixture) as typeof import('./fixtures/annotations-harness')
      mountAnnotationsHarness()
    }, ['/tests/browser/fixtures/annotations-harness.tsx', '/src/engine/signed-in.ts', nobody] as const)
    await expect(harness.getByRole('link', { name: 'End Screen Channel, channel' })).toBeVisible()
    await expect(harness.locator('.card button.subscribe')).toHaveCount(nobody ? 0 : 1)
  }
})
