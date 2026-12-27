import type { Page } from '@playwright/test'

import { expect, hideFknNotice, pressSignIn, test } from './test'

// FKN holds the site in frames of its own in both the window and the inline dialog.
const showsGoogleForm = async (page: Page) => {
  for (const frame of page.frames()) {
    if (await frame.getByText('Email or phone', { exact: true }).first().isVisible().catch(() => false)) return true
  }
  return false
}

const engineReady = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.dataset.engine), { timeout: 90_000 }).toBe('ready')

// Google throttles sign-ins, so this is the run's one visit to its form, and nothing is ever typed there
test("Sign in opens FKN's window and reaches Google's form from YouTube, including the inline fallback", async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await engineReady(page)
  const opened = page.context().waitForEvent('page')
  await pressSignIn(page)
  const popup = await opened
  // Only this refusal moves the consent card to the broker in the original tab.
  const refused = popup.locator('[data-refusal="jar-unreachable"]')
  const allow = popup.getByRole('button', { name: /^Allow/ }).first()
  await expect(refused.or(allow)).toBeVisible({ timeout: 60_000 })
  const inline = await refused.isVisible()
  const dialog = page.getByRole('dialog', { name: 'Sign in to YouTube' })
  if (inline) {
    await expect(dialog).toBeVisible()
    await popup.close()
  }
  const card = inline ? page.frameLocator('iframe[title="FKN"]').getByRole('dialog') : popup.locator('body')
  await expect(card.getByText('Click and type on these sites')).toBeVisible({ timeout: 15_000 })
  // The card also announces both sign-in sites below the permission rows.
  const evaluation = card.getByRole('checkbox').filter({ hasText: 'Run its own code' })
  await expect(evaluation).toHaveCount(1)
  await expect(evaluation.getByText('Run its own code on youtube.com', { exact: true })).toBeVisible()
  await expect(evaluation).not.toContainText(/google\.com/)
  await card.getByRole('button', { name: /^Allow/ }).click()
  await expect.poll(() => showsGoogleForm(inline ? page : popup), { timeout: 120_000 }).toBe(true)
  expect(new URL(page.url()).pathname).toBe('/')

  // Check dismissal before waiting on search results, which can outlast the toast.
  const closed = page.getByText('Sign-in closed before confirmation.')
  if (inline) {
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(closed).toBeVisible({ timeout: 15_000 })
  }

  // The modal covers the search box. A separate window stays open during search.
  await page.locator('header input').fill('blender')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.locator('a[href^="/watch"]').count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(5)

  // a window closed before Google finished is no sign-in: the page stays as it was, signed out
  if (!inline) {
    await popup.close()
    await expect(closed).toBeVisible({ timeout: 15_000 })
  }
  expect(new URL(page.url()).pathname).toBe('/results')
  expect(await page.evaluate(() => localStorage.getItem('yt-client:signed-in'))).toBeNull()
  await expect(page.getByRole('button', { name: 'Account menu' })).toHaveCount(0)

  // The signed-in player starts in the original tab after a reload, on a separate attachment.
  await page.goto('/privacy')
  await engineReady(page)
  const allowed = await page.evaluate(async (path) => {
    const { loadedLib } = await import(path) as typeof import('../../src/engine/platform')
    const request = loadedLib()!.cloud.permissions.request([{ category: 'evaluation', hosts: ['www.youtube.com'] }])
    return Promise.race([request.then(([grant]) => grant?.allow), new Promise(resolve => setTimeout(resolve, 10_000))])
  }, '/src/engine/platform.ts')
  expect(allowed).toBe(true)
})

test('opens an inline FKN sign-in modal instead of a popup in standalone WebApp mode', async ({ page }) => {
  test.setTimeout(240_000)
  // FKN's own frame can come over the modal before Close is pressed, and stay there
  await hideFknNotice(page)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true })
  })
  let popupOpened = false
  page.context().on('page', () => { popupOpened = true })

  await page.goto('/')
  await engineReady(page)
  await pressSignIn(page)

  const dialog = page.getByRole('dialog', { name: 'Sign in to YouTube' })
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  const iframe = dialog.locator('iframe[title="Sign in to YouTube"]')
  await expect(iframe).toBeVisible()
  await expect.poll(async () => {
    const url = new URL(await iframe.getAttribute('src') ?? '', page.url())
    return [url.origin, url.pathname, url.searchParams.get('page')]
  }).toEqual(['https://fkn.app', '/api', 'attach-frame'])
  expect(popupOpened).toBe(false)

  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
})
